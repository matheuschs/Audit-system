import { absoluto, dentroDaFaixa } from '../../utils/decimal.js';
import { ehConforme } from './classificador.js';

/**
 * Criticidade da divergência (RN-22) — função pura.
 *
 * A faixa vem da cópia **congelada** na auditoria, não da tabela viva. É a
 * diferença entre um relatório e um palpite: alterar a faixa "Alta" no ano que
 * vem não pode reclassificar o que foi apurado em agosto (RN-06).
 *
 * Item conforme não recebe criticidade. Não é omissão: criticidade mede o
 * tamanho de um problema, e conforme não é problema.
 */

/**
 * @param {object} entrada
 * @param {string} entrada.classificacao
 * @param {string} entrada.valorDivergenciaCusto  com sinal
 * @param {string} entrada.valorDivergenciaVenda  com sinal
 * @param {Array} entrada.faixas    cópia congelada de `criticidade_faixas`
 * @param {'CUSTO'|'VENDA'} [entrada.base]
 * @returns {{
 *   codigo: string|null, nome: string|null, cor_hex: string|null, ordem: number|null,
 *   exige_justificativa: boolean, exige_evidencia: boolean, exige_terceira_contagem: boolean
 * }}
 */
export function classificarCriticidade({
  classificacao,
  valorDivergenciaCusto = '0',
  valorDivergenciaVenda = '0',
  faixas = [],
  base = 'CUSTO',
}) {
  if (ehConforme(classificacao)) return nenhuma();

  const valor = absoluto(base === 'VENDA' ? valorDivergenciaVenda : valorDivergenciaCusto);

  const faixa = (faixas ?? [])
    // A ordem declarada é a que vale: as faixas são semiabertas e contíguas,
    // e percorrer fora de ordem casaria com a faixa errada numa fronteira.
    .slice()
    .sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0))
    .find((f) => dentroDaFaixa(valor, f.valor_min, f.valor_max));

  if (!faixa) return nenhuma();

  return {
    codigo: faixa.codigo,
    nome: faixa.nome ?? null,
    cor_hex: faixa.cor_hex ?? null,
    ordem: faixa.ordem ?? null,
    exige_justificativa: Boolean(faixa.exige_justificativa),
    exige_evidencia: Boolean(faixa.exige_evidencia),
    exige_terceira_contagem: Boolean(faixa.exige_terceira_contagem),
  };
}

/**
 * Divergência acima da última faixa configurada.
 *
 * Acontece quando as faixas não cobrem o infinito — configuração possível, e
 * silenciosa: o item mais grave da auditoria ficaria sem criticidade nenhuma.
 * Quem chama usa isto para avisar o administrador, em vez de deixar passar.
 */
export function faixasCobremTudo(faixas = []) {
  return faixas.some((f) => f.valor_max === null || f.valor_max === undefined);
}

function nenhuma() {
  return {
    codigo: null,
    nome: null,
    cor_hex: null,
    ordem: null,
    exige_justificativa: false,
    exige_evidencia: false,
    exige_terceira_contagem: false,
  };
}

export default { classificarCriticidade, faixasCobremTudo };
