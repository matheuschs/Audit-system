import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { campoSelecao, campoTexto } from '../../components/ui/campos.js';
import { barraFiltros } from '../../components/ui/filtros.js';
import { abrirDrawer } from '../../components/ui/Drawer.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { el } from '../../utils/dom.js';
import { dataHora } from '../../utils/format.js';
import { icone } from '../../components/ui/icones.js';
import { ligarFechamentoGlobalDeAjuda } from '../../components/ui/Ajuda.js';
import { mensagemDoErro } from '../../services/erros.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import centralApi from '../../services/api/centralApi.js';
import { lojas as lojasApi, regionais as regionaisApi } from '../../services/api/cadastroApi.js';
import usuariosApi from '../../services/api/usuariosApi.js';
import { listarTudo } from '../../services/api/listagemCompleta.js';
import { ROTULO_PERIODO } from './comuns.js';
import { renderKpis } from './executiva/kpis.js';
import { renderExecucao, renderQualidade, renderFinanceiro } from './executiva/blocos.js';
import { renderEvolucao, renderResumo } from './executiva/inferior.js';
import { cartaoComErro } from './executiva/comuns.js';

/**
 * Central de Auditoria — o cockpit EXECUTIVO (redesign de 29/10/2026,
 * composição validada no mockup `/mockups/central-executiva` e depois
 * promovida para cá).
 *
 * Três linhas, uma pergunta cada:
 *
 *   1. Como estamos?        → 6 KPIs (conformidade, críticas, plano, atraso,
 *                             impacto financeiro, tratativas concluídas)
 *   2. Onde está o desvio?  → Execução do Plano | Qualidade | Impacto Financeiro
 *   3. Para onde vai?       → Evolução (abas) | Resumo Operacional
 *
 * Tudo sai de UMA chamada (`GET /central`) — os números de cada bloco vêm
 * das mesmas consultas, no mesmo recorte, e por isso não se contradizem (ex.:
 * o centro do donut de execução é o mesmo "de N" do KPI de cumprimento; a
 * soma da série financeira fecha com o KPI de impacto — há teste de
 * integração para as duas).
 *
 * **O que ela deliberadamente NÃO tem** (e onde mora): a fila de pendências
 * (`/prioridades`), listas de auditorias (`/auditorias`), análise da
 * conformidade e rankings (`/dashboard`), divergências e causas
 * (`/nao-conformidades`), lojas (`/lojas`), desempenho da equipe
 * (`/desempenho/equipe`) e a trilha (`/logs`). "Onde agir", "Tendências" e o
 * comparativo de equipe saíram neste redesign.
 *
 * **Uma tela, sem rolagem**, a partir de 1500×800 de viewport útil
 * (`central-executiva.css`); abaixo disso empilha e rola, sem cortar nada.
 */

const FILTROS_VAZIOS = Object.freeze({
  periodo: '30d', de: '', ate: '', regional_id: '', loja_id: '',
  auditor_id: '', criticidade: '', status: '',
});

/** Atalhos de período, na ordem em que se usa; "Personalizado" revela De/Até. */
const ATALHOS_PERIODO = ['7d', '30d', '90d', '365d', 'mes', 'mes_anterior', 'personalizado'];

const ROTULO_ATALHO = Object.freeze({
  hoje: 'Hoje',
  '7d': 'Últimos 7 dias',
  '30d': 'Últimos 30 dias',
  '90d': 'Últimos 90 dias',
  '365d': 'Últimos 12 meses',
  mes: 'Este mês',
  mes_anterior: 'Mês anterior',
  personalizado: 'Personalizado',
});

const OPCOES_RISCO = [
  { valor: 'CRITICA', rotulo: 'Crítico' },
  { valor: 'ALTA', rotulo: 'Alto' },
  { valor: 'MEDIA', rotulo: 'Médio' },
  { valor: 'BAIXA', rotulo: 'Baixo' },
];

const OPCOES_STATUS = [
  { valor: 'RASCUNHO,AGENDADA,PREPARANDO', rotulo: 'Em preparação' },
  { valor: 'EM_CONTAGEM,EM_RECONTAGEM', rotulo: 'Em contagem' },
  { valor: 'CONTAGEM_FINALIZADA,EM_ANALISE,AGUARDANDO_JUSTIFICATIVA,AGUARDANDO_APROVACAO', rotulo: 'Em análise' },
  { valor: 'FINALIZADA', rotulo: 'Finalizadas' },
];

const CHAVES_FILTRO = ['regional_id', 'loja_id', 'auditor_id', 'criticidade', 'status'];

const TITULOS_BLOCO = Object.freeze({
  execucao: 'Execução do Plano', qualidade: 'Qualidade da Auditoria', financeiro: 'Impacto Financeiro',
  evolucao: 'Evolução', resumo: 'Resumo Operacional',
});

/**
 * `DD/MM/AAAA` em UTC — `p.inicio`/`p.fim` são os LIMITES DA JANELA
 * (meia-noite UTC, `services/calculo/periodo.js` no backend), não um instante
 * local; formatar no fuso do navegador mostrava o dia anterior.
 */
function dataUTC(valor) {
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return '';
  const dia = String(d.getUTCDate()).padStart(2, '0');
  const mes = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dia}/${mes}/${d.getUTCFullYear()}`;
}

/** Basta ter qualquer uma — mesmo critério do router e da barra lateral. */
const pode = (permissao) => [permissao].flat().some((p) => sessao.pode(p));

export default class CentralPage extends PaginaAutenticada {
  #corpo = null;
  #filtros = { ...FILTROS_VAZIOS };
  #listas = { regionais: [], lojas: [], auditores: [] };
  #dados = null;
  #aba = 'conformidade';
  #graficos = [];
  #badgeFiltros = null;
  #botaoAtualizar = null;
  #rotuloPeriodo = null;
  #opcoesPeriodo = null;
  #camposData = null;
  #acoes = null;

  get titulo() {
    return 'Central de Auditoria';
  }

  get subtitulo() {
    return 'Visão executiva da execução, qualidade e riscos das auditorias.';
  }

  /**
   * Período · Filtros · Atualizar, à direita do título (sem linha própria).
   * Montado UMA vez: o `AppShell` lê `acoes` mais de uma vez no render.
   */
  get acoes() {
    this.#acoes ??= this.#montarAcoes();
    return this.#acoes;
  }

  #montarAcoes() {
    this.#badgeFiltros = el('span', { class: 'central-filtros-badge', hidden: true });
    this.#botaoAtualizar = el('button', {
      class: 'btn btn--secundario btn--pequeno', type: 'button',
      onclick: (evento) => this.#atualizar(evento.currentTarget),
    }, [icone('atualizar', { tamanho: 16 }), ' Atualizar']);

    return [
      el('div', { class: 'ce-acoes' }, [
        this.#renderSeletorPeriodo(),
        el('button', {
          class: 'btn btn--secundario btn--pequeno', type: 'button',
          onclick: () => this.#abrirFiltrosAvancados(),
        }, [icone('filtrar', { tamanho: 16 }), ' Filtros', this.#badgeFiltros]),
        this.#botaoAtualizar,
      ]),
    ];
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'ce-central', 'aria-busy': 'true' }, this.#skeleton());
    return this.#corpo;
  }

  async aoMontar() {
    this.#medirCabecalho();
    let pendente = null;
    this.ouvir(window, 'resize', () => {
      clearTimeout(pendente);
      pendente = setTimeout(() => this.#medirCabecalho(), 120);
    });
    // Clique fora / Esc / "só um aberto por vez" para os "?" — um por PÁGINA.
    this.aoDestruir(ligarFechamentoGlobalDeAjuda());

    await this.#carregarListasDeFiltro();
    await this.#carregar();
  }

  /**
   * Altura real do cabeçalho da página, medida (não estimada): os botões do
   * cabeçalho quebram de linha em larguras menores, e o grid sem rolagem
   * desconta exatamente essa altura (`--ce-cabecalho-h`).
   */
  #medirCabecalho() {
    const cabecalho = document.querySelector('.pagina-cabecalho');
    if (!cabecalho) return;
    const estilo = getComputedStyle(cabecalho);
    const altura = cabecalho.getBoundingClientRect().height + parseFloat(estilo.marginBottom || '0');
    document.documentElement.style.setProperty('--ce-cabecalho-h', `${Math.ceil(altura)}px`);
  }

  // --- dados -------------------------------------------------------------------

  /**
   * As opções dos filtros dependem de permissão: `/usuarios` exige
   * `usuario.listar`; regional/loja usam `/minhas` para quem não tem
   * `loja.listar` (Diretoria, Gestor de Loja).
   */
  async #carregarListasDeFiltro() {
    const podeVerCadastro = sessao.pode('loja.listar');
    const [regionais, lojas, auditores] = await Promise.allSettled([
      podeVerCadastro ? regionaisApi.listar() : regionaisApi.minhas(),
      podeVerCadastro
        ? listarTudo(lojasApi.listar, { status: 'ATIVA' })
        : lojasApi.minhas({ status: 'ATIVA' }),
      sessao.pode('usuario.listar')
        ? listarTudo(usuariosApi.listar, { perfil: 'AUDITOR' })
        : Promise.resolve(null),
    ]);

    const dados = (r) => (r.status === 'fulfilled' ? r.value?.data ?? [] : []);
    this.#listas = { regionais: dados(regionais), lojas: dados(lojas), auditores: dados(auditores) };
  }

  #filtrosAtivos() {
    const ativos = Object.fromEntries(Object.entries(this.#filtros).filter(([, v]) => v));
    if (ativos.periodo !== 'personalizado') {
      delete ativos.de;
      delete ativos.ate;
    }
    return ativos;
  }

  /**
   * Skeleton durante a busca (nunca zeros); devolve `false` se a chamada
   * falhar, para `#atualizar` não anunciar sucesso.
   */
  async #carregar() {
    if (!this.#corpo) return false;
    this.#corpo.setAttribute('aria-busy', 'true');
    if (!this.#dados) this.#corpo.replaceChildren(...this.#skeleton());
    try {
      this.#dados = await centralApi.panorama(this.#filtrosAtivos());
    } catch (erro) {
      this.#renderErro(erro);
      return false;
    }
    if (!this.#corpo.isConnected) return false;
    this.#renderizar();
    return true;
  }

  async #atualizar(botao) {
    botao.disabled = true;
    try {
      if (await this.#carregar()) toast.sucesso('Central atualizada.');
    } finally {
      botao.disabled = false;
    }
  }

  /**
   * A chamada inteira falhou: sem dado não há painel, e o erro toma o lugar
   * do conteúdo — com "Tentar novamente", porque a causa provável é o recorte
   * recém-escolhido e a pessoa precisa poder trocá-lo sem recarregar.
   */
  #renderErro(erro) {
    this.#corpo.setAttribute('aria-busy', 'false');
    this.#corpo.replaceChildren(
      el('section', { class: 'cartao central-erro', role: 'alert' }, [
        icone('alerta', { tamanho: 32, classe: 'central-erro__icone' }),
        el('div', {}, [
          el('h2', { class: 'cartao__titulo' }, 'Não foi possível carregar a Central'),
          el('p', { class: 'texto-suave' }, mensagemDoErro(erro, 'Tente novamente em alguns instantes.')),
        ]),
        el('button', { class: 'btn btn--primario', type: 'button', onclick: () => this.#carregar() }, 'Tentar novamente'),
      ]),
    );
  }

  // --- composição ----------------------------------------------------------------

  #renderizar() {
    const d = this.#dados;
    // Gráficos da renderização anterior: desliga o ResizeObserver de cada um.
    for (const g of this.#graficos) {
      g.destroy();
      this._filhos.delete(g);
    }
    this.#graficos = [];

    if (this.#botaoAtualizar) this.#botaoAtualizar.title = this.#tituloRecorte();
    this.#atualizarRotuloPeriodo();

    // Os CTAs só aparecem para quem alcança a tela de destino.
    const ctaAuditorias = pode('auditoria.listar') ? { rotulo: 'Ver auditorias', href: '/auditorias' } : null;
    const ctaNc = pode(['auditoria.analisar', 'relatorio.visualizar'])
      ? { rotulo: 'Ver detalhes', href: '/nao-conformidades' }
      : null;
    const montar = (componente, alvo) => {
      this.#graficos.push(this.filho(componente));
      componente.mount(alvo);
    };

    this.#corpo.replaceChildren(
      this.#bloco('kpis', () => renderKpis(d)),
      el('div', { class: 'ce-linha ce-linha--tres' }, [
        this.#bloco('execucao', () => renderExecucao(d, { ctaAuditorias })),
        this.#bloco('qualidade', () => renderQualidade(d, { ctaDetalhes: ctaNc })),
        this.#bloco('financeiro', () => renderFinanceiro(d, { ctaDetalhes: ctaNc })),
      ]),
      el('div', { class: 'ce-linha ce-linha--inferior' }, [
        this.#bloco('evolucao', () => renderEvolucao(d, {
          montar, abaInicial: this.#aba, aoTrocarAba: (aba) => { this.#aba = aba; },
        })),
        this.#bloco('resumo', () => renderResumo(d)),
      ]),
    );
    this.#corpo.setAttribute('aria-busy', 'false');
  }

  /**
   * Um bloco que falha ao montar (campo inesperado na resposta) vira um card
   * de erro LOCAL — os outros continuam de pé. O erro vai para o console para
   * não sumir em silêncio.
   */
  #bloco(chave, montar) {
    try {
      return montar();
    } catch (erro) {
      console.error(`[Central] bloco "${chave}" falhou ao montar:`, erro);
      if (chave === 'kpis') {
        return el('div', { class: 'ce-kpis' }, cartaoComErro('Indicadores principais', () => this.#carregar()));
      }
      return cartaoComErro(TITULOS_BLOCO[chave], () => this.#carregar());
    }
  }

  /** Skeleton com a FORMA final: 6 KPIs, 3 cartões, gráfico + resumo. */
  #skeleton() {
    const cartao = () => el('div', { class: 'ce-cartao ce-cartao--skeleton', 'aria-hidden': 'true' }, [
      blocoSkeleton({ altura: '0.9rem', largura: '40%' }),
      el('div', { class: 'ce-skeleton__corpo' }, blocoSkeleton({ altura: '100%' })),
    ]);
    return [
      el('div', { class: 'ce-kpis', 'aria-hidden': 'true' }, Array.from({ length: 5 }, () => el('div', { class: 'ce-kpi' }, [
        blocoSkeleton({ altura: '1.75rem', largura: '70%' }),
        blocoSkeleton({ altura: '1.75rem', largura: '55%' }),
        blocoSkeleton({ altura: '0.75rem', largura: '40%' }),
        blocoSkeleton({ altura: '0.75rem', largura: '80%' }),
      ]))),
      el('div', { class: 'ce-linha ce-linha--tres' }, [cartao(), cartao(), cartao()]),
      el('div', { class: 'ce-linha ce-linha--inferior' }, [cartao(), cartao()]),
    ];
  }

  /** Recorte + hora do cálculo no `title` do "Atualizar" — sem linha própria. */
  #tituloRecorte() {
    if (!this.#dados) return 'Atualizar';
    const p = this.#dados.periodo;
    const rotulo = ROTULO_PERIODO[p.tipo] ?? p.tipo;
    return `${rotulo} · ${dataUTC(p.inicio)} a ${dataUTC(p.fim)} · atualizado às ${dataHora(this.#dados.gerado_em).slice(-5)}`;
  }

  // --- período -------------------------------------------------------------------

  /**
   * Seletor compacto: botão com o recorte atual que abre a lista de atalhos;
   * "Personalizado" revela De/Até e só busca quando os dois estão preenchidos.
   * Reaproveita `.central-periodo` (`central-cockpit.css`) para o `<details>`.
   */
  #renderSeletorPeriodo() {
    const detalhes = el('details', { class: 'central-periodo ce-periodo' });
    this.#rotuloPeriodo = el('span', {}, ROTULO_ATALHO[this.#filtros.periodo]);

    this.#opcoesPeriodo = el('div', { class: 'ce-periodo__opcoes', role: 'group', 'aria-label': 'Período do painel' },
      ATALHOS_PERIODO.map((valor) => el('button', {
        class: 'ce-periodo__opcao', type: 'button', 'data-periodo': valor,
        'aria-pressed': String(this.#filtros.periodo === valor),
        onclick: () => {
          this.#trocarPeriodo(valor);
          if (valor !== 'personalizado') detalhes.open = false;
        },
      }, ROTULO_ATALHO[valor])));

    const de = campoTexto({ rotulo: 'De', nome: 'de_periodo', tipo: 'date', valor: this.#filtros.de });
    const ate = campoTexto({ rotulo: 'Até', nome: 'ate_periodo', tipo: 'date', valor: this.#filtros.ate });
    this.#camposData = el('div', { class: 'ce-periodo__datas', hidden: this.#filtros.periodo !== 'personalizado' }, [
      de.elemento, ate.elemento,
    ]);
    const aplicarPersonalizado = () => {
      this.#filtros.de = de.valor();
      this.#filtros.ate = ate.valor();
      if (this.#filtros.de && this.#filtros.ate) {
        detalhes.open = false;
        this.#carregar();
      }
    };
    de.input.addEventListener('change', aplicarPersonalizado);
    ate.input.addEventListener('change', aplicarPersonalizado);

    detalhes.append(
      el('summary', { class: 'central-periodo__gatilho btn btn--secundario btn--pequeno' }, [
        icone('data', { tamanho: 16 }), this.#rotuloPeriodo,
        el('span', { class: 'menu-botao__seta', 'aria-hidden': 'true' }),
      ]),
      el('div', { class: 'central-periodo__lista ce-periodo__lista' }, [this.#opcoesPeriodo, this.#camposData]),
    );
    this.ouvir(document, 'click', (e) => {
      if (detalhes.open && !detalhes.contains(e.target)) detalhes.open = false;
    });
    this.ouvir(document, 'keydown', (e) => {
      if (e.key === 'Escape' && detalhes.open) {
        detalhes.open = false;
        detalhes.querySelector('summary').focus();
      }
    });
    return detalhes;
  }

  #marcarPeriodo(valor) {
    this.#filtros.periodo = valor;
    for (const botao of this.#opcoesPeriodo?.children ?? []) {
      botao.setAttribute('aria-pressed', String(botao.dataset.periodo === valor));
    }
    if (this.#camposData) this.#camposData.hidden = valor !== 'personalizado';
    this.#atualizarRotuloPeriodo();
  }

  #trocarPeriodo(valor) {
    this.#marcarPeriodo(valor);
    if (valor === 'personalizado' && !(this.#filtros.de && this.#filtros.ate)) return;
    this.#carregar();
  }

  /** Personalizado já buscado mostra o intervalo; senão, o nome do atalho. */
  #atualizarRotuloPeriodo() {
    if (!this.#rotuloPeriodo) return;
    const p = this.#dados?.periodo;
    this.#rotuloPeriodo.textContent = this.#filtros.periodo === 'personalizado' && p?.tipo === 'personalizado'
      ? `${dataUTC(p.inicio)} a ${dataUTC(p.fim)}`
      : ROTULO_ATALHO[this.#filtros.periodo] ?? this.#filtros.periodo;
  }

  // --- filtros avançados ---------------------------------------------------------

  #atualizarBadgeFiltros() {
    if (!this.#badgeFiltros) return;
    const total = CHAVES_FILTRO.filter((k) => this.#filtros[k]).length;
    this.#badgeFiltros.hidden = total === 0;
    this.#badgeFiltros.textContent = String(total);
  }

  /**
   * Região, loja, auditor, risco e status num painel lateral. Cada mudança
   * recarrega o painel INTEIRO — todos os blocos saem da mesma chamada, então
   * nenhum fica com o recorte antigo.
   */
  #abrirFiltrosAvancados() {
    const regional = campoSelecao({
      rotulo: 'Região', nome: 'regional_id', vazio: 'Todas as regiões', valor: this.#filtros.regional_id,
      opcoes: this.#listas.regionais.map((r) => ({ valor: r.id, rotulo: r.nome })),
    });
    const loja = campoSelecao({
      rotulo: 'Loja', nome: 'loja_id', vazio: 'Todas as lojas', valor: this.#filtros.loja_id,
      opcoes: this.#listas.lojas.map((l) => ({ valor: l.id, rotulo: `${l.codigo_loja} — ${l.nome_loja}` })),
    });
    const auditor = campoSelecao({
      rotulo: 'Auditor', nome: 'auditor_id', vazio: 'Todos os auditores', valor: this.#filtros.auditor_id,
      opcoes: this.#listas.auditores.map((u) => ({ valor: u.id, rotulo: u.nome })),
    });
    const risco = campoSelecao({
      rotulo: 'Risco', nome: 'criticidade', vazio: 'Todos os riscos',
      valor: this.#filtros.criticidade, opcoes: OPCOES_RISCO,
    });
    const status = campoSelecao({
      rotulo: 'Status da auditoria', nome: 'status', vazio: 'Todos os status',
      valor: this.#filtros.status, opcoes: OPCOES_STATUS,
    });

    const aplicar = () => {
      Object.assign(this.#filtros, {
        regional_id: regional.valor(),
        loja_id: loja.valor(),
        auditor_id: auditor.valor(),
        criticidade: risco.valor(),
        status: status.valor(),
      });
      barra.atualizar();
      this.#atualizarBadgeFiltros();
      this.#carregar();
    };
    for (const campo of [regional, loja, auditor, risco, status]) {
      campo.input.addEventListener('change', aplicar);
    }

    // Só entram os filtros que este perfil consegue preencher.
    const campos = [];
    if (this.#listas.regionais.length) campos.push(regional.elemento);
    if (this.#listas.lojas.length) campos.push(loja.elemento);
    if (this.#listas.auditores.length) campos.push(auditor.elemento);
    campos.push(risco.elemento, status.elemento);

    const barra = barraFiltros({
      campos,
      estado: this.#filtros,
      chaves: CHAVES_FILTRO,
      aoLimpar: () => {
        // Muta no lugar: `barraFiltros` fecha sobre ESTE objeto.
        Object.assign(this.#filtros, FILTROS_VAZIOS);
        this.#marcarPeriodo(FILTROS_VAZIOS.periodo);
        this.#atualizarBadgeFiltros();
        this.#carregar();
      },
    });

    abrirDrawer({ titulo: 'Filtros avançados', conteudo: barra.elemento });
  }
}
