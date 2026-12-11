import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { anexar, el, limpar } from '../../utils/dom.js';
import { data as formatarData, inteiro } from '../../utils/format.js';
import { icone } from '../../components/ui/icones.js';
import { mensagemDoErro } from '../../services/erros.js';
import toast from '../../components/ui/Toast.js';
import centralApi from '../../services/api/centralApi.js';

/**
 * Prioridades de hoje — a aba de AÇÃO.
 *
 * Responde uma pergunta só: **"o que eu preciso resolver hoje?"**
 *
 * Deliberadamente NÃO é um segundo dashboard. Não tem KPI, não tem gráfico,
 * não tem comparação com o período anterior — isso é da Central. Aqui há uma
 * fila ordenada por urgência e, em cada linha, o botão que leva à tela onde a
 * pendência se resolve.
 *
 * ## Três blocos, três granularidades
 *
 *  1. **Ações do dia** — o que fazer em bloco ("resolva 3
 *     auditorias críticas"). Um clique abre a lista já filtrada no módulo dono.
 *  2. **Auditorias que precisam de você** — item a item, com a loja, há
 *     quantos dias e o que houve. É a única lista nominal da tela.
 *  3. **Sinais de alerta** — o diagnóstico ("a Loja Centro caiu 17 pontos").
 *     Não é tarefa: é onde olhar antes que vire uma.
 *
 * A ORDEM e a SEVERIDADE vêm prontas do servidor
 * (`services/central/prioridades.js`), derivadas dos mesmos números que a
 * Central mostra. A tela não decide o que é urgente — se decidisse, poderia
 * contradizer o contador do Dashboard.
 *
 * As AÇÕES também vêm filtradas por permissão pelo servidor: um item sem ação
 * disponível simplesmente não tem botão, nunca um botão que daria 403.
 */

const SEVERIDADES = [
  { chave: 'critico', rotulo: 'Crítico', icone: 'alerta' },
  { chave: 'alto', rotulo: 'Alta prioridade', icone: 'alerta' },
  { chave: 'medio', rotulo: 'Atenção', icone: 'notificacao' },
  { chave: 'normal', rotulo: 'Normal', icone: 'data' },
];

/** Tipo de pendência da fila, pelo `codigo` que o servidor já manda. */
const TIPOS = {
  DECIDIR_RECONTAGEM: { rotulo: 'Decidir recontagem', icone: 'alerta' },
  FINALIZAR_AUDITORIA: { rotulo: 'Finalizar', icone: 'confirmar' },
  DIVERGENCIA_CRITICA: { rotulo: 'Divergência crítica', icone: 'alerta' },
  AUDITORIA_ATRASADA: { rotulo: 'Auditoria atrasada', icone: 'data' },
  AUDITORIA_PARADA: { rotulo: 'Auditoria parada', icone: 'data' },
  AUDITORIA_PARA_HOJE: { rotulo: 'Para iniciar hoje', icone: 'data' },
  AUDITORIA_PROXIMA: { rotulo: 'A começar', icone: 'data' },
};

/** Agrupamento "por situação": a ordem aqui é a ordem na tela. */
const SITUACOES = [
  { rotulo: 'Esperando a sua decisão', codigos: ['DECIDIR_RECONTAGEM', 'FINALIZAR_AUDITORIA'] },
  { rotulo: 'Divergências críticas sem tratativa', codigos: ['DIVERGENCIA_CRITICA'] },
  { rotulo: 'Já passou do prazo', codigos: ['AUDITORIA_ATRASADA', 'AUDITORIA_PARADA'] },
  { rotulo: 'Para hoje', codigos: ['AUDITORIA_PARA_HOJE'] },
  { rotulo: 'Próximos dias', codigos: ['AUDITORIA_PROXIMA'] },
];

const ROTULO_SEVERIDADE = Object.fromEntries(SEVERIDADES.map((s) => [s.chave, s.rotulo]));
const plural = (n, um, varios) => (n === 1 ? um : varios);
const ICONE_SEVERIDADE = Object.fromEntries(SEVERIDADES.map((s) => [s.chave, s.icone]));

export default class PrioridadesPage extends PaginaAutenticada {
  #corpo = null;
  #dados = null;
  #filtroSeveridade = null;
  #filtroTipo = null;
  #agrupar = 'situacao';
  #aberto = null;

  get titulo() {
    return 'Alertas';
  }

  get subtitulo() {
    return 'O que precisa da sua ação agora, em ordem de urgência.';
  }

  get acoes() {
    return [
      el('button', {
        class: 'btn btn--secundario', type: 'button',
        onclick: (evento) => this.#atualizar(evento.currentTarget),
      }, [icone('atualizar', { tamanho: 16 }), ' Atualizar']),
    ];
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha prioridades-pagina' }, this.#renderSkeleton());
    return this.#corpo;
  }

  #renderSkeleton() {
    const linha = () => el('div', { class: 'prioridade prioridade--esqueleto' }, [
      blocoSkeleton({ altura: '1.5rem', largura: '1.5rem' }),
      el('div', { class: 'prioridade__texto' }, [
        blocoSkeleton({ altura: '.9rem', largura: '55%' }),
        blocoSkeleton({ altura: '.7rem', largura: '80%' }),
      ]),
    ]);

    return el('div', { class: 'pilha', 'aria-busy': 'true' }, [
      el('section', { class: 'cartao' }, [
        blocoSkeleton({ altura: '1rem', largura: '30%' }),
        el('div', { class: 'pilha pilha--compacta', style: { marginTop: 'var(--e-4)' } },
          Array.from({ length: 4 }, linha)),
      ]),
    ]);
  }

  async aoMontar() {
    await this.#carregar();
  }

  async #carregar() {
    try {
      // Sempre o recorte padrão do servidor: esta tela é sobre AGORA. Um
      // filtro de período aqui contradiria a própria pergunta — "o que resolvo
      // hoje" não muda por escolher "últimos 90 dias".
      this.#dados = await centralApi.prioridades();
      this.#renderizar();
    } catch (erro) {
      this.#renderErro(erro);
    }
  }

  async #atualizar(botao) {
    botao.disabled = true;
    try {
      await this.#carregar();
      toast.sucesso('Alertas atualizados.');
    } finally {
      botao.disabled = false;
    }
  }

  #renderErro(erro) {
    limpar(this.#corpo);
    this.#corpo.append(el('section', { class: 'cartao central-erro' }, [
      icone('alerta', { tamanho: 32, classe: 'central-erro__icone' }),
      el('div', {}, [
        el('h2', { class: 'cartao__titulo' }, 'Não foi possível carregar os alertas'),
        el('p', { class: 'texto-suave' }, mensagemDoErro(erro, 'Tente novamente em alguns instantes.')),
      ]),
      el('button', {
        class: 'btn btn--primario', type: 'button', onclick: () => this.#carregar(),
      }, 'Tentar novamente'),
    ]));
  }

  #navegar(href) {
    if (href) this.props.router.navegar(href);
  }

  #renderizar() {
    const d = this.#dados;
    limpar(this.#corpo);

    const nadaAFazer = !d.prioridades.length && !d.fila.length && !d.alertas.length;
    if (nadaAFazer) {
      this.#corpo.append(this.#renderTudoEmDia());
      return;
    }

    anexar(this.#corpo, [
      this.#renderBriefing(d),
      this.#renderFiltros(d),
      el('div', { class: 'pri-grade' }, [
        el('div', { class: 'pri-principal' }, this.#renderFila(d.fila)),
        el('aside', { class: 'pri-lateral' }, [
          this.#renderAcoesDoDia(d.prioridades),
          this.#renderAlertas(d.alertas),
          this.#renderLojas(d.fila),
        ]),
      ]),
    ]);
  }

  /**
   * Estado vazio com voz de marca, não uma caixa cinza escrita "sem dados".
   * É a tela que a operação bem-sucedida VÊ, e ela merece dizer isso.
   */
  #renderTudoEmDia() {
    return el('section', { class: 'cartao prioridades-vazio' }, [
      el('span', { class: 'prioridades-vazio__marca' }, icone('confirmar', { tamanho: 40 })),
      el('h2', { class: 'cartao__titulo' }, 'Tudo em dia'),
      el('p', { class: 'texto-suave' },
        'Nenhuma auditoria atrasada e nenhuma divergência crítica no seu escopo.'),
      el('button', {
        class: 'btn btn--secundario', type: 'button',
        onclick: () => this.#navegar('/central'),
      }, 'Ver a Central de Auditoria'),
    ]);
  }

  /** Frase-resumo do dia, contada na MESMA fila que a tela lista logo abaixo. */
  #renderBriefing({ fila }) {
    const hoje = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    const data = hoje.charAt(0).toUpperCase() + hoje.slice(1);
    const criticas = fila.filter((i) => i.severidade === 'critico').length;
    const vencidas = fila.filter((i) => ['AUDITORIA_ATRASADA', 'AUDITORIA_PARADA'].includes(i.codigo)).length;

    const frase = fila.length
      ? [
        el('strong', {}, `${fila.length} ${plural(fila.length, 'pendência', 'pendências')}`),
        ` ${plural(fila.length, 'pede', 'pedem')} sua ação — `,
        el('strong', { class: 'pri-brief__alerta' }, `${criticas} ${plural(criticas, 'crítica', 'críticas')}`),
        ` e ${vencidas} ${plural(vencidas, 'já passou', 'já passaram')} do prazo.`,
      ]
      : ['Nenhuma auditoria nominal na fila agora — confira as ações em bloco e os sinais de alerta.'];

    return el('section', { class: 'cartao pri-brief' }, [
      el('p', { class: 'pri-brief__data' }, data),
      el('h2', { class: 'pri-brief__frase' }, frase),
    ]);
  }

  /**
   * Severidade (filtra os três blocos), tipo e agrupamento (só a fila).
   *
   * Os selos contam os TRÊS blocos, porque o filtro de severidade age nos
   * três. Somar só a fila faria o selo dizer "3" e o clique esconder oito
   * linhas.
   */
  #renderFiltros({ prioridades, fila, alertas }) {
    const todos = [...prioridades, ...fila, ...alertas];

    const selos = SEVERIDADES.map(({ chave, rotulo }) => {
      const total = todos.filter((i) => i.severidade === chave).length;
      if (!total) return null;
      return el('button', {
        class: `selo-filtro selo-filtro--${chave}`,
        type: 'button',
        'aria-pressed': String(this.#filtroSeveridade === chave),
        onclick: () => {
          this.#filtroSeveridade = this.#filtroSeveridade === chave ? null : chave;
          this.#renderizar();
        },
      }, [
        el('span', { class: 'selo-filtro__ponto' }),
        el('strong', {}, String(total)),
        el('span', {}, rotulo),
      ]);
    }).filter(Boolean);

    const tiposPresentes = Object.keys(TIPOS).filter((c) => fila.some((i) => i.codigo === c));
    const controlesDaFila = fila.length ? [
      tiposPresentes.length > 1
        ? el('select', {
          class: 'pri-select', 'aria-label': 'Tipo de pendência',
          onchange: (e) => { this.#filtroTipo = e.currentTarget.value || null; this.#renderizar(); },
        }, [
          el('option', { value: '' }, 'Todos os tipos'),
          ...tiposPresentes.map((c) => el('option', {
            value: c, ...(this.#filtroTipo === c ? { selected: 'selected' } : {}),
          }, TIPOS[c].rotulo)),
        ])
        : null,
      el('div', { class: 'pri-segmento', role: 'group', 'aria-label': 'Agrupar a fila por' },
        [['situacao', 'Por situação'], ['loja', 'Por loja']].map(([chave, rotulo]) => el('button', {
          type: 'button', 'aria-pressed': String(this.#agrupar === chave),
          onclick: () => { this.#agrupar = chave; this.#renderizar(); },
        }, rotulo))),
    ].filter(Boolean) : [];

    return el('div', { class: 'pri-filtros' }, [
      el('div', { class: 'prioridades-resumo__selos' }, selos),
      el('div', { class: 'pri-filtros__direita' }, [
        this.#filtroSeveridade || this.#filtroTipo
          ? el('button', {
            class: 'btn btn--secundario btn--pequeno', type: 'button',
            onclick: () => { this.#filtroSeveridade = null; this.#filtroTipo = null; this.#renderizar(); },
          }, 'Limpar filtros')
          : null,
        ...controlesDaFila,
      ].filter(Boolean)),
    ]);
  }

  /** Coluna de apoio — o que fazer em bloco. */
  #renderAcoesDoDia(prioridades) {
    if (!prioridades.length) return null;
    const visiveis = this.#filtrar(prioridades);

    return el('section', { class: 'cartao pri-lateral__cartao', id: 'acoes-do-dia' }, [
      el('h2', { class: 'cartao__titulo' }, 'Ações em bloco'),
      el('p', { class: 'central-secao__descricao' },
        'Cada linha abre a lista completa, já filtrada, no módulo responsável.'),
      visiveis.length
        ? el('ol', { class: 'prioridades', role: 'list' },
          visiveis.map((p, i) => this.#itemAgregado(p, i + 1)))
        : this.#semItensNoFiltro(),
    ]);
  }

  #itemAgregado(dados, ordem) {
    return el('li', {}, el('button', {
      type: 'button',
      class: `prioridade prioridade--${dados.severidade}`,
      onclick: () => this.#navegar(dados.href),
    }, [
      el('span', { class: 'prioridade__ordem' }, String(ordem)),
      el('span', { class: 'prioridade__texto' }, [
        el('strong', {}, dados.titulo),
        el('span', { class: 'sub' }, dados.detalhe),
      ]),
      el('span', { class: 'prioridade__total' }, inteiro(dados.total)),
      icone('avancar', { tamanho: 16, classe: 'prioridade__seta' }),
    ]));
  }

  /**
   * A fila nominal, agrupada por situação ou por loja.
   *
   * Cada item é um CARTÃO, não uma linha de tabela: ele carrega um título, um
   * contexto, uma métrica e até três botões de ação. Espremer isso numa tabela
   * daria a mesma listagem que `/auditorias` já faz melhor — e a tela de ação
   * precisa de alvos de toque, não de densidade.
   */
  #renderFila(fila) {
    if (!fila.length) return [];
    const visiveis = this.#filtrar(fila).filter((i) => !this.#filtroTipo || i.codigo === this.#filtroTipo);

    if (!visiveis.length) {
      return [el('section', { class: 'cartao' }, this.#semItensNoFiltro())];
    }

    const grupos = this.#agrupar === 'loja'
      ? [...new Set(visiveis.map((i) => i.loja.id))].map((id) => {
        const itens = visiveis.filter((i) => i.loja.id === id);
        return { rotulo: `${itens[0].loja.codigo_loja} — ${itens[0].loja.nome_loja}`, itens };
      })
      : SITUACOES.map((s) => ({
        rotulo: s.rotulo, itens: visiveis.filter((i) => s.codigos.includes(i.codigo)),
      }));

    return grupos.filter((g) => g.itens.length).map((g) => el('section', { class: 'pri-grupo' }, [
      el('h3', { class: 'pri-grupo__titulo' }, [
        g.rotulo, el('span', { class: 'pri-grupo__qtd' }, String(g.itens.length)),
      ]),
      el('ul', { class: 'fila-itens', role: 'list' }, g.itens.map((i) => this.#itemDaFila(i))),
    ]));
  }

  #itemDaFila(item) {
    const id = `${item.auditoria.id}:${item.codigo}`;
    const aberto = this.#aberto === id;
    const tipo = TIPOS[item.codigo] ?? { icone: 'notificacao' };

    const acoes = (item.acoes ?? []).map((acao) => el('button', {
      class: `btn btn--pequeno ${acao.principal ? 'btn--primario' : 'btn--secundario'}`,
      type: 'button',
      onclick: () => this.#navegar(acao.href),
    }, acao.rotulo));

    return el('li', { class: `fila-item fila-item--${item.severidade}` }, [
      el('span', {
        class: `prioridade__marca prioridade__marca--${item.severidade}`,
        title: ROTULO_SEVERIDADE[item.severidade],
      }, icone(tipo.icone, { tamanho: 18, rotulo: ROTULO_SEVERIDADE[item.severidade] })),

      el('div', { class: 'fila-item__corpo' }, [
        el('div', { class: 'fila-item__topo' }, [
          el('strong', { class: 'fila-item__titulo' }, item.titulo),
          el('span', { class: `fila-item__metrica fila-item__metrica--${item.severidade}` }, item.metrica),
        ]),
        el('p', { class: 'fila-item__contexto' }, [
          icone('auditoria', { tamanho: 13 }),
          el('span', {}, item.auditoria.numero),
          el('span', { class: 'fila-item__separador' }, '·'),
          icone('loja', { tamanho: 13 }),
          el('span', {}, `${item.loja.codigo_loja} — ${item.loja.nome_loja}`),
          item.data_prevista ? el('span', { class: 'fila-item__separador' }, '·') : null,
          item.data_prevista ? el('span', {}, `prevista para ${formatarData(item.data_prevista)}`) : null,
        ].filter(Boolean)),
        aberto ? el('p', { class: 'fila-item__detalhe' }, item.detalhe) : null,
        el('button', {
          class: 'pri-link', type: 'button', 'aria-expanded': String(aberto),
          onclick: () => { this.#aberto = aberto ? null : id; this.#renderizar(); },
        }, aberto ? 'Ocultar detalhes' : 'Ver detalhes'),
      ]),

      acoes.length ? el('div', { class: 'fila-item__acoes' }, acoes) : null,
    ]);
  }

  /** Diagnóstico, não tarefa. */
  #renderAlertas(alertas) {
    if (!alertas.length) return null;
    const visiveis = this.#filtrar(alertas);

    return el('section', { class: 'cartao pri-lateral__cartao', id: 'alertas' }, [
      el('h2', { class: 'cartao__titulo' }, 'Sinais de alerta'),
      el('p', { class: 'central-secao__descricao' },
        'Onde o problema está se formando. Ainda não é uma tarefa — é onde olhar antes que vire uma.'),
      visiveis.length
        ? el('ul', { class: 'prioridades prioridades--alertas', role: 'list' },
          visiveis.map((a) => el('li', {}, el('button', {
            type: 'button',
            class: `prioridade prioridade--${a.severidade}`,
            onclick: () => this.#navegar(a.href),
          }, [
            el('span', { class: 'prioridade__texto' }, [
              el('strong', {}, a.titulo),
              el('span', { class: 'sub' }, a.detalhe),
            ]),
            icone('avancar', { tamanho: 16, classe: 'prioridade__seta' }),
          ]))))
        : this.#semItensNoFiltro(),
    ]);
  }

  /** Quantas pendências cada loja concentra na fila; o clique agrupa a fila por loja. */
  #renderLojas(fila) {
    if (!fila.length) return null;

    const porLoja = new Map();
    for (const i of fila) {
      const atual = porLoja.get(i.loja.id) ?? { loja: i.loja, total: 0 };
      atual.total += 1;
      porLoja.set(i.loja.id, atual);
    }
    const ranking = [...porLoja.values()].sort((a, b) => b.total - a.total).slice(0, 5);
    const maximo = ranking[0].total;

    return el('section', { class: 'cartao pri-lateral__cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Lojas com mais pendências'),
      el('ul', { class: 'pri-rank', role: 'list' }, ranking.map(({ loja, total }) => el('li', {}, el('button', {
        type: 'button', class: 'pri-rank__linha',
        onclick: () => { this.#agrupar = 'loja'; this.#renderizar(); },
      }, [
        el('span', { class: 'pri-rank__nome' }, `${loja.codigo_loja} — ${loja.nome_loja}`),
        el('span', { class: 'pri-rank__barra' }, el('span', { style: { width: `${(total / maximo) * 100}%` } })),
        el('strong', {}, String(total)),
      ])))),
    ]);
  }

  #filtrar(itens) {
    if (!this.#filtroSeveridade) return itens;
    return itens.filter((i) => i.severidade === this.#filtroSeveridade);
  }

  #semItensNoFiltro() {
    const filtros = [
      this.#filtroSeveridade ? `"${ROTULO_SEVERIDADE[this.#filtroSeveridade]}"` : null,
      this.#filtroTipo ? `"${TIPOS[this.#filtroTipo].rotulo}"` : null,
    ].filter(Boolean).join(' + ');
    return el('p', { class: 'texto-suave' }, `Nada em ${filtros} neste bloco.`);
  }
}
