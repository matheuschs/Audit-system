import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import DataTable from '../../components/data/DataTable.js';
import { el } from '../../utils/dom.js';
import { grupoStatus, rotuloStatus } from '../../utils/format.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import { botaoMenuAcoes } from '../../components/ui/menuAcoes.js';
import { abrirApagarHistorico } from './apagarHistorico.js';
import { regionais as regionaisApi } from '../../services/api/cadastroApi.js';
import { usuarios as usuariosApi } from '../../services/api/usuariosApi.js';
import { listarTudo } from '../../services/api/listagemCompleta.js';
import sessao from '../../services/sessao.js';
import {
  abrirFiltrosAvancados, atalhosPeriodo, botaoFiltros, filtrosAuditorias, intervaloDoAtalho,
} from './filtrosAuditorias.js';
import {
  celulaAcoes, celulaData, celulaLoja, celulaNumero, celulaProgresso, celulaResponsavel, celulaRisco,
  celulaTipo,
} from './celulasAuditorias.js';
import { kpisAuditorias } from './kpisAuditorias.js';

/**
 * T09 — Lista de Auditorias.
 *
 * Validada como mockup em `/mockups/auditorias` (aprovado) antes de substituir
 * esta tela. Composição nova (9 colunas, KPIs, chips de período, filtros com
 * rótulo visível), dados e integrações 100% reais — nada do mock sobrevive
 * aqui.
 *
 * Preservado da tela anterior (não regride nenhuma integração existente):
 *  - `DataTable` como motor de carga: a listagem pagina por CURSOR
 *    (`meta.cursor`/`meta.tem_mais`, sem total/offset) — não é possível
 *    numerar páginas nem prometer "de 248" sem mudar o backend.
 *  - Filtros chegando por LINK da Central (`?criticidade=&data_inicio=...`):
 *    a Central manda "3 auditorias críticas" já filtrado, e a pessoa não deve
 *    ter de refazer o filtro na mão.
 *  - CTA "Nova auditoria" só para quem tem `auditoria.criar` (Diretoria não
 *    tem; ADMIN e Gestor de Auditoria têm).
 *
 * Novo nesta versão:
 *  - subtítulo, chips 7/30/90 dias, drawer de filtros avançados;
 *  - KPIs calculados no CLIENTE sobre a página carregada (não existe endpoint
 *    de agregados hoje) — rotulados "nesta página", sem tendência;
 *  - Tipo, Responsável, Progresso (etapa do ciclo) e Risco (derivado da
 *    conformidade) nas colunas; saem SKUs/Valor a custo (dado de snapshot,
 *    às vezes oculto pela contagem cega — RN-07 — e menos útil para
 *    ACOMPANHAR do que para auditar o resultado);
 *  - menu de ações `⋯` por linha, respeitando permissão real por item.
 */

const COLUNAS = [
  { rotulo: 'Número', classe: 'aud-col-numero', render: (a, ctx) => celulaNumero(a, ctx.aoNavegar) },
  { rotulo: 'Loja', classe: 'aud-col-loja', render: celulaLoja },
  { rotulo: 'Tipo', classe: 'aud-col-tipo', render: celulaTipo },
  { rotulo: 'Data planejada', classe: 'aud-col-data', render: celulaData },
  { rotulo: 'Responsável', classe: 'aud-col-resp', render: celulaResponsavel },
  { rotulo: 'Progresso', classe: 'aud-col-prog', render: celulaProgresso },
  {
    rotulo: 'Status', classe: 'aud-col-status',
    render: (a) => el('span', { class: `selo selo--${grupoStatus(a.status)}` }, rotuloStatus(a.status)),
  },
  { rotulo: 'Risco', classe: 'aud-col-crit', render: celulaRisco },
  { rotulo: 'Ações', classe: 'aud-col-acoes', render: (a, ctx) => celulaAcoes(a, ctx) },
];

export default class AuditoriasPage extends PaginaAutenticada {
  #tabela = null;
  #barra = null;
  #chips = null;
  #botaoFiltros = null;
  #kpis = null;
  #regionais = [];
  #auditores = [];
  #linhasAcumuladas = [];

  // Objeto mutado em lugar, nunca substituído: `barraFiltros` fecha sobre
  // esta referência para contar filtros ativos — trocar o objeto deixaria o
  // badge lendo a referência antiga e ele nunca zeraria (bug real já
  // corrigido em 4 páginas deste projeto).
  #filtros = {
    q: '', status: '', tipo: '', regional_id: '',
    criticidade: '', auditor_id: '', uf: '', data_inicio: '', data_fim: '',
  };
  #periodo = '';

  constructor(props) {
    super(props);
    // Preserva o comportamento existente: a Central manda um recorte pronto
    // por query string (`?criticidade=CRITICA&data_inicio=...`), e a pessoa
    // não deve ter de refazer o filtro na mão.
    for (const chave of Object.keys(this.#filtros)) {
      const valor = this.props.query?.[chave];
      if (valor) this.#filtros[chave] = valor;
    }
  }

  get titulo() {
    return 'Auditorias';
  }

  get subtitulo() {
    return 'Acompanhe e gerencie todas as auditorias da empresa.';
  }

  /**
   * `acoes` é lido UMA ÚNICA VEZ pelo `AppShell` — cada peça com estado
   * visual guarda a própria referência e expõe `marcar()` para atualizar no
   * lugar, nunca recriando a fileira (mesmo padrão de `CentralPage`).
   *
   * Só o CTA "Nova auditoria" mora aqui, ao lado do título — pedido
   * pontual para ele ficar isolado no canto superior direito, perto da
   * borda da tela, em vez de competir com os chips de período/botão
   * Filtros na mesma fileira (como fazia antes). Chips + Filtros agora
   * moram em `#renderFiltros()`, numa linha própria abaixo do cabeçalho.
   */
  get acoes() {
    const acoes = [];
    // Apagar TODO o histórico de auditorias: só o Administrador (a API também recusa os demais).
    if (sessao.temPerfil('ADMIN')) {
      acoes.push(botaoMenuAcoes({
        rotulo: 'Mais ações das auditorias',
        itens: [{
          rotulo: 'Apagar todo o histórico… (só Administrador)', icone: 'excluir', perigo: true,
          executar: () => abrirApagarHistorico({ aoApagar: () => this.#tabela?.recarregar() }),
        }],
      }));
    }
    if (sessao.pode('auditoria.criar')) {
      acoes.push(el('a', { class: 'btn btn--destaque', href: '/auditorias/nova', 'data-rota': '' },
        'Nova auditoria'));
    }
    return acoes;
  }

  renderConteudo() {
    this.#kpis = kpisAuditorias();

    // As permissões vêm da sessão (constante durante a vida da página) —
    // calculadas uma vez, não a cada linha renderizada.
    const contexto = {
      aoNavegar: (destino) => this.props.router.navegar(destino),
      permissoes: this.#permissoes(),
    };

    this.#tabela = this.filho(
      new DataTable({
        colunas: COLUNAS.map((coluna) => ({
          rotulo: coluna.rotulo,
          classe: coluna.classe,
          render: (a) => coluna.render(a, contexto),
        })),
        carregar: (cursor) => this.#carregar(cursor),
        aoClicarLinha: (a) => this.props.router.navegar(`/auditorias/${a.id}`),
        vazio: 'Nenhuma auditoria encontrada.',
      }),
    );

    const secaoTabela = el('section', { class: 'cartao aud-tabela-secao' });
    this.#tabela.mount(secaoTabela);

    return el('div', { class: 'pilha aud-pagina' }, [
      this.#kpis.elemento,
      this.#renderAtalhos(),
      this.#renderFiltros(),
      secaoTabela,
    ]);
  }

  /**
   * Chips de período + botão "Filtros" — linha própria, separada do CTA
   * "Nova auditoria" (que mora em `get acoes()`, ao lado do título). Antes
   * os três disputavam a mesma fileira à direita do cabeçalho.
   */
  #renderAtalhos() {
    this.#chips = atalhosPeriodo(this.#periodo, (valor) => this.#trocarPeriodo(valor));
    this.#botaoFiltros = botaoFiltros(() => this.#abrirFiltrosAvancados());
    return el('div', { class: 'aud-acoes-topo' }, [this.#chips.elemento, this.#botaoFiltros.elemento]);
  }

  async aoMontar() {
    // As duas listas de apoio dependem de permissões que nem todo perfil tem
    // (`loja.listar`/`usuario.listar`) — pedir sem checar geraria 403
    // previsível no console. Falha de qualquer uma não bloqueia a listagem.
    if (sessao.pode('loja.listar')) {
      try {
        const { data: lista } = await regionaisApi.listar();
        this.#regionais = lista;
        // A barra já nasceu sem o campo de regional (a lista só chega aqui,
        // depois do primeiro render, que é síncrono) — reconstruí-la é o que
        // faz o campo aparecer, preservando o restante do estado já digitado
        // (`estado: this.#filtros` é a mesma referência mutada em lugar).
        this.#refazerFiltros();
      } catch {
        // Sem regionais o filtro de regional fica de fora; a listagem segue.
      }
    }
    if (sessao.pode('usuario.listar')) {
      try {
        const lista = await listarTudo(usuariosApi.listar, { perfil: 'AUDITOR', ativo: true });
        this.#auditores = lista;
      } catch {
        // Sem a lista, o drawer avançado simplesmente não mostra o campo.
      }
    }
  }

  #permissoes() {
    // `sessao.pode()` não aceita array — "qualquer uma das duas" exige somar
    // duas chamadas (armadilha documentada; `CentralMockupPage.js` tem um bug
    // latente por passar array direto).
    return {
      podeEditar: sessao.pode('auditoria.editar'),
      podeEquipe: sessao.pode('auditoria.equipe'),
      podeVerResultado: sessao.pode('auditoria.analisar') || sessao.pode('relatorio.visualizar'),
    };
  }

  async #carregar(cursor) {
    // `DataTable` acumula linhas internamente mas não as expõe, e recarregar
    // do zero (troca de filtro) começa com `cursor: null` — o mesmo sinal que
    // "primeira página". Espelhar aqui só o que ESTA chamada de `#carregar`
    // devolve, resetando ao ver `cursor` nulo, mantém os KPIs corretos sem
    // depender de estado interno do `DataTable`.
    if (!cursor) this.#linhasAcumuladas = [];
    const resposta = await auditorias.listar({
      ...Object.fromEntries(Object.entries(this.#filtros).filter(([, v]) => v)),
      cursor, limit: 25,
    });
    this.#linhasAcumuladas.push(...(resposta?.data ?? []));
    this.#kpis?.atualizar(this.#linhasAcumuladas);
    return resposta;
  }

  #trocarPeriodo(valor) {
    this.#periodo = valor;
    this.#chips?.marcar(valor);
    Object.assign(this.#filtros, intervaloDoAtalho(valor));
    this.#tabela?.recarregar();
    this.#barra?.atualizar();
  }

  #abrirFiltrosAvancados() {
    abrirFiltrosAvancados(this.#filtros, this.#auditores, (valores) => {
      Object.assign(this.#filtros, valores);
      this.#tabela?.recarregar();
      this.#barra?.atualizar();
      this.#atualizarBadgeFiltros();
    });
  }

  #atualizarBadgeFiltros() {
    const avancados = ['criticidade', 'auditor_id', 'uf', 'data_inicio', 'data_fim']
      .filter((chave) => this.#filtros[chave]).length;
    this.#botaoFiltros?.marcar(avancados);
  }

  #renderFiltros() {
    const barra = filtrosAuditorias({
      estado: this.#filtros,
      regionais: this.#regionais,
      aoMudar: (chave, valor) => {
        this.#filtros[chave] = valor;
        this.#tabela.recarregar();
        this.#barra.atualizar();
      },
      aoLimpar: () => {
        Object.assign(this.#filtros, {
          q: '', status: '', tipo: '', regional_id: '',
          criticidade: '', auditor_id: '', uf: '', data_inicio: '', data_fim: '',
        });
        this.#periodo = '';
        this.#chips?.marcar('');
        this.#tabela.recarregar();
        this.#barra.atualizar();
        this.#atualizarBadgeFiltros();
      },
    });
    this.#barra = barra;
    this.#atualizarBadgeFiltros();
    return barra.elemento;
  }

  #refazerFiltros() {
    if (!this.#barra?.elemento?.isConnected) return;
    const antiga = this.#barra.elemento;
    const nova = this.#renderFiltros();
    antiga.replaceWith(nova);
  }
}
