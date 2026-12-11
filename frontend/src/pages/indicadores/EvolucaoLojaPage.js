import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { campoSelecao, campoTexto } from '../../components/ui/campos.js';
import { el, limpar } from '../../utils/dom.js';
import { data as formatarData } from '../../utils/format.js';
import indicadoresApi from '../../services/api/indicadoresApi.js';
import {
  META, dataLonga, evolucaoChart, faixa, pct, pp, regressao, reais, rotuloCurto, ROTULO_FAIXA,
} from '../../components/charts/EvolucaoChart.js';
import { icone } from '../../components/ui/icones.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * Evolução de uma loja pelas auditorias finalizadas.
 *
 * De cima para baixo: o que mudou (resumo), o caminho (gráfico) e o detalhe (tabela). A
 * acuracidade financeira é o indicador principal; o alternador troca para a de SKU, sempre num
 * eixo só. A tendência é a reta de mínimos quadrados da série mostrada.
 *
 * Limiar de "estável": abaixo de 0,5 ponto percentual por auditoria a inclinação é tratada como
 * ruído, não como sinal — com 3 ou 4 pontos é fácil uma regressão dar uma inclinação minúscula
 * sem significado operacional.
 */
const LIMIAR_ESTAVEL = 0.5;

const METRICAS = {
  fin: { rotulo: 'Acuracidade financeira', curto: 'Financeira' },
  sku: { rotulo: 'Acuracidade (unidades)', curto: 'SKU' },
};

const numeroOuNulo = (v) => (v === null || v === undefined ? null : Number(v));

export default class EvolucaoLojaPage extends PaginaAutenticada {
  #corpo = null;
  #dados = null;
  #metrica = 'fin';
  #grafico = null;
  #filtros = { periodo_inicio: '', periodo_fim: '', auditoria_inicial_id: '' };

  get titulo() {
    return this.#dados ? `Evolução · ${this.#dados.loja.codigo_loja}` : 'Evolução da loja';
  }

  get subtitulo() {
    return this.#dados ? this.#dados.loja.nome_loja : null;
  }

  get acoes() {
    return [
      el('a', {
        class: 'btn btn--primario', href: '/nao-conformidades', 'data-rota': '',
      }, 'Voltar às lojas'),
    ];
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'evl evl--loja' }, el('p', { class: 'texto-suave' }, 'Carregando…'));
    this.aoDestruir(() => this.#grafico?.destruir());
    return this.#corpo;
  }

  async aoMontar() {
    await this.#carregar();
  }

  async #carregar() {
    try {
      const filtros = Object.fromEntries(Object.entries(this.#filtros).filter(([, v]) => v));
      this.#dados = await indicadoresApi.evolucao.loja(this.props.params.lojaId, filtros);
      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(
        el('p', { class: 'login__erro' }, mensagemDoErro(erro, 'Não foi possível carregar a evolução desta loja.')),
      );
    }
  }

  /** Os pontos da API como o gráfico e a tabela os usam. */
  get #pontos() {
    return this.#dados.pontos.map((p) => ({
      rotulo: rotuloCurto(p.numero),
      numero: p.numero,
      auditoriaId: p.auditoria_id,
      data: p.finalizada_em,
      fin: numeroOuNulo(p.acuracidade_financeira_custo),
      sku: numeroOuNulo(p.acuracidade_sku),
      div: numeroOuNulo(p.divergencia_absoluta_custo),
    }));
  }

  #renderizar() {
    this.#grafico?.destruir();
    limpar(this.#corpo);

    const titulo = this.elemento?.querySelector('.pagina-titulo');
    if (titulo) titulo.textContent = this.titulo;
    const sub = this.elemento?.querySelector('.pagina-sub');
    if (sub) { sub.textContent = this.subtitulo ?? ''; sub.hidden = !this.subtitulo; }

    if (!this.#dados.pontos.length) {
      this.#corpo.append(
        this.#renderFiltros(),
        el('section', { class: 'evl__card' }, [
          el('h2', { class: 'evl__titulo' }, 'Nenhuma auditoria finalizada'),
          el('p', { class: 'estado-vazio-cartao' }, [
            icone('vazio', { tamanho: 32, classe: 'estado-vazio-cartao__icone' }),
            'Não há auditorias finalizadas desta loja no período selecionado.',
          ]),
        ]),
      );
      return;
    }

    this.#corpo.append(
      this.#renderFiltros(),
      this.#renderResumo(),
      this.#renderGrafico(),
      this.#renderTabela(),
    );
  }

  // --- filtros ---------------------------------------------------------------

  #renderFiltros() {
    const periodoInicio = campoTexto({
      rotulo: 'Período — de', nome: 'periodo_inicio', tipo: 'date', valor: this.#filtros.periodo_inicio,
    });
    const periodoFim = campoTexto({
      rotulo: 'Período — até', nome: 'periodo_fim', tipo: 'date', valor: this.#filtros.periodo_fim,
    });
    // O gráfico parte de uma auditoria já realizada: ela e as seguintes da loja.
    const inicial = campoSelecao({
      rotulo: 'A partir da auditoria', nome: 'auditoria_inicial_id', vazio: 'Desde a primeira',
      valor: this.#filtros.auditoria_inicial_id,
      opcoes: (this.#dados?.auditorias_disponiveis ?? []).map((a) => ({
        valor: a.auditoria_id, rotulo: `${rotuloCurto(a.numero)} · ${formatarData(a.finalizada_em)}`,
      })),
    });

    const aplicar = () => {
      this.#filtros = {
        periodo_inicio: periodoInicio.valor(),
        periodo_fim: periodoFim.valor(),
        auditoria_inicial_id: inicial.valor(),
      };
      this.#carregar();
    };
    periodoInicio.input.addEventListener('change', aplicar);
    periodoFim.input.addEventListener('change', aplicar);
    inicial.input.addEventListener('change', aplicar);

    // Barra em pílulas, no mesmo estilo da tela Conformidade (`.evl__barra`).
    return el('section', { class: 'evl__barra', 'aria-label': 'Filtros' },
      [inicial.elemento, periodoInicio.elemento, periodoFim.elemento]);
  }

  // --- resumo ------------------------------------------------------------------

  #renderResumo() {
    const m = this.#metrica;
    const comValor = this.#pontos.filter((p) => p[m] !== null);
    const valores = comValor.map((p) => p[m]);
    const atual = valores.at(-1) ?? null;
    const anterior = valores.length > 1 ? valores.at(-2) : null;
    const delta = atual !== null && anterior !== null ? atual - anterior : null;
    const tend = regressao(valores);

    let tendencia = ['neutro', 'Sem tendência', 'Precisa de 2 auditorias'];
    if (tend) {
      const i = tend.inclinacao;
      const texto = `${pp(i)} por auditoria`;
      tendencia = i > LIMIAR_ESTAVEL ? ['ok', 'Melhorando', texto]
        : i < -LIMIAR_ESTAVEL ? ['critico', 'Piorando', texto]
          : ['neutro', 'Estável', texto];
    }

    const todos = this.#pontos;
    // `tom`: 'marinho' destaca o indicador principal; os demais são brancos.
    const kpi = (tom, ico, rotulo, valor, sub) => el('div', { class: `evl__kpi evl__kpi--${tom}` }, [
      el('span', { class: 'evl__kpi-icone', 'aria-hidden': 'true' }, icone(ico, { tamanho: 20 })),
      el('div', { class: 'evl__kpi-texto' }, [
        el('span', { class: 'evl__kpi-rotulo' }, rotulo),
        el('strong', { class: 'evl__kpi-valor' }, valor),
        el('span', { class: 'evl__kpi-sub' }, sub),
      ]),
    ]);
    const selo = (tom, texto) => el('span', { class: `evl__selo evl__selo--${tom}` }, texto);

    return el('div', { class: 'evl__kpis' }, [
      kpi('marinho', 'indicadores', `${METRICAS[m].rotulo} atual`, atual === null ? '—' : pct(atual),
        atual === null ? '' : [selo(faixa(atual), ROTULO_FAIXA[faixa(atual)]), `meta ${META}%`]),
      kpi('branco', delta !== null && delta < 0 ? 'descendo' : 'subindo', 'Variação desde a anterior', delta === null ? '—' : pp(delta),
        delta === null
          ? 'Só há uma auditoria'
          : [icone(delta >= 0 ? 'subindo' : 'descendo', { tamanho: 14 }), `de ${pct(anterior)} para ${pct(atual)}`]),
      kpi('branco', 'desempenho', 'Tendência', tendencia[1], [selo(tendencia[0], tendencia[2])]),
      kpi('branco', 'auditoria', 'Auditorias finalizadas', String(todos.length),
        `${dataLonga(todos[0].data)}${todos.length > 1 ? ` a ${dataLonga(todos.at(-1).data)}` : ''}`),
    ]);
  }

  // --- gráfico -----------------------------------------------------------------

  #renderGrafico() {
    const m = this.#metrica;
    const pontos = this.#pontos.filter((p) => p[m] !== null).map((p) => ({ ...p, valor: p[m] }));

    const alternar = el('div', { class: 'evl__seg', role: 'group', 'aria-label': 'Indicador' },
      Object.entries(METRICAS).map(([chave, info]) => el('button', {
        type: 'button', 'aria-pressed': String(chave === m),
        onclick: () => { this.#metrica = chave; this.#renderizar(); },
      }, info.curto)));

    let corpo;
    if (pontos.length) {
      this.#grafico = evolucaoChart({ pontos, nomeMetrica: METRICAS[m].rotulo });
      corpo = this.#grafico.elemento;
    } else {
      this.#grafico = null;
      corpo = el('p', { class: 'texto-suave' }, 'Nenhuma das auditorias tem este indicador calculado.');
    }

    return el('section', { class: 'evl__card' }, [
      el('div', { class: 'evl__cab' }, [
        el('div', {}, [
          el('h2', { class: 'evl__titulo' }, `${METRICAS[m].rotulo} por auditoria`),
          el('p', { class: 'evl__desc' }, 'Cada ponto é uma auditoria finalizada. Passe o mouse para ver o detalhe.'),
        ]),
        alternar,
      ]),
      corpo,
      pontos.length
        ? el('div', { class: 'evl__legenda' }, [
          el('span', {}, [el('i'), METRICAS[m].rotulo]),
          pontos.length > 1 ? el('span', {}, [el('i', { class: 'tr' }), 'Tendência']) : null,
          el('span', {}, [el('i', { class: 'mt' }), `Meta ${META}%`]),
        ])
        : null,
      pontos.length === 1
        ? el('p', { class: 'evl__aviso' },
          'Só há uma auditoria finalizada nesta seleção: o ponto dela já aparece, e a linha de evolução e '
          + 'a tendência surgem a partir da segunda.')
        : null,
    ]);
  }

  // --- tabela --------------------------------------------------------------------

  #renderTabela() {
    const m = this.#metrica;
    const pontos = this.#pontos;
    const linhas = [...pontos].reverse().map((pt, idx) => {
      const i = pontos.length - 1 - idx;
      const anterior = i > 0 ? pontos[i - 1][m] : null;
      const delta = pt[m] !== null && anterior !== null ? pt[m] - anterior : null;
      const f = pt[m] === null ? null : faixa(pt[m]);
      const irParaDivergencias = () => this.props.router.navegar(`/auditorias/${pt.auditoriaId}/divergencias`);
      return el('tr', {
        class: ['evl__linha', idx === 0 ? 'ultima' : null].filter(Boolean).join(' '),
        tabindex: 0,
        role: 'link',
        'aria-label': `Ver as divergências da auditoria ${pt.numero}`,
        onclick: irParaDivergencias,
        onkeydown: (e) => { if (e.key === 'Enter') irParaDivergencias(); },
      }, [
        el('td', {}, [el('strong', {}, pt.rotulo), idx === 0 ? el('span', { class: 'evl__recente' }, 'mais recente') : null]),
        el('td', {}, formatarData(pt.data)),
        el('td', { class: 'num' }, pt[m] === null ? '—' : pct(pt[m])),
        el('td', { class: 'num' }, delta === null ? '—' : pp(delta)),
        el('td', {}, f ? el('span', { class: `evl__selo evl__selo--${f}` }, ROTULO_FAIXA[f]) : '—'),
        el('td', { class: 'num' }, pt.div === null ? '—' : reais(pt.div)),
        el('td', { class: 'evl__ir' }, [el('span', {}, 'Ver divergências'), el('span', { class: 'evl__seta' }, icone('avancar', { tamanho: 16 }))]),
      ]);
    });

    return el('section', { class: 'evl__card' }, [
      el('div', { class: 'evl__cab' }, el('div', {}, [
        el('h2', { class: 'evl__titulo' }, 'Auditorias realizadas'),
        el('p', { class: 'evl__desc' }, 'Clique numa auditoria para ver as divergências dela.'),
      ])),
      el('div', { class: 'evl__rolagem' }, el('table', { class: 'evl__tab' }, [
        el('thead', {}, el('tr', {}, [
          el('th', {}, 'Auditoria'), el('th', {}, 'Finalizada em'), el('th', { class: 'num' }, METRICAS[m].curto),
          el('th', { class: 'num' }, 'Variação'), el('th', {}, 'Situação'), el('th', { class: 'num' }, 'Divergência abs.'),
          el('th', {}, ''),
        ])),
        el('tbody', {}, linhas),
      ])),
    ]);
  }
}
