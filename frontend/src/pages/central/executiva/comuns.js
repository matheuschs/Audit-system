import { el } from '../../../utils/dom.js';
import { icone as iconeSistema } from '../../../components/ui/icones.js';
import { svgEl } from '../../../components/charts/svgUtil.js';
import { botaoAjuda } from '../../../components/ui/Ajuda.js';
import { percentual, inteiro } from '../../../utils/format.js';

export { faixa, rotuloInstante, rotuloInstanteLongo } from '../comuns.js';

/**
 * Peças comuns da Central executiva (`CentralPage.js`, redesign aprovado em
 * 29/10/2026 a partir do mockup).
 *
 * Os dois ícones locais (`moeda`, `relogio`) não existem em
 * `components/ui/icones.js` e só esta tela os usa; seguem o mesmo traço
 * Feather 24×24 com `currentColor`. Promover ao vocabulário do sistema quando
 * uma segunda tela precisar.
 */
const LOCAIS = {
  moeda: [['line', { x1: 12, y1: 1, x2: 12, y2: 23 }],
    ['path', { d: 'M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6' }]],
  relogio: [['circle', { cx: 12, cy: 12, r: 10 }], ['polyline', { points: '12 6 12 12 16 14' }]],
};

export function icone(nome, opcoes = {}) {
  const partes = LOCAIS[nome];
  if (!partes) return iconeSistema(nome, opcoes);
  const { tamanho = 20, classe = null } = opcoes;
  const svg = svgEl('svg', {
    viewBox: '0 0 24 24', width: tamanho, height: tamanho, fill: 'none', stroke: 'currentColor',
    'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    class: ['icone', classe].filter(Boolean).join(' '), 'aria-hidden': 'true', focusable: 'false',
  });
  for (const [tag, atributos] of partes) svg.append(svgEl(tag, atributos));
  return svg;
}

/** Percentual de painel: uma casa, sempre ("91,3%"). */
export const pct = (v) => percentual(v, { casas: 1 });

export const temValor = (v) => v !== null && v !== undefined && Number.isFinite(Number(v));

/**
 * Variação com cor por SIGNIFICADO, não por sinal.
 *
 * A seta segue o sinal do número (subiu/desceu); a cor segue `sentido`:
 * queda de atraso, de não conformidade ou de impacto é verde. Texto sempre
 * presente — a cor nunca carrega o significado sozinha.
 *
 * `atual`/`anterior` ausentes → "sem período anterior", nunca "0%".
 */
export function variacao({ atual, anterior, modo = 'percentual', sentido = 'maior_melhor' }) {
  if (!temValor(atual) || !temValor(anterior)) {
    return el('span', { class: 'ce-var ce-var--sem-base' }, 'sem período anterior');
  }
  const a = Number(atual);
  const b = Number(anterior);
  let delta;
  let texto;
  if (modo === 'pp') {
    delta = a - b;
    texto = `${Math.abs(delta).toFixed(1).replace('.', ',')} p.p.`;
  } else {
    if (b === 0 && a === 0) {
      return el('span', { class: 'ce-var ce-var--estavel' }, [iconeSistema('estavel', { tamanho: 14 }), 'estável']);
    }
    if (b === 0) {
      // Percentual sobre zero não existe: mostra a diferença absoluta. Saiu de
      // 0 para cima — bom só quando "maior é melhor".
      const bom = sentido === 'maior_melhor';
      return el('span', { class: `ce-var ${bom ? 'ce-var--melhora' : 'ce-var--piora'}` }, [
        iconeSistema('subindo', { tamanho: 14 }),
        el('span', {}, `+${inteiro(a)} vs. 0`),
      ]);
    }
    delta = ((a - b) / b) * 100;
    // Base minúscula (ex.: auditoria de teste fechada em 0,4 s no período
    // anterior) gera "+770.000.000%": informação nenhuma e um card estourado.
    texto = Math.abs(delta) > 999
      ? `${delta < 0 ? '−' : '+'}999%+`
      : `${delta < 0 ? '−' : ''}${Math.abs(delta).toFixed(1).replace('.', ',')}%`;
  }
  if (Math.abs(delta) < 0.05) {
    return el('span', { class: 'ce-var ce-var--estavel' }, [iconeSistema('estavel', { tamanho: 14 }), 'estável']);
  }
  const subiu = delta > 0;
  const bom = (sentido === 'maior_melhor') === subiu;
  return el('span', {
    class: `ce-var ${bom ? 'ce-var--melhora' : 'ce-var--piora'}`,
  }, [
    iconeSistema(subiu ? 'subindo' : 'descendo', { tamanho: 14 }),
    el('span', {}, texto),
    el('span', { class: 'sr-only' }, bom ? ' (melhora)' : ' (piora)'),
  ]);
}

/** Barra de progresso fina (0–100), com valor textual ao lado opcional. */
export function barra(valor, { tom = 'azul', rotulo } = {}) {
  const largura = temValor(valor) ? Math.max(0, Math.min(100, Number(valor))) : 0;
  return el('div', { class: 'ce-barra' }, [
    el('div', {
      class: 'ce-barra__trilho', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100',
      'aria-valuenow': String(Math.round(largura)), 'aria-label': rotulo ?? 'Progresso',
    }, el('span', { class: `ce-barra__preenchido ce-barra__preenchido--${tom}`, style: { width: `${largura}%` } })),
  ]);
}

/**
 * Cartão de bloco: título azul + "?" opcional + CTA à direita.
 * `cta` é `null` quando o perfil não alcança a tela de destino — o link some
 * em vez de levar a um 403.
 */
export function cartao({ titulo, ajuda, cta, corpo, classe }) {
  return el('section', { class: ['ce-cartao', classe].filter(Boolean).join(' '), 'aria-label': titulo }, [
    el('header', { class: 'ce-cartao__topo' }, [
      el('h2', { class: 'ce-cartao__titulo' }, [
        titulo,
        ajuda ? botaoAjuda({ titulo, corpo: ajuda.corpo, formula: ajuda.formula }) : null,
      ]),
      cta ? el('a', { class: 'ce-cta', href: cta.href, 'data-rota': '' }, [cta.rotulo, iconeSistema('avancar', { tamanho: 14 })]) : null,
    ]),
    el('div', { class: 'ce-cartao__corpo' }, corpo),
  ]);
}

/**
 * Cartão com erro local — usado quando UM bloco falha ao montar (dado
 * inesperado num campo): o resto do painel continua de pé.
 */
export function cartaoComErro(titulo, aoTentar) {
  return el('section', { class: 'ce-cartao', 'aria-label': titulo }, [
    el('header', { class: 'ce-cartao__topo' }, el('h2', { class: 'ce-cartao__titulo' }, titulo)),
    el('div', { class: 'ce-cartao__corpo' }, erroLocal(aoTentar)),
  ]);
}

/** Erro local de um card — o resto do painel continua de pé. */
export function erroLocal(aoTentar) {
  return el('div', { class: 'ce-erro', role: 'alert' }, [
    iconeSistema('alerta', { tamanho: 18 }),
    el('p', {}, 'Não foi possível carregar este bloco.'),
    el('button', { class: 'btn btn--secundario btn--pequeno', type: 'button', onclick: aoTentar }, 'Tentar novamente'),
  ]);
}

/** Aviso de "sem base" dentro de um bloco — explica em vez de mostrar 0. */
export function semBase(mensagem) {
  return el('p', { class: 'ce-sem-base' }, [iconeSistema('notificacao', { tamanho: 16 }), el('span', {}, mensagem)]);
}

/**
 * Rosca simples com texto central em duas/três linhas.
 *
 * O `DonutChart` do sistema escreve o TOTAL das fatias no centro — aqui o
 * centro é ora um total (28 planejadas), ora um percentual (91,3% de
 * conformidade), então a rosca fica local. Dimensionada pelo CSS
 * (`.ce-rosca` usa `cqh`/`cqw` do corpo do cartão), viewBox fixo de 100.
 */
export function rosca({ fatias, centro, subtitulo, descricao }) {
  const total = fatias.reduce((s, f) => s + (Number(f.valor) || 0), 0);
  const r = 40;
  const c = 2 * Math.PI * r;
  const svg = svgEl('svg', {
    viewBox: '0 0 100 100', class: 'ce-rosca__svg', role: 'img', 'aria-label': descricao,
  });
  svg.append(svgEl('circle', { cx: 50, cy: 50, r, fill: 'none', stroke: 'var(--neutro-100)', 'stroke-width': 11 }));
  let acumulado = 0;
  for (const f of fatias) {
    const v = Number(f.valor) || 0;
    if (!v || !total) continue;
    const comp = (v / total) * c;
    svg.append(svgEl('circle', {
      cx: 50, cy: 50, r, fill: 'none', stroke: f.cor, 'stroke-width': 11,
      'stroke-dasharray': `${comp} ${c - comp}`, 'stroke-dashoffset': -acumulado,
      transform: 'rotate(-90 50 50)',
    }, svgEl('title', {}, `${f.rotulo}: ${f.textoValor ?? v}`)));
    acumulado += comp;
  }
  return el('div', { class: 'ce-rosca' }, [
    svg,
    el('div', { class: 'ce-rosca__centro', 'aria-hidden': 'true' }, [
      el('strong', { class: 'ce-rosca__valor' }, centro),
      subtitulo ? el('span', { class: 'ce-rosca__sub' }, subtitulo) : null,
    ]),
  ]);
}
