import { el } from '../../utils/dom.js';
import { percentual } from '../../utils/format.js';
import { leitura, pp } from './comuns.js';
import { cartaoRecorte, linhasDoRecorte } from './renderRede.js';

/**
 * Aba "Visão geral": a evolução da conformidade e a conformidade por
 * regional, com uma frase que resume o que concluir.
 *
 * A frase vem da tendência que o SERVIDOR já calculou (`comparar()`), nunca
 * inferida aqui do sinal — e sem período anterior ela diz isso, em vez de
 * inventar uma comparação.
 */
function textoDaVisao(dados, { propriaLoja = false } = {}) {
  const t = dados.tendencias.conformidade;
  const partes = [];

  if (t.direcao && t.variacao !== null) {
    partes.push(t.variacao === 0 || t.direcao === 'estavel'
      ? 'A acuracidade SKU ficou estável frente ao período anterior.'
      : `A acuracidade SKU ${t.variacao < 0 ? 'caiu' : 'subiu'} ${pp(t.variacao)} frente ao período anterior (${percentual(t.anterior, { casas: 1 })}).`);
  } else {
    partes.push('Ainda não há período anterior para comparar.');
  }

  const regionais = linhasDoRecorte(dados, 'regional').filter((r) => r.conformidade !== null);
  if (!propriaLoja && regionais.length > 1) {
    partes.push(`Regional mais crítica: ${regionais[0].rotulo} (${percentual(regionais[0].conformidade, { casas: 1 })}).`);
  }
  return partes.join(' ');
}

/**
 * `propriaLoja`: quem vê só a própria loja não tem "regional" para comparar — a evolução
 * ocupa a largura toda e o cartão por regional não aparece.
 */
export function renderVisaoGeral(dados, evolucao, { propriaLoja = false } = {}) {
  if (propriaLoja) {
    return el('div', { class: 'ind-pilha' }, [
      leitura(textoDaVisao(dados, { propriaLoja })),
      evolucao.elemento,
    ]);
  }
  return el('div', { class: 'ind-pilha' }, [
    leitura(textoDaVisao(dados)),
    el('div', { class: 'ind-grade ind-grade--2-1' }, [
      evolucao.elemento,
      cartaoRecorte(dados, { titulo: 'Conformidade por regional', recorte: 'regional' }),
    ]),
  ]);
}

export default { renderVisaoGeral };
