import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import DataTable from '../../components/data/DataTable.js';
import { abrirModal } from '../../components/ui/Modal.js';
import { campoSelecao, campoTexto } from '../../components/ui/campos.js';
import { barraFiltros } from '../../components/ui/filtros.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { botaoIcone, icone } from '../../components/ui/icones.js';
import { el, limpar } from '../../utils/dom.js';
import { dataHora, inteiro } from '../../utils/format.js';
import toast from '../../components/ui/Toast.js';
import sessao from '../../services/sessao.js';
import logsApi from '../../services/api/logsApi.js';
import usuariosApi from '../../services/api/usuariosApi.js';
import { listarTudo } from '../../services/api/listagemCompleta.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * Auditoria do Sistema — a trilha de auditoria (seção 42).
 *
 * A tela responde seis perguntas, nesta ordem de leitura: quem fez, o que
 * fez, quando, em qual registro, o que existia antes, o que passou a
 * existir depois. As quatro primeiras cabem na tabela; as duas últimas são
 * a comparação antes×depois do modal de detalhe.
 *
 * Nada aqui edita nem apaga: não há botão, não há chamada, e a API não tem
 * verbo para isso. É a mesma decisão repetida nas três camadas.
 */

/**
 * Ações com peso visual próprio no selo — as demais ficam neutras.
 *
 * Critério: só o que muda a leitura de uma varredura rápida. Exclusão é
 * irreversível do ponto de vista de quem lê a trilha; acesso negado e falha
 * de login são eventos de segurança. Pintar CRIAR/ATUALIZAR também deixaria
 * a tabela inteira colorida — e uma tabela toda colorida não destaca nada.
 */
const TOM_DA_ACAO = {
  EXCLUIR: 'erro',
  ACESSO_NEGADO: 'erro',
  LOGIN_FALHA: 'atencao',
  REABRIR: 'atencao',
  ESTORNAR: 'atencao',
  APROVAR: 'ok',
};

const FILTROS_VAZIOS = { q: '', modulo: '', acao: '', usuario_id: '', de: '', ate: '' };

export default class LogAtividadesPage extends PaginaAutenticada {
  #tabela = null;
  #filtros = { ...FILTROS_VAZIOS };
  #barra = null;
  #campos = {};
  #metricas = null;

  get titulo() {
    return 'Auditoria do Sistema';
  }

  get subtitulo() {
    return 'Trilha completa das alterações feitas no sistema — somente leitura.';
  }

  get acoes() {
    return [
      el('button', {
        class: 'btn btn--primario btn--exportar',
        type: 'button',
        title: 'Baixa os eventos do recorte atual. A exportação também fica registrada na trilha.',
        onclick: (evento) => this.#exportar(evento.currentTarget, 'xlsx'),
      }, [icone('baixar'), 'Exportar']),
    ];
  }

  renderConteudo() {
    this.#metricas = el('div', { class: 'metricas metricas--principal' }, this.#skeletonMetricas());

    this.#tabela = this.filho(new DataTable({
      colunas: this.#colunas(),
      carregar: (cursor) => logsApi.listar({ ...this.#parametros(), cursor, limit: 25 }),
      vazio: 'Nenhum evento registrado para este recorte.',
    }));

    const container = el('div', { class: 'pilha' }, [
      this.#metricas,
      this.#renderFiltros(),
    ]);
    this.#tabela.mount(container);
    return container;
  }

  async aoMontar() {
    // As duas cargas de apoio são independentes da tabela (que já se carrega
    // sozinha) e independentes entre si — falhar uma não pode levar as outras.
    this.#carregarResumo();
    this.#carregarApoio();
  }

  // --- filtros ---------------------------------------------------------------

  /** Só o que o servidor entende; vazio é omitido pelo `comQuery`. */
  #parametros() {
    return Object.fromEntries(Object.entries(this.#filtros).filter(([, v]) => v));
  }

  #aplicar() {
    this.#tabela.recarregar();
    this.#barra.atualizar();
    // Os indicadores descrevem o MESMO recorte da tabela — se ficassem
    // parados no total do dia enquanto a tabela mostra um filtro estreito,
    // o topo da tela contradiria o corpo dela.
    this.#carregarResumo();
  }

  /**
   * Seis filtros, TODOS com rótulo visível.
   *
   * As listagens do sistema (Lojas, Produtos) usam campo nu com `aria-label`,
   * o que funciona quando os filtros são um `search` e dois selects que se
   * explicam pelo texto da opção vazia. Aqui há dois campos de data, e
   * "dd/mm/aaaa" duas vezes lado a lado não diz qual é o início e qual é o
   * fim. Misturar os dois estilos deixaria as datas mais baixas que os
   * selects (o rótulo empurra o input), então a página inteira segue o
   * padrão rotulado do Início.
   */
  #renderFiltros() {
    const busca = campoTexto({
      rotulo: 'Pesquisar',
      nome: 'q',
      tipo: 'search',
      placeholder: 'Usuário, registro, valor…',
    });

    let temporizador;
    busca.input.addEventListener('input', () => {
      clearTimeout(temporizador);
      temporizador = setTimeout(() => {
        this.#filtros.q = busca.input.value.trim();
        this.#aplicar();
      }, 350);
    });
    this.aoDestruir(() => clearTimeout(temporizador));

    // Os selects nascem só com a opção "todos" e são completados por
    // `#carregarApoio`; o catálogo vem do servidor porque é ele quem resolve
    // o filtro de módulo no WHERE.
    const modulo = this.#select('modulo', 'Módulo', 'Todos os módulos');
    const acao = this.#select('acao', 'Tipo de ação', 'Todas as ações');
    const usuario = this.#select('usuario_id', 'Usuário', 'Todos os usuários');

    const periodo = this.#campoPeriodo();

    const todos = [busca, modulo, acao, usuario, ...periodo.campos];
    this.#campos = { modulo, acao, usuario };

    this.#barra = barraFiltros({
      campos: [busca, modulo, acao, usuario].map((c) => c.elemento).concat(periodo.elemento),
      estado: this.#filtros,
      aoLimpar: () => {
        for (const campo of todos) campo.definir('');
        // Mutação no lugar, não objeto novo: a barra fecha sobre esta
        // referência e um `this.#filtros = {...}` deixaria o contador lendo
        // o objeto antigo para sempre.
        Object.assign(this.#filtros, FILTROS_VAZIOS);
        this.#aplicar();
      },
    });
    return this.#barra.elemento;
  }

  /**
   * Data inicial e final ocupam UMA célula da grade de filtros, não duas.
   *
   * São um filtro só — "período" — e separá-los deixava o sexto campo órfão
   * numa segunda linha, com quatro colunas vazias ao lado. Juntos, os cinco
   * filtros cabem na mesma faixa e a barra volta a ter uma linha só.
   */
  #campoPeriodo() {
    const de = campoTexto({ rotulo: 'De', nome: 'de', tipo: 'date' });
    const ate = campoTexto({ rotulo: 'Até', nome: 'ate', tipo: 'date' });

    for (const [chave, campo] of [['de', de], ['ate', ate]]) {
      campo.input.addEventListener('change', () => {
        this.#filtros[chave] = campo.input.value;
        this.#aplicar();
      });
    }

    // O rótulo do grupo é o que o leitor de tela anuncia primeiro; "De" e
    // "Até" continuam sendo os rótulos reais de cada input, então cada campo
    // segue nomeado sozinho, sem depender da leitura do conjunto.
    const elemento = el(
      'div',
      { class: 'trilha-periodo', role: 'group', 'aria-label': 'Período' },
      [de.elemento, ate.elemento],
    );

    return { elemento, campos: [de, ate] };
  }

  #select(chave, rotulo, rotuloVazio) {
    const campo = campoSelecao({ rotulo, nome: chave, vazio: rotuloVazio });
    campo.input.addEventListener('change', () => {
      this.#filtros[chave] = campo.input.value;
      this.#aplicar();
    });
    return campo;
  }

  async #carregarApoio() {
    try {
      const [catalogo, usuarios] = await Promise.all([
        logsApi.catalogo(),
        // Sem `usuario.listar` o select de usuários fica só com "todos" — a
        // trilha continua utilizável, é um filtro a menos.
        sessao.pode('usuario.listar')
          ? listarTudo(usuariosApi.listar).then((data) => ({ data }))
          : Promise.resolve({ data: [] }),
      ]);

      for (const m of catalogo.modulos) {
        this.#campos.modulo.input.append(el('option', { value: m.codigo }, m.rotulo));
      }
      for (const a of catalogo.acoes) {
        this.#campos.acao.input.append(el('option', { value: a.codigo }, a.rotulo));
      }
      for (const u of usuarios.data ?? []) {
        this.#campos.usuario.input.append(el('option', { value: u.id }, u.nome));
      }
    } catch {
      // Filtro sem opções não impede consultar a trilha.
    }
  }

  // --- indicadores -----------------------------------------------------------

  #skeletonMetricas() {
    return Array.from({ length: 4 }, () => el('div', { class: 'metrica', 'aria-hidden': 'true' }, [
      blocoSkeleton({ altura: '.7rem', largura: '60%' }),
      blocoSkeleton({ altura: '1.5rem', largura: '50%' }),
    ]));
  }

  async #carregarResumo() {
    if (!this.#metricas) return;
    try {
      const dados = await logsApi.resumo(this.#parametros());
      if (!this.#metricas.isConnected) return;
      limpar(this.#metricas);
      for (const cartao of this.#cartoes(dados)) this.#metricas.append(cartao);
    } catch (erro) {
      if (!this.#metricas?.isConnected) return;
      limpar(this.#metricas);
      this.#metricas.append(
        el('p', { class: 'estado-vazio-inline' },
          mensagemDoErro(erro, 'Não foi possível carregar os indicadores.')),
      );
    }
  }

  /**
   * Quatro números que respondem "preciso olhar isto agora?".
   *
   * "Eventos" sozinho não é acionável (numa trilha saudável a maioria é
   * login/logout), por isso os outros três recortam o que de fato muda dado
   * ou sinaliza risco. O sufixo do rótulo vem do servidor: sem período
   * escolhido o recorte é hoje, e o cartão precisa dizer isso — "1.284
   * eventos" sem dizer de quando não informa nada.
   */
  #cartoes(dados) {
    const quando = dados.periodo?.hoje ? 'hoje' : 'no período';
    const definicao = [
      { rotulo: `Eventos ${quando}`, valor: dados.eventos, nota: `${inteiro(dados.usuarios)} usuário(s) distinto(s)` },
      { rotulo: `Alterações ${quando}`, valor: dados.alteracoes, nota: 'Criação, edição, status e permissões' },
      { rotulo: `Exclusões ${quando}`, valor: dados.exclusoes, tom: dados.exclusoes > 0 ? 'atencao' : null },
      {
        rotulo: `Acessos negados ${quando}`,
        valor: dados.acessos_negados,
        nota: `${inteiro(dados.falhas_login)} falha(s) de login`,
        tom: dados.acessos_negados > 0 ? 'erro' : null,
      },
    ];

    return definicao.map((d) => el(
      'div',
      { class: ['metrica', d.tom ? `metrica--${d.tom}` : null].filter(Boolean).join(' ') },
      [
        el('span', { class: 'metrica__rotulo' }, d.rotulo),
        el('span', { class: 'metrica__valor' }, inteiro(d.valor)),
        d.nota ? el('span', { class: 'campo-dica' }, d.nota) : null,
      ],
    ));
  }

  // --- tabela ----------------------------------------------------------------

  #colunas() {
    return [
      {
        rotulo: 'Data/hora',
        classe: 'mono',
        render: (l) => dataHora(l.created_at),
      },
      {
        rotulo: 'Usuário',
        render: (l) => el('strong', {}, l.usuario.nome ?? 'Sistema'),
      },
      { rotulo: 'Módulo', render: (l) => l.modulo_rotulo },
      {
        rotulo: 'Ação',
        render: (l) => el(
          'span',
          { class: `selo selo--${TOM_DA_ACAO[l.acao] ?? 'neutro'}` },
          l.acao_rotulo,
        ),
      },
      {
        rotulo: 'Registro',
        render: (l) => el('div', {}, [
          el('span', {}, l.registro ?? '—'),
          l.auditoria_numero ? el('span', { class: 'sub' }, l.auditoria_numero) : null,
        ]),
      },
      {
        rotulo: 'Resumo',
        render: (l) => el('div', {}, [
          el('span', {}, l.resumo),
          // Só quando existe um "antes" de verdade: numa CRIAÇÃO o payload é
          // uma fotografia dos valores iniciais, e chamar isso de "5 campos
          // alterados" seria a trilha afirmando o que não aconteceu.
          l.comparavel && l.total_campos > 1
            ? el('span', { class: 'sub' }, `${l.total_campos} campos alterados`)
            : null,
        ]),
      },
      {
        rotulo: 'Detalhes',
        alinhamento: 'direita',
        render: (l) => botaoIcone({
          nome: 'visualizar',
          rotulo: `Ver detalhes do evento ${l.id}`,
          onclick: () => this.#abrirDetalhe(l),
        }),
      },
    ];
  }

  // --- detalhe ---------------------------------------------------------------

  async #abrirDetalhe(linha) {
    const corpo = el('div', { class: 'pilha pilha--compacta' }, [
      blocoSkeleton({ altura: '1rem', largura: '70%' }),
      blocoSkeleton({ altura: '6rem' }),
    ]);

    const { elemento } = abrirModal({
      titulo: `Evento #${linha.id}`,
      largura: '46rem',
      conteudo: corpo,
      acoes: [{ rotulo: 'Fechar' }],
    });

    try {
      const detalhe = await logsApi.obter(linha.id);
      // O modal pode ter sido fechado enquanto a requisição corria.
      if (!elemento.isConnected) return;
      limpar(corpo);
      corpo.append(...this.#renderDetalhe(detalhe));
    } catch (erro) {
      if (!elemento.isConnected) return;
      limpar(corpo);
      corpo.append(el('p', { class: 'login__erro', role: 'alert' },
        mensagemDoErro(erro, 'Não foi possível carregar os detalhes do evento.')));
    }
  }

  #renderDetalhe(d) {
    return [
      el('dl', { class: 'trilha-ficha' }, [
        ...this.#par('Usuário', d.usuario.nome, d.usuario_email),
        ...this.#par('Data e hora', dataHora(d.created_at)),
        ...this.#par('Módulo', d.modulo_rotulo),
        ...this.#par('Ação', d.acao_rotulo),
        ...this.#par('Registro', d.registro ?? '—', `${d.entidade}${d.entidade_id ? ` #${d.entidade_id}` : ''}`),
        ...(d.auditoria_numero ? this.#par('Auditoria', d.auditoria_numero) : []),
        ...this.#par('Descrição', d.resumo),
        // "De onde a alteração foi feita, quando essa informação existir"
        // (seção 1). Poller de ERP e de notificação gravam sem requisição
        // HTTP por trás — nesses casos não há IP que signifique nada, e
        // mostrar a linha vazia seria pior que omiti-la.
        ...(d.ip ? this.#par('Origem (IP)', d.ip, d.user_agent) : []),
      ]),
      this.#renderComparacao(d),
      this.#renderContexto(d),
    ].filter(Boolean);
  }

  #par(rotulo, valor, nota = null) {
    return [
      el('dt', {}, rotulo),
      el('dd', {}, [
        el('span', {}, String(valor ?? '—')),
        nota ? el('span', { class: 'sub' }, nota) : null,
      ]),
    ];
  }

  /**
   * Comparação antes × depois (seção 7).
   *
   * Um campo alterado vira o bloco vertical "ANTES ↓ DEPOIS", que é a leitura
   * mais direta possível de uma mudança única. Vários campos viram tabela: a
   * mesma disposição empilhada repetida cinco vezes obrigaria a rolar para
   * comparar duas linhas que deveriam estar lado a lado.
   *
   * Criação e exclusão não são comparação — têm só um dos dois lados. Os
   * valores continuam sendo mostrados (é o "o que passou a existir" / "o que
   * deixou de existir" que o briefing pede), mas sob o título honesto: um
   * cabeçalho "O que mudou" sobre uma coluna "Antes" inteira em "—" faria a
   * tela sugerir uma alteração que nunca houve.
   */
  #renderComparacao(d) {
    if (!d.alteracoes.length) return null;

    if (!d.comparavel) {
      return el('section', { class: 'cartao trilha-diff' }, [
        el('h3', { class: 'cartao__titulo' },
          d.valores_novos ? 'Valores registrados' : 'Valores antes da exclusão'),
        this.#listaDeValores(d.alteracoes, d.valores_novos ? 'novo' : 'anterior'),
      ]);
    }

    const conteudo = d.alteracoes.length === 1
      ? this.#comparacaoUnica(d.alteracoes[0])
      : this.#comparacaoTabela(d.alteracoes);

    return el('section', { class: 'cartao trilha-diff' }, [
      el('h3', { class: 'cartao__titulo' }, 'O que mudou'),
      conteudo,
    ]);
  }

  /** Campo → valor, sem a coluna vazia que uma comparação teria aqui. */
  #listaDeValores(alteracoes, lado) {
    return el('dl', { class: 'trilha-ficha' }, alteracoes.flatMap((a) => [
      el('dt', {}, a.rotulo),
      el('dd', {}, a[lado] ?? '—'),
    ]));
  }

  #comparacaoUnica(alteracao) {
    return el('div', { class: 'trilha-antes-depois' }, [
      el('span', { class: 'metrica__rotulo' }, alteracao.rotulo),
      el('div', { class: 'trilha-antes-depois__lado' }, [
        el('span', { class: 'trilha-antes-depois__marca' }, 'Antes'),
        el('span', { class: 'trilha-antes-depois__valor' }, alteracao.anterior ?? '—'),
      ]),
      el('span', { class: 'trilha-antes-depois__seta', 'aria-hidden': 'true' }, '↓'),
      el('div', { class: 'trilha-antes-depois__lado trilha-antes-depois__lado--novo' }, [
        el('span', { class: 'trilha-antes-depois__marca' }, 'Depois'),
        el('span', { class: 'trilha-antes-depois__valor' }, alteracao.novo ?? '—'),
      ]),
    ]);
  }

  #comparacaoTabela(alteracoes) {
    return el('div', { class: 'tabela__scroll' }, el('table', { class: 'tabela tabela--diff' }, [
      el('thead', {}, el('tr', {}, [
        el('th', {}, 'Campo'),
        el('th', {}, 'Antes'),
        el('th', {}, 'Depois'),
      ])),
      el('tbody', { class: 'tabela__corpo' }, alteracoes.map((a) => el('tr', {}, [
        el('td', { dataset: { label: 'Campo' } }, a.rotulo),
        el('td', { dataset: { label: 'Antes' }, class: 'trilha-diff__antes' }, a.anterior ?? '—'),
        el('td', { dataset: { label: 'Depois' }, class: 'trilha-diff__depois' }, a.novo ?? '—'),
      ]))),
    ]));
  }

  /**
   * O payload cru fica atrás de um `<details>` fechado.
   *
   * Quem investiga um caso difícil precisa dele; quem só quer saber "o que
   * mudou" já foi atendido pelo bloco acima e não deveria ser obrigado a
   * atravessar um JSON para chegar lá.
   */
  #renderContexto(d) {
    const temPayload = d.contexto || d.valores_anteriores || d.valores_novos;
    if (!temPayload) return null;

    return el('details', { class: 'detalhes' }, [
      el('summary', {}, 'Registro completo do evento'),
      el('pre', { class: 'trilha-json' }, JSON.stringify({
        contexto: d.contexto ?? undefined,
        valores_anteriores: d.valores_anteriores ?? undefined,
        valores_novos: d.valores_novos ?? undefined,
      }, null, 2)),
    ]);
  }

  // --- exportação ------------------------------------------------------------

  async #exportar(botao, formato) {
    botao.disabled = true;
    try {
      await logsApi.exportar(formato, this.#parametros());
      toast.sucesso('Exportação concluída. O download também ficou registrado na trilha.');
      // A própria exportação vira um evento — a tabela mentiria por omissão
      // se continuasse mostrando o estado anterior a ela.
      this.#aplicar();
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível exportar a trilha.'));
    } finally {
      botao.disabled = false;
    }
  }
}
