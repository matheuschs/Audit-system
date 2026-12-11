import { el } from '../../../utils/dom.js';
import { moeda, moedaCompacta, inteiro } from '../../../utils/format.js';
import {
  cartao, rosca, pct, variacao, semBase, temValor, icone, rotuloInstante, rotuloInstanteLongo,
} from './comuns.js';

/**
 * Segunda linha da Central executiva: Execução do Plano, Qualidade da
 * Auditoria e Impacto Financeiro — três cartões de altura igual.
 */

// --- Execução do Plano --------------------------------------------------------

/**
 * Universo = auditorias com data prevista DENTRO do período (o mesmo do KPI
 * "Cumprimento do plano"), quebrado em situações mutuamente exclusivas. O
 * centro mostra `planejadas`, que bate com o "de 28" do KPI.
 */
export function renderExecucao(d, { ctaAuditorias = null } = {}) {
  const p = d.plano;
  const fatias = [
    { chave: 'concluidas', rotulo: 'Concluídas', cor: 'var(--conforme)' },
    { chave: 'em_andamento', rotulo: 'Em andamento', cor: 'var(--azul-500)' },
    { chave: 'atrasadas', rotulo: 'Atrasadas', cor: 'var(--atencao)' },
    { chave: 'a_iniciar', rotulo: 'A iniciar', cor: 'var(--azul-300)' },
    { chave: 'canceladas', rotulo: 'Canceladas', cor: 'var(--neutro-500)' },
  ].map((f) => ({ ...f, valor: p[f.chave] ?? 0 }));

  const corpo = p.planejadas
    ? el('div', { class: 'ce-rosca-bloco' }, [
      rosca({
        fatias,
        centro: inteiro(p.planejadas),
        subtitulo: 'planejadas',
        descricao: `Execução do plano: ${fatias.map((f) => `${f.rotulo} ${f.valor}`).join(', ')} de ${p.planejadas} planejadas.`,
      }),
      legenda(fatias.map((f) => ({
        cor: f.cor, rotulo: f.rotulo, valor: inteiro(f.valor), extra: pct((f.valor / p.planejadas) * 100),
      }))),
    ])
    : semBase('Nenhuma auditoria com data prevista no período.');

  return cartao({
    titulo: 'Execução do Plano',
    classe: 'ce-cartao--execucao',
    ajuda: {
      corpo: [
        'Todas as auditorias com data prevista dentro do período, pela situação atual de cada uma.',
        'Atrasada: ainda não iniciada e com a data prevista vencida. Em andamento: já iniciada, ainda aberta.',
      ],
    },
    cta: ctaAuditorias,
    corpo,
  });
}

function legenda(linhas) {
  return el('ul', { class: 'ce-legenda', role: 'list' }, linhas.map((l) => el('li', { class: 'ce-legenda__linha' }, [
    el('span', { class: 'ce-legenda__cor', style: { background: l.cor } }),
    el('span', { class: 'ce-legenda__rotulo' }, l.rotulo),
    el('span', { class: 'ce-legenda__valor' }, l.valor),
    l.extra !== undefined ? el('span', { class: 'ce-legenda__extra' }, l.extra) : null,
  ])));
}

// --- Qualidade da Auditoria ---------------------------------------------------

/**
 * Donut = Conformidade (unidades) (o mesmo número do KPI 1 — aqui com a quebra
 * conforme × divergente). A lista ao lado NÃO repete a acuracidade: traz a
 * leitura POR AUDITORIA (quantas terminaram sem nenhuma divergência), o
 * volume de não conformidades e a reincidência.
 */
export function renderQualidade(d, { ctaDetalhes = null } = {}) {
  const conf = d.conformidade;
  const nc = d.nao_conformidades;
  const aud = d.auditorias;

  if (!temValor(conf.atual)) {
    return cartao({
      titulo: 'Qualidade da Auditoria',
      cta: ctaDetalhes,
      corpo: semBase('Nenhuma auditoria finalizada no período — não há conformidade para medir.'),
    });
  }

  const semDivergencia = aud.concluidas - aud.com_divergencia;
  const linhas = [
    {
      icone: 'auditoria', tom: 'azul', rotulo: 'Auditorias sem divergência',
      valor: aud.concluidas ? pct((semDivergencia / aud.concluidas) * 100) : '—',
      titulo: `${inteiro(semDivergencia)} de ${inteiro(aud.concluidas)} auditorias finalizadas`,
    },
    { icone: 'produto', tom: 'ambar', rotulo: 'Não conformidades', valor: inteiro(nc.total) },
    { icone: 'alerta', tom: nc.criticas > 0 ? 'vermelho' : 'verde', rotulo: 'Críticas', valor: inteiro(nc.criticas) },
    {
      icone: 'historico', tom: 'azul', rotulo: 'Reincidência',
      valor: nc.reincidencia?.ocorrencias
        ? `${inteiro(nc.reincidencia.ocorrencias)}${temValor(nc.reincidencia.percentual) ? ` (${pct(nc.reincidencia.percentual)})` : ''}`
        : 'nenhuma',
    },
  ];

  return cartao({
    titulo: 'Qualidade da Auditoria',
    classe: 'ce-cartao--qualidade',
    ajuda: {
      corpo: [
        'Conformidade (unidades): unidades certas sobre as envolvidas nas auditorias finalizadas no período.',
        `Reincidência: o mesmo produto divergente em ${d.parametros.reincidencia_min_ocorrencias}+ auditorias da mesma loja em ${d.parametros.reincidencia_janela_meses} meses; o percentual é sobre as não conformidades do período.`,
      ],
    },
    cta: ctaDetalhes,
    corpo: el('div', { class: 'ce-rosca-bloco' }, [
      rosca({
        fatias: [
          { rotulo: 'Conformes', valor: Number(conf.atual), cor: 'var(--conforme)', textoValor: pct(conf.atual) },
          { rotulo: 'Divergentes', valor: 100 - Number(conf.atual), cor: 'var(--neutro-300)', textoValor: pct(100 - conf.atual) },
        ],
        centro: pct(conf.atual),
        subtitulo: 'conformidade SKU',
        descricao: `Conformidade (unidades) de ${pct(conf.atual)}: ${inteiro(conf.skus_divergentes)} de ${inteiro(conf.total_skus)} SKUs divergentes.`,
      }),
      el('ul', { class: 'ce-lista', role: 'list' }, linhas.map((l) => el('li', { class: 'ce-lista__linha' }, [
        el('span', { class: `ce-lista__icone ce-lista__icone--${l.tom}` }, icone(l.icone, { tamanho: 14 })),
        el('span', { class: 'ce-lista__rotulo' }, l.rotulo),
        el('span', { class: 'ce-lista__valor', title: l.titulo ?? null }, l.valor),
      ]))),
    ]),
  });
}

// --- Impacto Financeiro -------------------------------------------------------

/**
 * Total + variação, a quebra faltas × sobras (sempre em valor ABSOLUTO, com o
 * significado no rótulo — nunca um "−R$" sem explicação) e barras empilhadas
 * por período. As barras são HTML/CSS (flex + altura em %), não SVG: escalam
 * com o cartão sem ResizeObserver e cada coluna carrega o próprio texto
 * acessível.
 */
export function renderFinanceiro(d, { ctaDetalhes = null } = {}) {
  const f = d.impacto_financeiro;
  const cta = ctaDetalhes;
  const ajuda = {
    corpo: [
      'Faltas: custo do que o sistema tinha e a contagem não encontrou.',
      'Sobras: custo do que foi encontrado além do saldo do sistema.',
      'O total soma os dois em valor absoluto — uma sobra não compensa uma falta.',
    ],
  };

  if (!temValor(f.total)) {
    return cartao({
      titulo: 'Impacto Financeiro', ajuda, cta,
      corpo: semBase('Nenhuma auditoria finalizada no período — não há impacto para medir.'),
    });
  }

  const pontos = d.evolucao.pontos.filter((p) => temValor(p.faltas_custo) || temValor(p.sobras_custo));
  const somaPonto = (p) => (Number(p.faltas_custo) || 0) + (Number(p.sobras_custo) || 0);
  const maximo = Math.max(...pontos.map(somaPonto), 0);
  const gran = d.evolucao.granularidade;

  // `group` e não `img`: cada coluna carrega o próprio texto para leitor de
  // tela (data, impacto, faltas, sobras) — `img` esconderia todos.
  let barras;
  if (maximo <= 0) barras = semBase('Nenhuma divergência com custo no período.');
  else {
    barras = el('div', { class: 'ce-barras', role: 'group', 'aria-label': 'Impacto financeiro por período' }, [
      el('div', { class: 'ce-barras__eixo', 'aria-hidden': 'true' }, [
        el('span', {}, moedaCompacta(maximo)), el('span', {}, 'R$ 0'),
      ]),
      barrasPorPeriodo(pontos, { somaPonto, maximo, gran }),
    ]);
  }

  return cartao({
    titulo: 'Impacto Financeiro',
    classe: 'ce-cartao--financeiro',
    ajuda,
    cta,
    corpo: el('div', { class: 'ce-fin' }, [
      el('div', { class: 'ce-fin__total' }, [
        el('span', { class: 'ce-fin__rotulo' }, 'Impacto total no período'),
        el('div', { class: 'ce-fin__linha' }, [
          el('strong', { class: 'ce-fin__valor' }, moeda(f.total)),
          variacao({ atual: f.total, anterior: f.anterior, sentido: 'menor_melhor' }),
        ]),
      ]),
      el('div', { class: 'ce-fin__partes' }, [
        parte({ rotulo: 'Faltas (perdas)', valor: f.faltas, classe: 'falta', iconeNome: 'descendo' }),
        parte({ rotulo: 'Sobras (ganhos)', valor: f.sobras, classe: 'sobra', iconeNome: 'subindo' }),
      ]),
      barras,
    ]),
  });
}

/**
 * Grade de N colunas: barras na linha 1, rótulos na linha 2. Com mais de 6
 * períodos, só 1 a cada `passo` ganha rótulo (sempre o último), e esse rótulo
 * ocupa as `passo` colunas que terminam na sua — a largura das vizinhas sem
 * rótulo, sem vazar do cartão. O `title` de cada coluna mantém todas as datas.
 */
function barrasPorPeriodo(pontos, { somaPonto, maximo, gran }) {
  const n = pontos.length;
  const passo = Math.ceil(n / 6);
  const area = el('div', { class: 'ce-barras__area', style: { gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` } });

  pontos.forEach((p, i) => {
    const total = somaPonto(p);
    const titulo = `${rotuloInstanteLongo(p.instante, gran)} — Impacto ${moeda(total)} · Faltas ${moeda(p.faltas_custo)} · Sobras ${moeda(p.sobras_custo)}`;
    area.append(el('div', { class: 'ce-barras__coluna', title: titulo, style: { gridColumn: String(i + 1) } }, [
      // Período sem custo não ganha barra (nem o traço de 2px na base).
      total > 0
        ? el('span', {
          class: `ce-barras__barra${i === n - 1 ? ' ce-barras__barra--atual' : ''}`,
          style: { height: `${(total / maximo) * 100}%` },
        })
        : null,
      el('span', { class: 'sr-only' }, titulo),
    ]));
    // `i + 1 >= passo`: o rótulo precisa das `passo` colunas inteiras; o do
    // começo, sem vizinhas suficientes à esquerda, ficaria espremido.
    if ((n - 1 - i) % passo === 0 && i + 1 >= passo) {
      area.append(el('span', {
        class: `ce-barras__rotulo${passo > 1 ? ' ce-barras__rotulo--fim' : ''}`,
        'aria-hidden': 'true',
        style: { gridColumn: `${Math.max(1, i + 2 - passo)} / ${i + 2}`, gridRow: '2' },
      }, rotuloInstante(p.instante, gran)));
    }
  });
  return area;
}

function parte({ rotulo, valor, classe, iconeNome }) {
  return el('div', { class: `ce-fin__parte ce-fin__parte--${classe}` }, [
    el('span', { class: 'ce-fin__parte-icone' }, icone(iconeNome, { tamanho: 14 })),
    el('span', { class: 'ce-fin__parte-texto' }, [
      el('span', { class: 'ce-fin__parte-rotulo' }, rotulo),
      el('strong', { class: 'ce-fin__parte-valor' }, moeda(valor)),
    ]),
  ]);
}
