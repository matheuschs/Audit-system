import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { campoSelecao } from '../../components/ui/campos.js';
import { campoIntervaloData } from '../../components/ui/campoIntervaloData.js';
import { abas } from '../../components/ui/Abas.js';
import { abrirDrawer } from '../../components/ui/Drawer.js';
import { icone } from '../../components/ui/icones.js';
import { el, limpar } from '../../utils/dom.js';
import appStore from '../../core/store.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import indicadoresApi from '../../services/api/indicadoresApi.js';
import { regionais as regionaisApi, marcas as marcasApi, lojas as lojasApi } from '../../services/api/cadastroApi.js';
import { listarTudo } from '../../services/api/listagemCompleta.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { mensagemDoErro } from '../../services/erros.js';
import { criarEvolucaoConformidade } from './renderEvolucaoConformidade.js';
import { renderKpis } from './renderKpis.js';
import { renderVisaoGeral } from './renderVisaoGeral.js';
import { renderFinanceiro } from './renderFinanceiro.js';
import { renderCausas } from './renderCausas.js';
import { renderRede } from './renderRede.js';
import { campoLojaBusca } from './campoLojaBusca.js';

/**
 * Indicadores — painel estratégico da diretoria (`indicador.visualizar`).
 *
 * Cinco KPIs sempre visíveis (acuracidade e divergência financeira, cada um
 * com a variação vs. período anterior) e quatro abas por tema, cada uma
 * respondendo uma pergunta só:
 *
 *   Visão geral — como a conformidade evolui e onde está pior (regional);
 *   Financeiro  — quanto se perde, e em que proporção falta × sobra;
 *   Classificação — que tipo de divergência (falta, sobra, não localizado…);
 *   Rede        — conformidade por regional/marca/UF e onde agir (lojas).
 *
 * O período vem dos chips do cabeçalho e vale para TUDO: KPIs, gráficos,
 * ranking e a série de evolução. Os demais filtros (regional, marca, UF,
 * loja e um período personalizado) ficam numa gaveta, e os ativos aparecem
 * resumidos em chips removíveis acima dos KPIs.
 *
 * Sem acesso a indicadores, fica a confirmação de sessão de sempre — um
 * painel vazio ou quebrado seria pior que não mostrar nada.
 */

const PERIODOS = [
  { chave: '7d', rotulo: '7 dias', dias: 7 },
  { chave: '30d', rotulo: '30 dias', dias: 30 },
  { chave: '90d', rotulo: '3 meses', dias: 90 },
  { chave: '180d', rotulo: '6 meses', dias: 180 },
  { chave: '365d', rotulo: '12 meses', dias: 365 },
];

const ABAS = [
  { chave: 'visao', rotulo: 'Visão geral' },
  { chave: 'financeiro', rotulo: 'Financeiro' },
  { chave: 'causas', rotulo: 'Classificação' },
  { chave: 'rede', rotulo: 'Rede' },
];

const FILTROS_VAZIOS = Object.freeze({ de: '', ate: '', regional_id: '', marca_id: '', uf: '', loja_id: '' });

/** `AAAA-MM-DD` no fuso LOCAL — `toISOString()` devolveria o dia UTC e, à noite
 * no Brasil, já seria "amanhã". */
function isoLocal(data) {
  const p = (n) => String(n).padStart(2, '0');
  return `${data.getFullYear()}-${p(data.getMonth() + 1)}-${p(data.getDate())}`;
}

/** Soma dias a uma data `AAAA-MM-DD` sem passar por fuso. */
function somarDias(iso, dias) {
  const [a, m, d] = iso.split('-').map(Number);
  return isoLocal(new Date(a, m - 1, d + dias));
}

const dataBR = (iso) => iso.split('-').reverse().join('/');

export default class DashboardPage extends PaginaAutenticada {
  #corpo = null;
  #periodo = '90d';
  #filtros = { ...FILTROS_VAZIOS };
  #listas = { regionais: [], marcas: [], lojas: [] };
  #dados = null;
  #ranking = { piores: [], melhores: [] };
  #aba = 'visao';
  #recorte = 'regional';
  #rankingAtivo = 'piores';

  #evolucao = null;
  #evolucaoEstado = { carregando: true };
  #requisicao = 0;
  #pendente = null;

  #chipsPeriodo = [];
  #botaoFiltros = null;

  get titulo() {
    return 'Indicadores';
  }

  get subtitulo() {
    return this.#propriaLoja
      ? 'Acuracidade e perdas financeiras da sua loja.'
      : 'Visão estratégica: acuracidade, perdas financeiras e onde agir na rede.';
  }

  /** Quem só vê a própria loja (Gestor de Loja): sem rede, sem filtros de regional/marca/UF/loja. */
  get #propriaLoja() {
    return sessao.soDaPropriaLoja();
  }

  /** As abas do painel: sem "Rede" para quem só vê a própria loja. */
  get #abasVisiveis() {
    return this.#propriaLoja ? ABAS.filter((a) => a.chave !== 'rede') : ABAS;
  }

  /**
   * Ações da PÁGINA (cabeçalho, via `AppShell` → `.pagina-acoes`), lidas uma
   * única vez — por isso o estado dos chips e do contador de filtros é
   * atualizado em cima dos MESMOS elementos (`#marcarPeriodo`,
   * `#atualizarContador`), nunca recriando a fileira.
   *
   * "Recalcular reincidência" checa a PRÓPRIA permissão (`configuracao.editar`). O botão
   * "Exportar" saiu desta tela em 30/11/2026 (a exportação continua nas demais telas).
   */
  get acoes() {
    if (!this.#temAcesso()) return [];

    this.#chipsPeriodo = PERIODOS.map((p) => el('button', {
      class: 'ind-periodos__item',
      type: 'button',
      dataset: { periodo: p.chave },
      'aria-pressed': String(this.#periodo === p.chave),
      onclick: () => this.#trocarPeriodo(p.chave),
    }, p.rotulo));

    this.#botaoFiltros = el('button', {
      class: 'btn btn--secundario btn--pequeno',
      type: 'button',
      onclick: () => this.#abrirFiltros(),
    });
    this.#atualizarContador();

    const acoes = [
      el('div', { class: 'ind-acoes' }, [
        el('div', { class: 'ind-periodos', role: 'group', 'aria-label': 'Período do painel' }, this.#chipsPeriodo),
        this.#botaoFiltros,
        this.#renderRecalcular(),
      ]),
    ];
    return acoes;
  }

  #temAcesso() {
    return sessao.pode('indicador.visualizar');
  }

  renderConteudo() {
    if (!this.#temAcesso()) return this.#renderSemAcesso();

    this.#corpo = el('div', { class: 'ind-pagina' }, this.#renderSkeleton());
    return this.#corpo;
  }

  /** Formato aproximado do conteúdo real — evita o "salto" de layout de um
   * "Carregando…" sendo trocado por um painel bem maior. */
  #renderSkeleton() {
    const metrica = () => el('div', { class: 'metrica', 'aria-hidden': 'true' }, [
      blocoSkeleton({ altura: '.7rem', largura: '60%' }),
      blocoSkeleton({ altura: '1.5rem', largura: '75%' }),
    ]);
    const cartao = () => el('section', { class: 'cartao', 'aria-hidden': 'true' }, [
      blocoSkeleton({ altura: '1rem', largura: '40%' }),
      el('div', { style: { marginTop: 'var(--e-4)' } }, blocoSkeleton({ altura: '12rem' })),
    ]);

    return el('div', { class: 'ind-pilha', 'aria-busy': 'true' }, [
      el('div', { class: 'ind-kpis' }, [
        el('div', { class: 'metricas ind-kpis__cartoes' }, [metrica(), metrica()]),
        el('div', { class: 'metricas ind-kpis__cartoes ind-kpis__cartoes--3' }, [metrica(), metrica(), metrica()]),
      ]),
      el('div', { class: 'ind-grade ind-grade--2-1' }, [cartao(), cartao()]),
    ]);
  }

  async aoMontar() {
    if (!this.#temAcesso()) return;

    // O gráfico escolhe o viewBox pela largura da tela: refaz ao redimensionar.
    this.ouvir(window, 'resize', () => {
      clearTimeout(this.#pendente);
      this.#pendente = setTimeout(() => this.#dados && this.#renderizar(), 150);
    });
    this.aoDestruir(() => clearTimeout(this.#pendente));

    // `/regionais`, `/marcas` e `/lojas` exigem `loja.listar` — a Diretoria
    // (só leitura) e o Gestor de Loja não têm. Para eles, as rotas
    // "/minhas" devolvem a mesma lista sem a permissão de cadastro
    // (regional/marca não são dado sensível; loja usa o próprio escopo).
    // O `catch` cobre a falha imprevisível: filtro sem opções não impede o painel.
    try {
      const [r, m, l] = sessao.pode('loja.listar')
        ? await Promise.all([regionaisApi.listar(), marcasApi.listar(), listarTudo(lojasApi.listar).then((data) => ({ data }))])
        : await Promise.all([regionaisApi.minhas(), marcasApi.minhas(), lojasApi.minhas()]);
      this.#listas = { regionais: r.data, marcas: m.data, lojas: l.data ?? [] };
      this.#mostrarLojaNoCabecalho();
    } catch {
      // Filtro sem opções de regional/marca/loja não impede o uso do painel.
    }

    await this.#carregar();
  }

  /** Quem só vê uma loja: o nome dela no cabeçalho, para ficar claro de que loja são os números. */
  #mostrarLojaNoCabecalho() {
    if (!this.#propriaLoja || this.#listas.lojas.length !== 1) return;
    const [loja] = this.#listas.lojas;
    const sub = this.elemento?.querySelector('.pagina-sub');
    if (sub) {
      sub.textContent = `${loja.codigo_loja} — ${loja.nome_loja} · acuracidade e perdas financeiras da sua loja.`;
      sub.hidden = false;
    }
  }

  // --- período e filtros -------------------------------------------------------

  /** Intervalo de datas do período da página — o que o executivo e o ranking
   * recebem. O fim é INCLUSIVO na API (o último dia inteiro entra), então vai
   * a data crua — sem compensação de +1 dia. */
  #intervalo() {
    if (this.#periodo === 'personalizado' && this.#filtros.de && this.#filtros.ate) {
      return { periodo_inicio: this.#filtros.de, periodo_fim: this.#filtros.ate };
    }
    const dias = PERIODOS.find((p) => p.chave === this.#periodo)?.dias ?? 90;
    const hoje = isoLocal(new Date());
    return { periodo_inicio: somarDias(hoje, -dias), periodo_fim: hoje };
  }

  #recorteDeRede() {
    const { de, ate, ...demais } = this.#filtros;
    return Object.fromEntries(Object.entries(demais).filter(([, v]) => v));
  }

  #filtrosExecutivo() {
    return { ...this.#intervalo(), ...this.#recorteDeRede() };
  }

  #filtrosEvolucao() {
    const periodo = this.#periodo === 'personalizado'
      ? { periodo: 'personalizado', de: this.#filtros.de, ate: this.#filtros.ate }
      : { periodo: this.#periodo };
    return { ...periodo, ...this.#recorteDeRede() };
  }

  #rotuloDoPeriodo() {
    if (this.#periodo === 'personalizado') return `${dataBR(this.#filtros.de)} a ${dataBR(this.#filtros.ate)}`;
    return PERIODOS.find((p) => p.chave === this.#periodo)?.rotulo.toLowerCase() ?? '';
  }

  #trocarPeriodo(chave) {
    if (this.#periodo === chave) return;
    this.#periodo = chave;
    this.#filtros = { ...this.#filtros, de: '', ate: '' };
    this.#marcarPeriodo();
    this.#atualizarContador();
    this.#carregar();
  }

  #marcarPeriodo() {
    for (const botao of this.#chipsPeriodo) {
      botao.setAttribute('aria-pressed', String(botao.dataset.periodo === this.#periodo));
    }
  }

  /** Quantos filtros além dos chips de período estão valendo. */
  #quantosFiltros() {
    return Object.values(this.#filtros).filter(Boolean).length - (this.#periodo === 'personalizado' ? 1 : 0);
  }

  #atualizarContador() {
    if (!this.#botaoFiltros) return;
    const n = this.#quantosFiltros();
    this.#botaoFiltros.replaceChildren(
      icone('filtrar', { tamanho: 16 }),
      ' Filtros',
      n > 0 ? el('span', { class: 'ind-contador', 'aria-label': `${n} filtro(s) ativo(s)` }, String(n)) : '',
    );
  }

  #limparTudo() {
    this.#periodo = '90d';
    this.#filtros = { ...FILTROS_VAZIOS };
    this.#marcarPeriodo();
    this.#atualizarContador();
    this.#carregar();
  }

  /** Remove UM filtro (chip ×). Remover o período personalizado volta aos 3 meses. */
  #remover(chave) {
    if (chave === 'periodo') {
      this.#periodo = '90d';
      this.#filtros = { ...this.#filtros, de: '', ate: '' };
      this.#marcarPeriodo();
    } else {
      this.#filtros = { ...this.#filtros, [chave]: '' };
    }
    this.#atualizarContador();
    this.#carregar();
  }

  #abrirFiltros() {
    const periodo = campoIntervaloData({
      rotulo: 'Período personalizado', nome: 'periodo', de: this.#filtros.de, ate: this.#filtros.ate,
    });
    const propriaLoja = this.#propriaLoja;
    const regional = campoSelecao({
      rotulo: 'Regional', nome: 'regional_id', vazio: 'Todas as regionais', valor: this.#filtros.regional_id,
      opcoes: this.#listas.regionais.map((r) => ({ valor: r.id, rotulo: r.nome })),
    });
    const marca = campoSelecao({
      rotulo: 'Marca', nome: 'marca_id', vazio: 'Todas as marcas', valor: this.#filtros.marca_id,
      opcoes: this.#listas.marcas.map((m) => ({ valor: m.id, rotulo: m.nome })),
    });
    // Opções das lojas REALMENTE cadastradas, não dos 27 estados: não existe
    // enum de UF no sistema (`estado` é texto livre de 2 letras), e oferecer
    // um estado sem loja devolveria um filtro que sempre esvazia o painel.
    const ufs = [...new Set(this.#listas.lojas.map((l) => l.estado).filter(Boolean))].sort();
    const uf = campoSelecao({
      rotulo: 'UF', nome: 'uf', vazio: 'Todas as UFs', valor: this.#filtros.uf,
      opcoes: ufs.map((sigla) => ({ valor: sigla, rotulo: sigla })),
    });
    const loja = campoLojaBusca({ valor: this.#filtros.loja_id, lojas: this.#listas.lojas });

    const aplicar = ({ fechar }) => {
      const { de, ate } = periodo.valor();
      if (Boolean(de) !== Boolean(ate)) return periodo.definirErro('Informe as duas datas, ou nenhuma.');
      if (de && ate && de > ate) return periodo.definirErro('A data inicial não pode ser depois da final.');
      periodo.definirErro('');

      const personalizado = Boolean(de && ate);
      this.#periodo = personalizado ? 'personalizado' : (this.#periodo === 'personalizado' ? '90d' : this.#periodo);
      this.#filtros = {
        de: personalizado ? de : '',
        ate: personalizado ? ate : '',
        // Quem vê só a própria loja não filtra por regional/marca/UF/loja: o recorte é o escopo dele.
        regional_id: propriaLoja ? '' : regional.valor(),
        marca_id: propriaLoja ? '' : marca.valor(),
        uf: propriaLoja ? '' : uf.valor(),
        loja_id: propriaLoja ? '' : loja.valor(),
      };
      this.#marcarPeriodo();
      this.#atualizarContador();
      fechar();
      return this.#carregar();
    };

    abrirDrawer({
      titulo: 'Filtros',
      descricao: propriaLoja
        ? 'Recorta o painel pelo período.'
        : 'Recortam todo o painel: KPIs, gráficos e ranking.',
      conteudo: el('div', { class: 'pilha' },
        propriaLoja
          ? [periodo.elemento]
          : [periodo.elemento, regional.elemento, marca.elemento, uf.elemento, loja.elemento]),
      acoes: [
        { rotulo: 'Limpar', classe: 'btn--secundario', fechaAoConcluir: false, executar: ({ fechar }) => { fechar(); this.#limparTudo(); } },
        { rotulo: 'Aplicar', classe: 'btn--primario', fechaAoConcluir: false, executar: aplicar },
      ],
    });
  }

  /** Chips dos filtros em vigor, cada um removível. */
  #renderFiltrosAtivos() {
    const nomeDe = (lista, id, campo = 'nome') => lista.find((x) => String(x.id) === String(id))?.[campo] ?? id;
    const f = this.#filtros;
    const ativos = [];
    if (this.#periodo === 'personalizado') ativos.push({ chave: 'periodo', rotulo: 'Período', valor: this.#rotuloDoPeriodo() });
    if (f.regional_id) ativos.push({ chave: 'regional_id', rotulo: 'Regional', valor: nomeDe(this.#listas.regionais, f.regional_id) });
    if (f.marca_id) ativos.push({ chave: 'marca_id', rotulo: 'Marca', valor: nomeDe(this.#listas.marcas, f.marca_id) });
    if (f.uf) ativos.push({ chave: 'uf', rotulo: 'UF', valor: f.uf });
    if (f.loja_id) {
      const loja = this.#listas.lojas.find((l) => String(l.id) === String(f.loja_id));
      ativos.push({ chave: 'loja_id', rotulo: 'Loja', valor: loja ? `${loja.codigo_loja} — ${loja.nome_loja}` : f.loja_id });
    }
    if (!ativos.length) return null;

    return el('div', { class: 'ind-filtros-ativos', role: 'group', 'aria-label': 'Filtros aplicados' }, [
      el('span', { class: 'ind-filtros-ativos__rotulo' }, 'Filtrando por'),
      ...ativos.map((a) => el('span', { class: 'ind-chip' }, [
        el('span', {}, [el('span', { class: 'ind-chip__chave' }, `${a.rotulo}: `), a.valor]),
        el('button', {
          class: 'ind-chip__remover',
          type: 'button',
          'aria-label': `Remover filtro ${a.rotulo}`,
          onclick: () => this.#remover(a.chave),
        }, icone('fechar', { tamanho: 12 })),
      ])),
      el('button', { class: 'ind-filtros-ativos__limpar', type: 'button', onclick: () => this.#limparTudo() }, 'Limpar tudo'),
    ]);
  }

  // --- carga -------------------------------------------------------------------

  async #carregar() {
    // Resposta de um filtro antigo nunca pode sobrescrever a do filtro atual.
    const requisicao = (this.#requisicao += 1);
    const filtros = this.#filtrosExecutivo();

    limpar(this.#corpo);
    this.#corpo.append(this.#renderSkeleton());

    try {
      // O ranking de lojas só existe na aba Rede: quem vê uma loja só não o carrega.
      const semRanking = Promise.resolve({ data: [] });
      const [dados, piores, melhores] = await Promise.all([
        indicadoresApi.dashboard.executivo(filtros),
        this.#propriaLoja ? semRanking : indicadoresApi.ranking.lojas({ ...filtros, ordenar: 'conformidade_asc', limit: 5 }),
        this.#propriaLoja ? semRanking : indicadoresApi.ranking.lojas({ ...filtros, ordenar: 'conformidade_desc', limit: 5 }),
      ]);
      if (requisicao !== this.#requisicao) return;

      this.#dados = dados;
      this.#ranking = { piores: piores.data ?? [], melhores: melhores.data ?? [] };
      this.#evolucaoEstado = { carregando: true };
      this.#renderizar();
      this.#carregarEvolucao(requisicao);
    } catch (erro) {
      if (requisicao !== this.#requisicao) return;
      limpar(this.#corpo);
      this.#corpo.append(
        el('p', { class: 'login__erro', role: 'alert' }, mensagemDoErro(erro, 'Não foi possível carregar os indicadores.')),
      );
    }
  }

  /** A série é uma requisição à parte: o painel aparece sem esperar por ela. */
  async #carregarEvolucao(requisicao) {
    try {
      const dados = await indicadoresApi.evolucao.conformidade(this.#filtrosEvolucao());
      if (requisicao !== this.#requisicao) return;
      this.#evolucaoEstado = { dados };
    } catch (erro) {
      if (requisicao !== this.#requisicao) return;
      this.#evolucaoEstado = { erro: mensagemDoErro(erro, 'Não foi possível carregar a evolução da conformidade.') };
    }
    this.#evolucao?.definirEstado(this.#evolucaoEstado);
  }

  // --- composição --------------------------------------------------------------

  #renderizar() {
    limpar(this.#corpo);

    this.#corpo.append(
      ...[
        this.#renderFiltrosAtivos(),
        renderKpis(this.#dados.totais, this.#dados.tendencias),
        el('div', { class: 'ind-abas' }, [
          abas({
            itens: this.#abasVisiveis,
            ativa: this.#aba,
            rotulo: 'Temas dos indicadores',
            idPainel: 'ind-painel',
            aoTrocar: (chave) => {
              this.#aba = chave;
              this.#renderizar();
              this.#corpo.querySelector(`#aba-${chave}`)?.focus();
            },
          }),
        ]),
        el('div', {
          class: 'ind-painel',
          id: 'ind-painel',
          role: 'tabpanel',
          'aria-labelledby': `aba-${this.#aba}`,
          tabindex: '0',
        }, this.#renderPainel()),
      ].filter(Boolean),
    );
  }

  #renderPainel() {
    const dados = this.#dados;
    switch (this.#aba) {
      case 'financeiro':
        return renderFinanceiro(dados);
      case 'causas':
        return renderCausas(dados);
      case 'rede':
        return renderRede(dados, this.#ranking, {
          recorte: this.#recorte,
          aoTrocarRecorte: (chave) => { this.#recorte = chave; this.#renderizar(); },
          rankingAtivo: this.#rankingAtivo,
          aoTrocarRanking: (chave) => { this.#rankingAtivo = chave; this.#renderizar(); },
          aoNavegar: (href) => this.props.router.navegar(href),
        });
      default:
        // O cartão é recriado a cada renderização: recebe o estado que já
        // temos (série pronta, erro ou ainda carregando).
        this.#evolucao = criarEvolucaoConformidade({
          descricao: `Acompanha o período escolhido (${this.#rotuloDoPeriodo()}).`,
        });
        this.#evolucao.definirEstado(this.#evolucaoEstado);
        return renderVisaoGeral(dados, this.#evolucao, { propriaLoja: this.#propriaLoja });
    }
  }

  // --- ações do cabeçalho --------------------------------------------------------

  #renderRecalcular() {
    if (!sessao.pode('configuracao.editar')) return null;
    return el('button', {
      class: 'btn btn--secundario btn--pequeno',
      type: 'button',
      title: 'Recalcula quais produtos são reincidentes em cada loja (RN-26).',
      onclick: async (evento) => {
        const botao = evento.currentTarget;
        botao.disabled = true;
        try {
          await indicadoresApi.atualizarReincidencia();
          toast.sucesso('Reincidência recalculada.');
        } catch (erro) {
          toast.erro(mensagemDoErro(erro, 'Não foi possível recalcular a reincidência.'));
        } finally {
          botao.disabled = false;
        }
      },
    }, 'Recalcular reincidência');
  }

  // --- sem acesso a indicadores --------------------------------------------------

  #renderSemAcesso() {
    const vinculos = appStore.get('vinculos') ?? [];
    const permissoes = appStore.get('permissoes') ?? [];

    return el('div', { class: 'grade' }, [
      el('section', { class: 'cartao' }, [
        el('h2', { class: 'cartao__titulo' }, 'Seu acesso'),
        vinculos.length
          ? el(
            'ul',
            { class: 'lista-simples', role: 'list' },
            vinculos.map((v) => el('li', {}, [
              el('strong', {}, rotuloPerfil(v.perfil)),
              el('span', { class: 'texto-suave' }, ` · ${rotuloEscopo(v)}`),
            ])),
          )
          : el('p', { class: 'texto-suave' }, 'Nenhum perfil vinculado. Procure o administrador.'),
        el('p', { class: 'texto-suave cartao__nota' }, `${permissoes.length} permissões efetivas`),
      ]),
    ]);
  }
}

const PERFIS_ROTULO = {
  ADMIN: 'Administrador',
  GESTOR_AUDITORIA: 'Gestor de Auditoria',
  AUDITOR: 'Auditor',
  GESTOR_LOJA: 'Gestor da Loja',
  DIRETORIA: 'Diretoria',
  GESTOR_REGIONAL: 'Gestor Regional',
};

function rotuloPerfil(codigo) {
  return PERFIS_ROTULO[codigo] ?? codigo;
}

function rotuloEscopo(vinculo) {
  if (vinculo.escopo_tipo === 'GLOBAL') return 'todas as lojas';
  if (vinculo.escopo_tipo === 'REGIONAL') return `regional ${vinculo.escopo_id}`;
  return `loja ${vinculo.escopo_id}`;
}
