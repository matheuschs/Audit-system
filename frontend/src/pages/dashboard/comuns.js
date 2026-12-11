import { el } from '../../utils/dom.js';
import { percentual } from '../../utils/format.js';
import { icone } from '../../components/ui/icones.js';

/**
 * Peças compartilhadas das abas de Indicadores (`renderVisaoGeral`,
 * `renderFinanceiro`, `renderCausas`, `renderRede`).
 */

const FORMATO_DIA = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });
const FORMATO_MES = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: '2-digit' });

/**
 * `instante == null` antes de `new Date()`: `new Date(null)` NÃO dá `Invalid
 * Date` — vira 1970-01-01 em silêncio, e o guard de `NaN` não pega. Já
 * produziu "dez. de 69" no eixo X quando um ponto chegou sem instante.
 */
export function rotuloInstante(instante, granularidade) {
  if (instante == null) return '';
  const d = new Date(instante);
  if (Number.isNaN(d.getTime())) return '';
  return granularidade === 'month' ? FORMATO_MES.format(d) : FORMATO_DIA.format(d);
}

/**
 * O viewBox do gráfico acompanha a largura útil da tela: um SVG de 1000
 * unidades espremido em 340px deixa a fonte ilegível. A tela rerenderiza ao
 * redimensionar (ver `DashboardPage#aoMontar`).
 */
export function dimensoesGrafico() {
  const w = window.innerWidth;
  if (w >= 1700) return { largura: 1000, altura: 300 };
  if (w >= 1200) return { largura: 760, altura: 280 };
  if (w >= 700) return { largura: 660, altura: 260 };
  return { largura: 340, altura: 240 };
}

/** Monta um componente de gráfico num contêiner próprio. */
export function montar(componente) {
  const container = el('div', { class: 'ind-grafico' });
  componente.mount(container);
  return container;
}

/** Cartão com título, descrição opcional e uma ação (seletor) no canto. */
export function cartao(titulo, corpo, { acao, descricao, classe } = {}) {
  return el('section', { class: ['cartao', 'ind-cartao', classe].filter(Boolean).join(' ') }, [
    el('div', { class: 'ind-cartao__topo' }, [
      el('div', {}, [
        el('h2', { class: 'cartao__titulo' }, titulo),
        descricao ? el('p', { class: 'ind-cartao__descricao' }, descricao) : null,
      ]),
      acao ?? null,
    ]),
    corpo,
  ]);
}

/**
 * Controle segmentado: recorta a MESMA visão, por isso `aria-pressed` e não
 * aba (aba troca o painel inteiro — `components/ui/Abas.js`).
 */
export function segmentado({ itens, ativo, rotulo, aoTrocar }) {
  return el('div', { class: 'ind-seg', role: 'group', 'aria-label': rotulo }, itens.map((item) => el('button', {
    class: 'ind-seg__item',
    type: 'button',
    'aria-pressed': String(item.chave === ativo),
    onclick: () => { if (item.chave !== ativo) aoTrocar(item.chave); },
  }, item.rotulo)));
}

/** A frase que resume o que concluir olhando a aba. */
export function leitura(texto) {
  return el('p', { class: 'ind-leitura' }, [
    icone('indicadores', { tamanho: 16, classe: 'ind-leitura__icone' }),
    el('span', {}, texto),
  ]);
}

/** "6,4 p.p." — sempre positivo; o verbo da frase carrega o sentido. */
export const pp = (v) => `${percentual(Math.abs(v), { casas: 1 })} p.p.`;
