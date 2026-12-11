/**
 * UFs válidas do Brasil.
 *
 * Usado pela validação de linha da importação de lojas (`validadorLinhasLoja.js`)
 * e pelo schema de cadastro individual — mesma lista, um só lugar de verdade.
 */

export const UFS_VALIDAS = Object.freeze([
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB',
  'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
]);

export function ufValida(valor) {
  return UFS_VALIDAS.includes(String(valor ?? '').trim().toUpperCase());
}

const UF_POR_NOME = Object.freeze({
  ACRE: 'AC', ALAGOAS: 'AL', AMAPA: 'AP', AMAZONAS: 'AM', BAHIA: 'BA', CEARA: 'CE',
  DISTRITOFEDERAL: 'DF', ESPIRITOSANTO: 'ES', GOIAS: 'GO', MARANHAO: 'MA', MATOGROSSO: 'MT',
  MATOGROSSODOSUL: 'MS', MINASGERAIS: 'MG', PARA: 'PA', PARAIBA: 'PB', PARANA: 'PR',
  PERNAMBUCO: 'PE', PIAUI: 'PI', RIODEJANEIRO: 'RJ', RIOGRANDEDONORTE: 'RN',
  RIOGRANDEDOSUL: 'RS', RONDONIA: 'RO', RORAIMA: 'RR', SANTACATARINA: 'SC', SAOPAULO: 'SP',
  SERGIPE: 'SE', TOCANTINS: 'TO',
});

/** Sigla ("ce") ou nome por extenso ("Ceará", "CEARA") → "CE"; senão null. */
export function siglaUf(valor) {
  const texto = String(valor ?? '').trim();
  if (ufValida(texto)) return texto.toUpperCase();
  const chave = texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, '');
  return UF_POR_NOME[chave] ?? null;
}

export default { UFS_VALIDAS, ufValida, siglaUf };
