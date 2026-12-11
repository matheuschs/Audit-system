import { el } from '../../utils/dom.js';
import { svgEl } from './svgUtil.js';

/**
 * Gráfico de evolução de uma loja, auditoria a auditoria (acuracidade em %).
 *
 * Diferente do `LineChart` genérico, o SVG é desenhado no tamanho REAL do cartão (e redesenhado
 * quando ele muda): o texto dos eixos fica em 12 px em vez de esticar junto com a largura.
 *
 * Mostra, de uma vez: faixas de leitura (crítico / atenção / dentro da meta), linha de meta,
 * área e linha da série, tendência tracejada, rótulo direto só no primeiro e no último ponto,
 * um balão por ponto e, com UMA auditoria só, o ponto em destaque no centro do eixo.
 */

export const META = 95;
export const FAIXA_ATENCAO = 85;

const FUSO = 'America/Sao_Paulo';

export const pct = (v, casas = 1) => `${Number(v).toFixed(casas).replace('.', ',')}%`;
export const sinal = (v) => (v > 0 ? '+' : v < 0 ? '−' : '');
export const pp = (v) => `${sinal(v)}${Math.abs(v).toFixed(1).replace('.', ',')} p.p.`;
export const reais = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const paraData = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00`) : new Date(v));
export const dataCurta = (v) => paraData(v)
  .toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', timeZone: FUSO }).replace('.', '');
export const dataLonga = (v) => paraData(v).toLocaleDateString('pt-BR', { timeZone: FUSO });

/** "AUD-2026-000008" → "nº 8": o que identifica a auditoria no eixo, sem o resto do código. */
export function rotuloCurto(numero) {
  const m = String(numero ?? '').match(/(\d+)\s*$/);
  return m ? `nº ${Number(m[1])}` : String(numero ?? '');
}

export const faixa = (v) => (v >= META ? 'ok' : v >= FAIXA_ATENCAO ? 'atencao' : 'critico');
export const ROTULO_FAIXA = { ok: 'Dentro da meta', atencao: 'Atenção', critico: 'Crítico' };

/** Mínimos quadrados: a reta da tendência e a inclinação (p.p. por auditoria). */
export function regressao(valores) {
  const n = valores.length;
  if (n < 2) return null;
  const mx = (n - 1) / 2;
  const my = valores.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  valores.forEach((y, x) => { num += (x - mx) * (y - my); den += (x - mx) ** 2; });
  const inclinacao = num / den;
  return { inclinacao, reta: valores.map((_, x) => my + inclinacao * (x - mx)) };
}

/**
 * @param {object} opcoes
 * @param {{ rotulo: string, data?: string, valor: number, titulo?: string,
 *          detalhes?: [string, string][], fin?: number|null, sku?: number|null, div?: number|null }[]} opcoes.pontos
 *        em ordem cronológica; `valor` é o que o gráfico desenha. Sem `data` o eixo mostra só o
 *        rótulo (um ano, por exemplo). `titulo` e `detalhes` montam o balão; sem eles, o balão
 *        mostra a auditoria com financeira, SKU e divergência.
 * @param {string} opcoes.nomeMetrica texto do rótulo acessível ("Acuracidade financeira")
 * @returns {{ elemento: HTMLElement, destruir: () => void }}
 */
export function evolucaoChart({ pontos, nomeMetrica }) {
  const area = el('div', { class: 'evl__plot' });
  const observador = new ResizeObserver(() => desenhar(area, pontos, nomeMetrica));
  queueMicrotask(() => { observador.observe(area); desenhar(area, pontos, nomeMetrica); });
  return { elemento: area, destruir: () => observador.disconnect() };
}

function desenhar(area, p, nomeMetrica) {
  const largura = Math.max(320, Math.floor(area.clientWidth || 900));
  const altura = largura < 560 ? 260 : 320;
  const valores = p.map((x) => x.valor);
  const n = p.length;
  const margem = { topo: 24, direita: 28, baixo: 46, esquerda: 48 };
  const larg = largura - margem.esquerda - margem.direita;
  const alt = altura - margem.topo - margem.baixo;

  // Domínio ao redor dos dados (mínimo de 12 p.p. de altura), sempre incluindo a meta quando está
  // por perto: "quanto falta" fica visível.
  let min = Math.min(...valores);
  let max = Math.max(...valores);
  min = Math.floor(Math.min(min - 4, FAIXA_ATENCAO - 2) / 5) * 5;
  max = Math.ceil(Math.max(max + 3, META + 2) / 5) * 5;
  if (max - min < 12) min = max - 12;
  min = Math.max(0, min);
  max = Math.min(100, max);

  const x = (i) => (n === 1 ? margem.esquerda + larg / 2 : margem.esquerda + (i * larg) / (n - 1));
  const y = (v) => margem.topo + alt - ((v - min) / (max - min)) * alt;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${largura} ${altura}`, width: largura, height: altura, role: 'img',
    'aria-label': `${nomeMetrica}: ${valores.map((v) => pct(v)).join(', ')}`,
  });

  svg.append(svgEl('defs', {}, svgEl('linearGradient', { id: 'evl-area', x1: 0, y1: 0, x2: 0, y2: 1 }, [
    svgEl('stop', { offset: '0%', 'stop-color': 'var(--azul-500)', 'stop-opacity': '0.22' }),
    svgEl('stop', { offset: '100%', 'stop-color': 'var(--azul-500)', 'stop-opacity': '0' }),
  ])));

  // Faixas de leitura, bem suaves.
  for (const [de, ate, cor] of [
    [min, FAIXA_ATENCAO, 'var(--falta)'], [FAIXA_ATENCAO, META, 'var(--sobra)'], [META, max, 'var(--conforme)'],
  ]) {
    const a = Math.max(de, min);
    const b = Math.min(ate, max);
    if (b <= a) continue;
    svg.append(svgEl('rect', {
      x: margem.esquerda, y: y(b), width: larg, height: y(a) - y(b), fill: cor, opacity: 0.055,
    }));
  }

  // Grade e eixo Y.
  const faixaY = max - min;
  const passo = faixaY <= 14 ? 2 : (faixaY <= 40 ? 5 : (faixaY <= 60 ? 10 : 20));
  for (let v = Math.ceil(min / passo) * passo; v <= max; v += passo) {
    svg.append(svgEl('line', {
      x1: margem.esquerda, x2: margem.esquerda + larg, y1: y(v), y2: y(v), stroke: 'var(--linha)', 'stroke-width': 1,
    }));
    svg.append(svgEl('text', {
      x: margem.esquerda - 10, y: y(v), 'text-anchor': 'end', 'dominant-baseline': 'middle',
      'font-size': 12, fill: 'var(--texto-3)',
    }, `${v}%`));
  }

  // Meta.
  if (META >= min && META <= max) {
    svg.append(svgEl('line', {
      x1: margem.esquerda, x2: margem.esquerda + larg, y1: y(META), y2: y(META),
      stroke: 'var(--conforme)', 'stroke-width': 1.5, 'stroke-dasharray': '5 4',
    }));
    svg.append(svgEl('text', {
      x: margem.esquerda + 6, y: y(META) - 6, 'text-anchor': 'start', 'font-size': 12, 'font-weight': 600,
      fill: 'var(--conforme-texto)',
    }, `Meta ${META}%`));
  }

  // Eixo X: "nº 8" e a data; com muitos pontos, só alguns rótulos (o último sempre).
  const salto = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(larg / 84))));
  p.forEach((pt, i) => {
    if (i % salto !== 0 && i !== n - 1) return;
    svg.append(svgEl('text', {
      x: x(i), y: altura - margem.baixo + 20, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 600,
      fill: 'var(--texto)',
    }, pt.rotulo));
    if (pt.data) {
      svg.append(svgEl('text', {
        x: x(i), y: altura - margem.baixo + 36, 'text-anchor': 'middle', 'font-size': 12, fill: 'var(--texto-3)',
      }, dataCurta(pt.data)));
    }
  });

  // Área, tendência e linha.
  const coords = valores.map((v, i) => [x(i), y(v)]);
  if (n > 1) {
    const linha = coords.map(([cx, cy], i) => `${i ? 'L' : 'M'}${cx},${cy}`).join(' ');
    svg.append(svgEl('path', {
      d: `${linha} L${coords.at(-1)[0]},${margem.topo + alt} L${coords[0][0]},${margem.topo + alt} Z`, fill: 'url(#evl-area)',
    }));
    const tend = regressao(valores);
    if (tend) {
      svg.append(svgEl('path', {
        d: tend.reta.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join(' '),
        fill: 'none', stroke: 'var(--texto-3)', 'stroke-width': 2, 'stroke-dasharray': '5 4', 'stroke-linecap': 'round',
      }));
    }
    svg.append(svgEl('path', {
      d: linha, fill: 'none', stroke: 'var(--azul-500)', 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
    }));
  }

  const guia = svgEl('line', {
    y1: margem.topo, y2: margem.topo + alt, stroke: 'var(--linha-2)', 'stroke-width': 1, 'stroke-dasharray': '3 3', visibility: 'hidden',
  });
  svg.append(guia);

  // Pontos com anel da cor da superfície; o último é maior.
  coords.forEach(([cx, cy], i) => {
    svg.append(svgEl('circle', {
      cx, cy, r: i === n - 1 ? 7 : 5, fill: 'var(--azul-500)', stroke: 'var(--surface)', 'stroke-width': 2.5,
    }));
  });

  // Rótulos diretos: só o primeiro e o último.
  const rotular = (i, ancora) => {
    const [cx, cy] = coords[i];
    svg.append(svgEl('text', {
      x: cx, y: cy - 16, 'text-anchor': ancora, 'font-size': i === n - 1 ? 15 : 12, 'font-weight': 700, fill: 'var(--texto)',
    }, pct(valores[i])));
  };
  if (n === 1) rotular(0, 'middle');
  else { rotular(0, 'start'); rotular(n - 1, 'end'); }

  // Balão com os números da auditoria sob o cursor.
  const balao = el('div', { class: 'evl__tip', hidden: true });
  const mostrar = (i) => {
    const pt = p[i];
    const detalhes = pt.detalhes ?? [
      ['Acuracidade financeira', pt.fin === null || pt.fin === undefined ? '—' : pct(pt.fin)],
      ['Acuracidade (unidades)', pt.sku === null || pt.sku === undefined ? '—' : pct(pt.sku)],
      ['Divergência absoluta', pt.div === null || pt.div === undefined ? '—' : reais(pt.div)],
    ];
    balao.replaceChildren(
      el('strong', {}, pt.titulo ?? `Auditoria ${pt.rotulo} · ${dataLonga(pt.data)}`),
      ...detalhes.map(([rotulo, valor]) => el('div', { class: 'evl__tip-linha' }, [rotulo, el('b', {}, valor)])),
    );
    guia.setAttribute('x1', x(i));
    guia.setAttribute('x2', x(i));
    guia.setAttribute('visibility', 'visible');
    balao.hidden = false;
    const direita = x(i) > largura / 2;
    balao.style.left = direita ? '' : `${x(i) + 14}px`;
    balao.style.right = direita ? `${largura - x(i) + 14}px` : '';
    balao.style.top = `${Math.max(4, y(valores[i]) - 20)}px`;
  };
  svg.addEventListener('mousemove', (e) => {
    const caixa = svg.getBoundingClientRect();
    const px = (e.clientX - caixa.left) * (largura / caixa.width);
    let melhor = 0;
    coords.forEach(([cx], i) => { if (Math.abs(cx - px) < Math.abs(coords[melhor][0] - px)) melhor = i; });
    mostrar(melhor);
  });
  svg.addEventListener('mouseleave', () => { balao.hidden = true; guia.setAttribute('visibility', 'hidden'); });

  area.replaceChildren(svg, balao);
}

export default { evolucaoChart, regressao, rotuloCurto };
