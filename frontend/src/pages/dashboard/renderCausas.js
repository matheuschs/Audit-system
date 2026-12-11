import { el } from '../../utils/dom.js';
import { inteiro, percentual } from '../../utils/format.js';
import { leitura } from './comuns.js';
import { renderDivergencias, agruparPorCategoria } from './renderDivergencias.js';

/**
 * Aba "Classificação": onde estão as divergências, por categoria de produto. Até 18/11/2026 a
 * aba se chamava "Causas" e trazia os motivos das justificativas; até 30/11/2026 mostrava o tipo
 * (falta, sobra, não localizado). Agora o corte é a categoria.
 */
export function renderCausas(dados) {
  const { total, linhas } = agruparPorCategoria(dados.distribuicao_categoria);
  const maior = linhas.find((l) => l.tipo === 'categoria');

  const texto = total && maior
    ? `“${maior.categoria}” é a categoria com mais divergências: ${inteiro(maior.total)} `
      + `das ${inteiro(total)} (${percentual((Number(maior.total) / total) * 100, { casas: 1 })}).`
    : (total ? `${inteiro(total)} divergências, nenhuma em produto com categoria cadastrada.` : 'Nenhuma divergência no período.');

  return el('div', { class: 'ind-pilha' }, [
    leitura(texto),
    el('div', { class: 'ind-grade' }, renderDivergencias(dados)),
  ]);
}

export default { renderCausas };
