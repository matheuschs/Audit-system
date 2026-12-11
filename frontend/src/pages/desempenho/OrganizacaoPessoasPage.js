import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { el, limpar } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import desempenhoApi from '../../services/api/desempenhoApi.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * Aba "Equipes" (Admin e Diretoria): como cada auditor e gestor de auditoria está
 * desempenhando o papel dele. Lista única de pessoas com nota 0–100 e selo, o principal
 * ponto em uma frase; clicar na pessoa abre a página dela (`PessoaDesempenhoPage`). Somente leitura.
 *
 * Todo o cálculo é do servidor (`avaliacaoService`, `calculo/avaliacaoDesempenho.js`): esta
 * tela só mostra, filtra e exporta. Só o PERÍODO recarrega; busca, perfil, regional, selo e
 * ordem filtram em memória. Validada como mockup em 01/12/2026.
 */

const PERIODOS = [
  { valor: '30d', rotulo: 'Últimos 30 dias' },
  { valor: '90d', rotulo: 'Últimos 3 meses' },
  { valor: 'ano', rotulo: 'Este ano' },
];

const ORDENS = [
  { valor: 'menor', rotulo: 'Menor nota primeiro' },
  { valor: 'maior', rotulo: 'Maior nota primeiro' },
  { valor: 'nome', rotulo: 'Nome (A–Z)' },
];

const ROTULO_PERFIL = { AUDITOR: 'Auditor', GESTOR_AUDITORIA: 'Gestor de Auditoria' };
const SIMBOLO_SELO = { otimo: '●', bom: '●', regular: '▲', ruim: '■' };

const iniciais = (nome) => (nome ?? '?').split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();

export default class OrganizacaoPessoasPage extends PaginaAutenticada {
  #corpo = null;
  #kpis = null;
  #regras = null;
  #selectRegional = null;
  #dados = null;
  #filtro = { busca: '', perfil: '', regional: '', selo: '', periodo: '30d', ordem: 'menor' };

  get titulo() { return 'Equipes'; }

  get subtitulo() {
    return 'Acompanhe como cada auditor e gestor de auditoria está desempenhando o papel dele.';
  }

  // --- peças pequenas --------------------------------------------------------

  #rotuloSelo(chave) {
    return this.#dados?.selos.find((s) => s.chave === chave)?.rotulo ?? chave;
  }

  #faixaDoSelo(chave) {
    const selos = this.#dados?.selos ?? [];
    const i = selos.findIndex((s) => s.chave === chave);
    if (i < 0) return '';
    if (i === 0) return `${selos[i].minimo} a 100`;
    if (i === selos.length - 1) return `abaixo de ${selos[i - 1].minimo}`;
    return `${selos[i].minimo} a ${selos[i - 1].minimo - 1}`;
  }

  #selo(chave, textoSemSelo = 'Em avaliação') {
    if (!chave) return el('span', { class: 'ed-selo ed-selo--sem' }, textoSemSelo);
    return el('span', { class: `ed-selo ed-selo--${chave}` }, [
      el('span', { 'aria-hidden': 'true' }, SIMBOLO_SELO[chave]),
      ` ${this.#rotuloSelo(chave)}`,
    ]);
  }

  static #variacao(v) {
    if (v === null || v === undefined) return el('span', { class: 'ed-var ed-var--zero' }, '—');
    if (v === 0) return el('span', { class: 'ed-var ed-var--zero' }, '= 0 pts');
    const sobe = v > 0;
    return el('span', { class: `ed-var ${sobe ? 'ed-var--sobe' : 'ed-var--desce'}` }, [
      el('span', { 'aria-hidden': 'true' }, sobe ? '▲' : '▼'),
      ` ${sobe ? '+' : '−'}${Math.abs(v)} pts`,
    ]);
  }

  static #barraNota(nota, selo) {
    return el('div', { class: 'ed-nota' }, [
      el('strong', { class: 'ed-nota__valor' }, nota === null ? '—' : String(nota)),
      el('span', { class: 'ed-barra', 'aria-hidden': 'true' },
        nota === null ? null : el('span', { class: `ed-barra__fill ed-barra__fill--${selo}`, style: { width: `${nota}%` } })),
    ]);
  }

  // --- estrutura -------------------------------------------------------------

  renderConteudo() {
    const busca = el('input', {
      type: 'search', class: 'campo', placeholder: 'Buscar pessoa…', 'aria-label': 'Buscar pessoa',
    });
    let temporizador;
    busca.addEventListener('input', () => {
      clearTimeout(temporizador);
      temporizador = setTimeout(() => { this.#filtro.busca = busca.value.trim().toLowerCase(); this.#renderizar(); }, 200);
    });
    this.aoDestruir(() => clearTimeout(temporizador));

    const seletor = (rotulo, opcoes, chave, vazio, aoMudar) => {
      const s = el('select', { class: 'campo', 'aria-label': rotulo }, [
        vazio ? el('option', { value: '' }, vazio) : null,
        ...opcoes.map((o) => el('option', { value: o.valor }, o.rotulo)),
      ]);
      s.value = this.#filtro[chave] ?? '';
      s.addEventListener('change', () => {
        this.#filtro[chave] = s.value;
        if (aoMudar) aoMudar(); else this.#renderizar();
      });
      return s;
    };

    this.#selectRegional = seletor('Regional', [], 'regional', 'Todas as regionais');
    this.#kpis = el('div', { class: 'ed-kpis' });
    this.#regras = el('div', {});
    this.#corpo = el('div', {}, [blocoSkeleton({ altura: '14rem' })]);

    return el('div', { class: 'pilha ed ed--equipes' }, [
      el('div', { class: 'ed-filtros' }, [
        busca,
        seletor('Perfil', [
          { valor: 'AUDITOR', rotulo: 'Auditores' },
          { valor: 'GESTOR_AUDITORIA', rotulo: 'Gestores de Auditoria' },
        ], 'perfil', 'Todos os perfis'),
        this.#selectRegional,
        seletor('Período', PERIODOS, 'periodo', null, () => this.#carregar()),
        seletor('Ordenação', ORDENS, 'ordem'),
        el('button', {
          class: 'btn btn--exportar ed-exportar', type: 'button', onclick: () => this.#exportar(),
        }, [icone('baixar', { tamanho: 16 }), ' Exportar']),
      ]),
      this.#kpis,
      this.#regras,
      this.#corpo,
    ]);
  }

  async aoMontar() { await this.#carregar(); }

  async #carregar() {
    limpar(this.#corpo);
    this.#corpo.append(blocoSkeleton({ altura: '14rem' }));
    try {
      this.#dados = await desempenhoApi.organizacao.pessoas({ periodo: this.#filtro.periodo });
      this.#atualizarRegionais();
      this.#renderRegras();
      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      limpar(this.#kpis);
      this.#corpo.append(el('section', { class: 'cartao' }, el('p', { class: 'login__erro', role: 'alert' },
        mensagemDoErro(erro, 'Não foi possível carregar o desempenho das equipes.'))));
    }
  }

  #atualizarRegionais() {
    const regionais = [...new Set(this.#dados.pessoas.map((p) => p.regional).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    if (!regionais.includes(this.#filtro.regional)) this.#filtro.regional = '';
    limpar(this.#selectRegional);
    this.#selectRegional.append(
      el('option', { value: '' }, 'Todas as regionais'),
      ...regionais.map((r) => el('option', { value: r }, r)),
    );
    this.#selectRegional.value = this.#filtro.regional;
  }

  #renderRegras() {
    const criterios = (perfil) => this.#dados.pessoas.find((p) => p.perfil === perfil)?.criterios ?? null;
    const bloco = (perfil) => {
      const lista = criterios(perfil);
      if (!lista) return null;
      return el('div', { class: 'ed-regra__col' }, [
        el('strong', {}, ROTULO_PERFIL[perfil]),
        el('ul', {}, lista.map((c) => el('li', {}, [
          el('span', {}, c.nome), el('span', { class: 'ed-regra__peso' }, `${c.peso}%`),
        ]))),
      ]);
    };
    limpar(this.#regras);
    this.#regras.append(el('details', { class: 'cartao ed-regra' }, [
      el('summary', {}, 'Como a nota é calculada'),
      el('p', { class: 'texto-suave' },
        `A nota (0–100) é a média ponderada dos critérios abaixo, comparados com a média do grupo do mesmo perfil. `
        + 'A nota aparece a partir da primeira auditoria finalizada no período; antes disso a pessoa fica "Em avaliação", sem nota. '
        + 'Critério sem dado no período não conta, e os pesos dos demais se reajustam. '
        + 'Quem não teve nenhuma auditoria no período não aparece na lista.'),
      el('div', { class: 'ed-regra__grade' }, [
        bloco('AUDITOR'), bloco('GESTOR_AUDITORIA'),
        el('div', { class: 'ed-regra__col' }, [
          el('strong', {}, 'Faixas'),
          el('ul', {}, this.#dados.selos.map((s) => el('li', {}, [
            this.#selo(s.chave), el('span', { class: 'ed-regra__peso' }, this.#faixaDoSelo(s.chave)),
          ]))),
        ]),
      ]),
    ]));
  }

  // --- filtragem -------------------------------------------------------------

  #visiveis(ignorarSelo = false) {
    const f = this.#filtro;
    return this.#dados.pessoas
      .filter((p) => !f.busca || p.nome.toLowerCase().includes(f.busca))
      .filter((p) => !f.perfil || p.perfil === f.perfil)
      .filter((p) => !f.regional || p.regional === f.regional)
      .filter((p) => ignorarSelo || !f.selo || p.selo === f.selo);
  }

  #ordenadas(lista) {
    const { ordem } = this.#filtro;
    if (ordem === 'nome') return [...lista].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    const peso = (p) => (p.nota === null ? 1000 : p.nota); // sem nota sempre por último
    return [...lista].sort((a, b) => (ordem === 'menor' ? peso(a) - peso(b) : peso(b) - peso(a)));
  }

  #renderizar() {
    if (!this.#dados) return;
    this.#renderKpis(this.#visiveis(true));

    const lista = this.#ordenadas(this.#visiveis());
    limpar(this.#corpo);
    if (!lista.length) {
      this.#corpo.append(el('section', { class: 'cartao' }, el('div', { class: 'estado-vazio-cartao' }, el('p', {},
        this.#dados.pessoas.length
          ? 'Ninguém corresponde aos filtros escolhidos.'
          : 'Nenhum auditor ou gestor de auditoria com auditorias neste período e neste escopo.'))));
      return;
    }
    this.#corpo.append(this.#tabela(lista));
  }

  #renderKpis(base) {
    const avaliados = base.filter((p) => p.nota !== null);
    const media = avaliados.length
      ? Math.round(avaliados.reduce((s, p) => s + p.nota, 0) / avaliados.length) : null;

    limpar(this.#kpis);
    this.#kpis.append(
      el('div', { class: 'ed-kpi ed-kpi--destaque' }, [
        el('span', { class: 'ed-kpi__icone', 'aria-hidden': 'true' }, icone('usuarios', { tamanho: 20 })),
        el('div', { class: 'ed-kpi__texto' }, [
          el('span', { class: 'ed-kpi__rotulo' }, 'Pessoas'),
          el('strong', { class: 'ed-kpi__valor' }, String(base.length)),
          el('span', { class: 'sub' }, `${avaliados.length} avaliadas`),
        ]),
      ]),
      el('div', { class: 'ed-kpi ed-kpi--destaque ed-kpi--marinho' }, [
        el('span', { class: 'ed-kpi__icone', 'aria-hidden': 'true' }, icone('desempenho', { tamanho: 20 })),
        el('div', { class: 'ed-kpi__texto' }, [
          el('span', { class: 'ed-kpi__rotulo' }, 'Nota média'),
          el('strong', { class: 'ed-kpi__valor' }, media === null ? '—' : String(media)),
          el('span', { class: 'sub' }, 'das pessoas avaliadas'),
        ]),
      ]),
      ...this.#dados.selos.map((s) => {
        const ativo = this.#filtro.selo === s.chave;
        return el('button', {
          type: 'button', class: `ed-kpi ed-kpi--filtro ed-kpi--${s.chave}`, 'aria-pressed': String(ativo),
          title: ativo ? 'Remover filtro' : `Mostrar só quem está ${s.rotulo}`,
          onclick: () => { this.#filtro.selo = ativo ? '' : s.chave; this.#renderizar(); },
        }, [
          el('span', { class: 'ed-kpi__rotulo' }, [this.#selo(s.chave)]),
          el('strong', { class: 'ed-kpi__valor' }, String(avaliados.filter((p) => p.selo === s.chave).length)),
          el('span', { class: 'sub' }, this.#faixaDoSelo(s.chave)),
        ]);
      }),
    );
  }

  #tabela(lista) {
    const linha = (p) => el('tr', {
      class: 'tabela__linha--clicavel', tabindex: 0,
      onclick: () => this.#abrirDetalhe(p),
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.#abrirDetalhe(p); } },
    }, [
      el('td', { 'data-label': 'Pessoa' }, el('div', { class: 'ed-pessoa' }, [
        el('span', { class: 'ed-avatar', 'aria-hidden': 'true' }, iniciais(p.nome)),
        el('div', {}, [
          el('strong', {}, p.nome),
          el('span', { class: 'sub' }, [ROTULO_PERFIL[p.perfil], p.regional].filter(Boolean).join(' · ')),
        ]),
      ])),
      el('td', { 'data-label': 'Nota' }, OrganizacaoPessoasPage.#barraNota(p.nota, p.selo)),
      el('td', { 'data-label': 'Situação' }, this.#selo(p.selo)),
      el('td', { 'data-label': 'Variação' }, OrganizacaoPessoasPage.#variacao(p.variacao)),
      el('td', { 'data-label': 'Auditorias', class: 'ta-direita' }, String(p.auditorias)),
      el('td', { 'data-label': 'Principal ponto', class: 'ed-motivo' }, p.motivo),
      el('td', { class: 'ed-ir', 'aria-hidden': 'true' }, el('span', { class: 'ed-seta' }, icone('avancar', { tamanho: 16 }))),
    ]);

    return el('section', { class: 'tabela-wrapper' }, el('div', { class: 'tabela__scroll' }, el('table', { class: 'tabela ed-tabela' }, [
      el('thead', {}, el('tr', {}, [
        el('th', {}, 'Pessoa'), el('th', {}, 'Nota'), el('th', {}, 'Situação'),
        el('th', {}, 'vs. período anterior'), el('th', { class: 'ta-direita' }, 'Auditorias'),
        el('th', {}, 'Principal ponto'), el('th', { 'aria-hidden': 'true' }, ''),
      ])),
      el('tbody', { class: 'tabela__corpo' }, lista.map(linha)),
    ])));
  }

  /** A pessoa tem página própria: nota, critérios, evolução, erros de contagem e atividade. */
  #abrirDetalhe(p) {
    this.props.router.navegar(`/desempenho/pessoa/${p.id}?periodo=${this.#filtro.periodo}`);
  }

  /** CSV (separador `;`, com BOM para o Excel) do que está na tela, com os critérios de cada pessoa. */
  #exportar() {
    if (!this.#dados) return;
    const lista = this.#ordenadas(this.#visiveis());
    const nomesCriterios = ['Produtividade', 'Acuracidade', 'Recontagens', 'Pontualidade e constância',
      'Cobertura de auditorias', 'Tempo do ciclo', 'Resultado das lojas', 'Desempenho da equipe'];
    const cabecalho = ['Pessoa', 'Perfil', 'Regional', 'Auditorias', 'Nota', 'Situação', 'Variação (pts)',
      'Principal ponto', ...nomesCriterios];
    const celula = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const linhas = lista.map((p) => [
      p.nome, ROTULO_PERFIL[p.perfil], p.regional ?? '', p.auditorias, p.nota ?? '',
      p.selo ? this.#rotuloSelo(p.selo) : 'Em avaliação', p.variacao ?? '', p.motivo,
      ...nomesCriterios.map((n) => {
        const c = p.criterios.find((x) => x.nome === n);
        return c ? `${c.valor_texto}${c.nota === null ? '' : ` (nota ${c.nota})`}` : '';
      }),
    ]);
    const csv = [cabecalho, ...linhas].map((l) => l.map(celula).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
    const a = el('a', { href: url, download: `desempenho-equipes-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
