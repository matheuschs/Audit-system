import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { icone } from '../../components/ui/icones.js';
import { el, limpar } from '../../utils/dom.js';
import desempenhoApi from '../../services/api/desempenhoApi.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * Página da pessoa (aba Equipes → clicar no auditor ou no gestor; Admin e Diretoria).
 *
 * Mostra, para UMA pessoa: nota e critérios, evolução, os ERROS de contagem, o desempenho
 * completo e a atividade no sistema. O gestor de auditoria também é auditor, então tem duas
 * leituras com nota própria ("Como gestor" e "Como auditor"), em abas.
 *
 * Erros que são DA PESSOA: bips estornados, códigos não encontrados e ajustes na recontagem.
 * As divergências são da auditoria inteira (o esquema não liga o item a quem o bipou) e aparecem
 * só como contexto. Todo o cálculo é do servidor (`pessoaService`); aqui só se mostra.
 * Validada como mockup em 02/12/2026.
 */

const PERIODOS = [
  { valor: '30d', rotulo: 'Últimos 30 dias' },
  { valor: '90d', rotulo: 'Últimos 3 meses' },
  { valor: 'ano', rotulo: 'Este ano' },
];

const SIMBOLO_SELO = { otimo: '●', bom: '●', regular: '▲', ruim: '■' };
const inteiro = (v) => new Intl.NumberFormat('pt-BR').format(Math.round(Number(v ?? 0)));
const iniciais = (nome) => (nome ?? '?').split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();

const FILTROS_ERRO = [
  { chave: 'todos', rotulo: 'Todos' },
  { chave: 'estorno', rotulo: 'Estornos' },
  { chave: 'nao', rotulo: 'Não encontrado' },
  { chave: 'ajuste', rotulo: 'Ajustes' },
];

const quando = (iso) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export default class PessoaDesempenhoPage extends PaginaAutenticada {
  #corpo = null;
  #dados = null;
  #periodo = '30d';
  #aba = null;
  #selectPeriodo = null;
  #erros = { filtro: 'todos', itens: [], temMais: false, carregando: false };

  constructor(props) {
    super(props);
    const pedido = props?.query?.periodo;
    if (PERIODOS.some((p) => p.valor === pedido)) this.#periodo = pedido;
  }

  get titulo() { return this.#dados ? this.#dados.usuario.nome : 'Desempenho da pessoa'; }

  get subtitulo() {
    if (!this.#dados) return '';
    const papeis = [this.#dados.gestor ? 'Gestor de Auditoria' : null, this.#dados.auditor ? 'Auditor' : null].filter(Boolean);
    return [papeis.join(' e '), this.#dados.regional].filter(Boolean).join(' · ');
  }

  get acoes() {
    return [el('a', { class: 'btn btn--primario', href: '/desempenho/organizacao', 'data-rota': '' },
      [icone('voltar', { tamanho: 18 }), 'Voltar às equipes'])];
  }

  // --- peças pequenas --------------------------------------------------------

  #rotuloSelo(chave) { return this.#dados?.selos.find((s) => s.chave === chave)?.rotulo ?? chave; }

  #selo(chave, vazio = 'Em avaliação') {
    if (!chave) return el('span', { class: 'ed-selo ed-selo--sem' }, vazio);
    return el('span', { class: `ed-selo ed-selo--${chave}` }, [
      el('span', { 'aria-hidden': 'true' }, SIMBOLO_SELO[chave]), ` ${this.#rotuloSelo(chave)}`,
    ]);
  }

  static #variacao(v) {
    if (v === null || v === undefined) return el('span', { class: 'ed-var ed-var--zero' }, '—');
    if (v === 0) return el('span', { class: 'ed-var ed-var--zero' }, '= 0 pts');
    const sobe = v > 0;
    return el('span', { class: `ed-var ${sobe ? 'ed-var--sobe' : 'ed-var--desce'}` },
      [el('span', { 'aria-hidden': 'true' }, sobe ? '▲' : '▼'), ` ${sobe ? '+' : '−'}${Math.abs(v)} pts`]);
  }

  static #cartao(titulo, subtitulo, filhos) {
    return el('section', { class: 'cartao pp-secao' }, [
      el('h2', { class: 'pp-secao__titulo' }, titulo),
      subtitulo ? el('p', { class: 'sub' }, subtitulo) : null,
      ...filhos,
    ]);
  }

  /** Linha de evolução da nota (SVG puro). Períodos sem nota ficam de fora. */
  static #evolucao(historico) {
    const pontos = historico.map((v, i) => ({ v, i })).filter((p) => p.v !== null);
    if (!pontos.length) return el('p', { class: 'sub' }, 'Ainda não há períodos com nota para mostrar a evolução.');
    const W = 320; const H = 90; const P = 10;
    const valores = pontos.map((p) => p.v);
    const min = Math.max(0, Math.min(...valores) - 8);
    const max = Math.min(100, Math.max(...valores) + 8);
    const x = (i) => P + (i * (W - 2 * P)) / Math.max(1, historico.length - 1);
    const y = (v) => H - P - ((v - min) * (H - 2 * P)) / Math.max(1, max - min);
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'ed-evolucao');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Nota nos últimos ${historico.length} períodos: ${historico.map((v) => v ?? 'sem nota').join(', ')}`);
    const linha = document.createElementNS(NS, 'polyline');
    linha.setAttribute('points', pontos.map((p) => `${x(p.i)},${y(p.v)}`).join(' '));
    linha.setAttribute('class', 'ed-evolucao__linha');
    svg.append(linha);
    pontos.forEach((p) => {
      const atual = p.i === historico.length - 1;
      const c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', x(p.i)); c.setAttribute('cy', y(p.v)); c.setAttribute('r', atual ? 4.5 : 3);
      c.setAttribute('class', atual ? 'ed-evolucao__atual' : 'ed-evolucao__ponto');
      const t = document.createElementNS(NS, 'title');
      t.textContent = `${atual ? 'Período atual' : `${historico.length - 1 - p.i} período(s) atrás`}: nota ${p.v}`;
      c.append(t); svg.append(c);
    });
    return svg;
  }

  // --- estrutura -------------------------------------------------------------

  renderConteudo() {
    this.#selectPeriodo = el('select', { class: 'campo', 'aria-label': 'Período' },
      PERIODOS.map((p) => el('option', { value: p.valor }, p.rotulo)));
    this.#selectPeriodo.value = this.#periodo;
    this.#selectPeriodo.addEventListener('change', () => { this.#periodo = this.#selectPeriodo.value; this.#carregar(); });

    this.#corpo = el('div', { class: 'pilha' }, [blocoSkeleton({ altura: '14rem' })]);
    return el('div', { class: 'pilha ed pp' }, [
      el('div', { class: 'pp-barra' }, [el('label', {}, ['Período', this.#selectPeriodo])]),
      this.#corpo,
    ]);
  }

  async aoMontar() { await this.#carregar(); }

  async #carregar() {
    limpar(this.#corpo);
    this.#corpo.append(blocoSkeleton({ altura: '14rem' }));
    try {
      this.#dados = await desempenhoApi.organizacao.pessoa(this.props.params.usuarioId, { periodo: this.#periodo });
      this.#atualizarCabecalho();
      if (!this.#aba || !this.#dados[this.#aba]) this.#aba = this.#dados.gestor ? 'gestor' : 'auditor';
      this.#erros = {
        filtro: 'todos',
        itens: this.#dados.auditor?.erros.lista ?? [],
        temMais: this.#dados.auditor?.erros.tem_mais ?? false,
        carregando: false,
      };
      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(el('section', { class: 'cartao' }, el('p', { class: 'login__erro', role: 'alert' },
        mensagemDoErro(erro, 'Não foi possível carregar o desempenho desta pessoa.'))));
    }
  }

  #atualizarCabecalho() {
    const t = this.elemento?.querySelector('.pagina-titulo');
    if (t) t.textContent = this.titulo;
    const s = this.elemento?.querySelector('.pagina-sub');
    if (s) { s.textContent = this.subtitulo; s.hidden = !this.subtitulo; }
  }

  #renderizar() {
    limpar(this.#corpo);
    const d = this.#dados;

    if (!d.auditor && !d.gestor) {
      this.#corpo.append(
        PessoaDesempenhoPage.#cartao('Sem auditorias no período', null, [
          el('p', { class: 'texto-suave' },
            `${d.usuario.nome} não participou de nenhuma auditoria neste período, por isso não há nota nem erros de contagem. `
            + 'A atividade no sistema continua visível abaixo.'),
        ]),
        this.#secaoAtividade(),
      );
      return;
    }

    const partes = [];
    if (d.gestor && d.auditor) {
      const abas = [['gestor', `Como gestor · nota ${d.gestor.nota ?? '—'}`], ['auditor', `Como auditor · nota ${d.auditor.nota ?? '—'}`]];
      partes.push(el('div', { class: 'pp-abas', role: 'tablist' }, abas.map(([k, r]) => el('button', {
        type: 'button', role: 'tab', class: 'pp-aba', 'aria-selected': String(this.#aba === k),
        onclick: () => { this.#aba = k; this.#renderizar(); },
      }, r))));
    }
    if (this.#aba === 'gestor') partes.push(...this.#blocosDoGestor(d.gestor));
    else partes.push(...this.#blocosDoAuditor(d.auditor, Boolean(d.gestor)));
    partes.push(this.#secaoAtividade());
    this.#corpo.append(...partes);
  }

  // --- blocos ----------------------------------------------------------------

  #resumo(p) {
    return el('section', { class: 'cartao pp-resumo' }, [
      el('span', { class: 'ed-avatar pp-avatar', 'aria-hidden': 'true' }, iniciais(this.#dados.usuario.nome)),
      el('div', { class: 'pp-resumo__nota' }, [
        el('span', { class: 'ed-kpi__rotulo' }, 'Nota'),
        el('strong', { class: 'ed-detalhe__nota' }, p.nota === null ? '—' : String(p.nota)),
      ]),
      el('div', { class: 'pp-resumo__texto' }, [
        el('div', { class: 'pp-resumo__linha' }, [
          this.#selo(p.selo), PessoaDesempenhoPage.#variacao(p.variacao),
          el('span', { class: 'sub' }, `${p.auditorias} auditoria(s) no período`),
        ]),
        el('p', { class: 'ed-leitura' }, [el('strong', {}, 'Leitura: '), `${p.motivo}.`]),
      ]),
    ]);
  }

  #criterios(p) {
    return PessoaDesempenhoPage.#cartao('Critérios da nota', 'Comparados com a média do grupo do mesmo perfil.', [
      el('ul', { class: 'pp-crits' }, p.criterios.map((c) => el('li', { class: 'ed-crit' }, [
        el('div', { class: 'ed-crit__topo' }, [el('strong', {}, c.nome), this.#selo(c.selo, 'Sem dado')]),
        el('div', { class: 'ed-crit__linha' }, [
          el('span', { class: 'ed-crit__valor' }, c.valor_texto),
          c.referencia_texto === '—' ? null : el('span', { class: 'sub' }, `média do grupo: ${c.referencia_texto}`),
          el('span', { class: 'sub ed-crit__peso' }, `peso ${c.peso}%`),
        ]),
        el('span', { class: 'ed-barra ed-barra--larga', 'aria-hidden': 'true' },
          c.nota === null ? null : el('span', { class: `ed-barra__fill ed-barra__fill--${c.selo}`, style: { width: `${c.nota}%` } })),
        el('p', { class: 'sub' }, c.ajuda),
      ]))),
    ]);
  }

  static #numeros(p, subtitulo) {
    return PessoaDesempenhoPage.#cartao('Desempenho completo', subtitulo, [
      el('div', { class: 'pp-numeros' }, p.desempenho.map((i) => el('div', { class: 'ed-kpi' }, [
        el('span', { class: 'ed-kpi__rotulo' }, i.rotulo), el('strong', { class: 'ed-kpi__valor pp-num' }, i.valor),
      ]))),
    ]);
  }

  #evolucaoCartao(p) {
    return PessoaDesempenhoPage.#cartao('Evolução da nota', `Últimos ${p.historico.length} períodos, do mais antigo ao atual.`,
      [PessoaDesempenhoPage.#evolucao(p.historico)]);
  }

  #blocosDoAuditor(p, tambemGestor) {
    return [
      this.#resumo(p),
      tambemGestor
        ? el('p', { class: 'sub pp-nota' }, 'Esta pessoa também conta como auditor: esta nota usa só as contagens que ela mesma fez, '
          + 'com os mesmos critérios e a mesma média de grupo dos auditores.')
        : null,
      this.#errosDeContagem(p.erros),
      this.#criterios(p),
      this.#evolucaoCartao(p),
      PessoaDesempenhoPage.#numeros(p, 'Os mesmos números que o auditor vê em "Meu Desempenho".'),
    ].filter(Boolean);
  }

  #blocosDoGestor(p) {
    return [
      this.#resumo(p),
      this.#errosDaEquipe(p),
      this.#criterios(p),
      this.#evolucaoCartao(p),
      PessoaDesempenhoPage.#numeros(p, 'Resumo das auditorias sob responsabilidade do gestor.'),
    ];
  }

  // --- erros -----------------------------------------------------------------

  #errosDeContagem(e) {
    const bipsTxt = e.estornos.percentual === null ? '' : ` (${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(e.estornos.percentual)}%)`;
    const cards = [
      ['estorno', 'Bips estornados', e.estornos.total, `estornos em ${inteiro(e.estornos.bips)} bips${bipsTxt}`],
      ['nao', 'Código não encontrado', e.nao_encontrados.total,
        `${e.nao_encontrados.resolvidos} resolvido(s) · ${e.nao_encontrados.pendentes} pendente(s) · ${e.nao_encontrados.descartados} descartado(s)`],
      ['ajuste', 'Ajustes na recontagem', e.ajustes.total,
        `em ${e.ajustes.produtos} produto(s) · ${inteiro(e.ajustes.a_mais)} un. a mais, ${inteiro(e.ajustes.a_menos)} a menos`],
      ['diverg', 'Divergências das auditorias', e.divergencias.total,
        `${e.divergencias.faltas} faltas · ${e.divergencias.sobras} sobras · ${e.divergencias.criticas} críticas — nas ${e.divergencias.auditorias} auditoria(s) em que atuou`],
    ];

    const lista = el('div', {});
    const montarLista = () => {
      limpar(lista);
      const { itens, temMais, carregando } = this.#erros;
      lista.append(
        el('div', { class: 'pp-chips', role: 'group', 'aria-label': 'Filtrar erros' }, FILTROS_ERRO.map((f) => el('button', {
          type: 'button', class: 'pp-chip', 'aria-pressed': String(this.#erros.filtro === f.chave),
          onclick: () => this.#filtrarErros(f.chave, montarLista),
        }, f.rotulo))),
        itens.length
          ? el('ul', { class: 'ed-ativ__lista' }, itens.map((l) => el('li', { class: `ed-ativ__item pp-item pp-item--${l.familia}` }, [
            el('div', { class: 'ed-ativ__topo' }, [
              el('strong', {}, l.tipo_rotulo), el('span', {}, l.objeto),
              el('span', { class: 'sub' }, [l.auditoria, l.setor].filter(Boolean).join(' · ')),
              el('time', { class: 'sub ed-ativ__quando', datetime: l.quando }, quando(l.quando)),
            ]),
            el('p', { class: 'sub pp-item__det' }, l.detalhe),
          ])))
          : el('p', { class: 'sub' }, carregando ? 'Carregando…' : 'Nenhum erro registrado neste período.'),
        temMais
          ? el('button', {
            class: 'btn btn--secundario', type: 'button', disabled: carregando,
            onclick: () => this.#maisErros(montarLista),
          }, carregando ? 'Carregando…' : 'Carregar mais')
          : el('span', { hidden: true }),
      );
    };
    montarLista();

    return PessoaDesempenhoPage.#cartao('Erros de contagem', 'O que o sistema registrou de errado ou corrigido nas leituras desta pessoa.', [
      el('div', { class: 'pp-erros' }, cards.map(([cls, rot, total, det]) => el('div', { class: `pp-erro pp-erro--${cls}` }, [
        el('span', { class: 'ed-kpi__rotulo' }, rot),
        el('strong', { class: 'ed-kpi__valor' }, inteiro(total)),
        el('span', { class: 'sub' }, det),
      ]))),
      el('p', { class: 'sub pp-nota' }, [
        el('strong', {}, 'Atenção: '),
        'estornos, códigos não encontrados e ajustes são desta pessoa. As divergências são da auditoria inteira (de todos que contaram), '
        + 'por isso aparecem só como contexto.',
      ]),
      el('h3', { class: 'ed-detalhe__titulo' }, 'Erros por auditoria'),
      e.por_auditoria.length
        ? el('div', { class: 'tabela-wrapper' }, el('div', { class: 'tabela__scroll' }, el('table', { class: 'tabela' }, [
          el('thead', {}, el('tr', {}, [
            el('th', {}, 'Auditoria'), el('th', {}, 'Loja'), el('th', { class: 'ta-direita' }, 'Estornos'),
            el('th', { class: 'ta-direita' }, 'Não encontrado'), el('th', { class: 'ta-direita' }, 'Ajustes'),
            el('th', { class: 'ta-direita' }, 'Divergências'),
          ])),
          el('tbody', { class: 'tabela__corpo' }, e.por_auditoria.map((a) => el('tr', {}, [
            el('td', { 'data-label': 'Auditoria' }, el('a', { href: `/auditorias/${a.auditoria_id}`, 'data-rota': '' }, a.auditoria)),
            el('td', { 'data-label': 'Loja' }, a.loja),
            el('td', { class: 'ta-direita', 'data-label': 'Estornos' }, String(a.estornos)),
            el('td', { class: 'ta-direita', 'data-label': 'Não encontrado' }, String(a.nao_encontrados)),
            el('td', { class: 'ta-direita', 'data-label': 'Ajustes' }, String(a.ajustes)),
            el('td', { class: 'ta-direita', 'data-label': 'Divergências' }, String(a.divergencias)),
          ]))),
        ])))
        : el('p', { class: 'sub' }, 'Nenhuma auditoria no período.'),
      el('h3', { class: 'ed-detalhe__titulo' }, 'Últimos erros'),
      lista,
    ]);
  }

  async #filtrarErros(filtro, atualizar) {
    if (this.#erros.carregando || this.#erros.filtro === filtro) return;
    this.#erros = { filtro, itens: [], temMais: false, carregando: true };
    atualizar();
    await this.#buscarErros(0, atualizar);
  }

  async #maisErros(atualizar) {
    if (this.#erros.carregando) return;
    this.#erros.carregando = true;
    atualizar();
    await this.#buscarErros(this.#erros.itens.length, atualizar);
  }

  async #buscarErros(deslocamento, atualizar) {
    try {
      const r = await desempenhoApi.organizacao.erros(this.#dados.usuario.id, {
        periodo: this.#periodo,
        deslocamento,
        ...(this.#erros.filtro === 'todos' ? {} : { tipo: this.#erros.filtro }),
      });
      this.#erros = { ...this.#erros, itens: [...this.#erros.itens, ...r.itens], temMais: r.tem_mais, carregando: false };
    } catch {
      this.#erros = { ...this.#erros, carregando: false };
    }
    atualizar();
  }

  #errosDaEquipe(p) {
    return PessoaDesempenhoPage.#cartao('Erros de contagem da equipe',
      'Erros dos auditores que respondem a este gestor. Clique em um auditor para ver o detalhe dele.', [
        p.equipe.length
          ? el('div', { class: 'tabela-wrapper' }, el('div', { class: 'tabela__scroll' }, el('table', { class: 'tabela' }, [
            el('thead', {}, el('tr', {}, [
              el('th', {}, 'Auditor'), el('th', {}, 'Situação'), el('th', { class: 'ta-direita' }, 'Nota'),
              el('th', { class: 'ta-direita' }, 'Estornos'), el('th', { class: 'ta-direita' }, 'Não encontrado'),
              el('th', { class: 'ta-direita' }, 'Ajustes'),
            ])),
            el('tbody', { class: 'tabela__corpo' }, p.equipe.map((a) => {
              const ir = () => this.props.router.navegar(`/desempenho/pessoa/${a.id}?periodo=${this.#periodo}`);
              return el('tr', {
                class: 'tabela__linha--clicavel', tabindex: 0, onclick: ir,
                onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ir(); } },
              }, [
                el('td', { 'data-label': 'Auditor' }, el('div', { class: 'ed-pessoa' }, [
                  el('span', { class: 'ed-avatar', 'aria-hidden': 'true' }, iniciais(a.nome)), el('strong', {}, a.nome),
                ])),
                el('td', { 'data-label': 'Situação' }, this.#selo(a.selo)),
                el('td', { class: 'ta-direita', 'data-label': 'Nota' }, a.nota === null ? '—' : String(a.nota)),
                el('td', { class: 'ta-direita', 'data-label': 'Estornos' }, String(a.estornos)),
                el('td', { class: 'ta-direita', 'data-label': 'Não encontrado' }, String(a.nao_encontrados)),
                el('td', { class: 'ta-direita', 'data-label': 'Ajustes' }, String(a.ajustes)),
              ]);
            })),
          ])))
          : el('p', { class: 'sub' }, 'Nenhum auditor da equipe teve auditoria neste período.'),
      ]);
  }

  // --- atividade: o que a pessoa criou, alterou, apagou e exportou -------------

  #secaoAtividade() {
    const lista = el('ul', { class: 'ed-ativ__lista' });
    const resumo = el('div', { class: 'ed-ativ__resumo' });
    const rodape = el('div', { class: 'ed-ativ__rodape' });
    const secao = PessoaDesempenhoPage.#cartao('Atividade no sistema',
      'Tudo o que a pessoa criou, alterou, apagou, estornou ou exportou no período.', [resumo, lista, rodape]);

    let cursor = null;
    const carregar = async () => {
      rodape.replaceChildren(el('span', { class: 'sub' }, 'Carregando…'));
      try {
        const r = await desempenhoApi.organizacao.atividade(this.#dados.usuario.id, { periodo: this.#periodo, ...(cursor ? { cursor } : {}) });
        if (!cursor) resumo.replaceChildren(...PessoaDesempenhoPage.#chipsDaAtividade(r.resumo));
        if (!cursor && !r.itens.length) lista.append(el('li', { class: 'sub' }, 'Nenhuma alteração registrada neste período.'));
        r.itens.forEach((i) => lista.append(PessoaDesempenhoPage.#itemDeAtividade(i)));
        cursor = r.proximo_cursor;
        rodape.replaceChildren();
        if (cursor) rodape.append(el('button', { class: 'btn btn--secundario', type: 'button', onclick: carregar }, 'Carregar mais'));
      } catch (erro) {
        rodape.replaceChildren(el('p', { class: 'login__erro', role: 'alert' },
          mensagemDoErro(erro, 'Não foi possível carregar a atividade.')));
      }
    };
    carregar();
    return secao;
  }

  static #chipsDaAtividade(r) {
    const itens = [
      ['Criou', r.criou], ['Editou', r.editou], ['Excluiu', r.excluiu], ['Estornou', r.estornou],
      ['Mudou status', r.mudou_status], ['Exportou', r.exportou], ['Bipou', r.bipadas],
    ];
    return itens.map(([rotulo, n]) => el('span', { class: `ed-ativ__chip${n ? '' : ' ed-ativ__chip--zero'}` }, [
      el('strong', {}, inteiro(n)), ` ${rotulo}`,
    ]));
  }

  static #valor(v) {
    if (v === null || v === undefined) return '—';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }

  /** Linhas "campo: antes → depois" do que mudou (até 8), a partir de antes, depois e contexto. */
  static #diferencas(i) {
    const antes = i.antes && typeof i.antes === 'object' ? i.antes : {};
    const depois = i.depois && typeof i.depois === 'object' ? i.depois : {};
    const chaves = [...new Set([...Object.keys(antes), ...Object.keys(depois)])];
    const linhas = chaves.slice(0, 8).map((k) => {
      const a = k in antes ? PessoaDesempenhoPage.#valor(antes[k]) : null;
      const d = k in depois ? PessoaDesempenhoPage.#valor(depois[k]) : null;
      return `${k}: ${a !== null && d !== null ? `${a} → ${d}` : (a ?? d)}`;
    });
    if (i.contexto?.motivo) linhas.push(`motivo: ${i.contexto.motivo}`);
    return linhas;
  }

  static #itemDeAtividade(i) {
    const titulo = [i.entidade, i.registro].filter(Boolean).join(' · ');
    const detalhes = PessoaDesempenhoPage.#diferencas(i);
    return el('li', { class: `ed-ativ__item ed-ativ__item--${i.acao.toLowerCase()}` }, [
      el('div', { class: 'ed-ativ__topo' }, [
        el('strong', { class: 'ed-ativ__acao' }, i.acao_rotulo),
        el('span', {}, titulo),
        i.auditoria ? el('span', { class: 'sub' }, `auditoria ${i.auditoria}`) : null,
        el('time', { class: 'sub ed-ativ__quando', datetime: i.quando }, quando(i.quando)),
      ]),
      detalhes.length
        ? el('details', { class: 'ed-ativ__detalhes' }, [
          el('summary', {}, 'Ver detalhes'),
          el('ul', {}, detalhes.map((d) => el('li', {}, d))),
        ])
        : null,
    ]);
  }
}
