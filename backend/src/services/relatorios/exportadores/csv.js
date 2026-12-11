/**
 * CSV simples, separador `;` (padrão BR, o mesmo da importação de saldo) —
 * mas com escape de verdade: descrição de produto é texto livre digitado por
 * alguém, e pode conter `;`, aspas ou quebra de linha.
 */

/**
 * Injeção de fórmula (CSV injection): a planilha lê célula que começa com
 * `=`, `+`, `-`, `@`, tab ou CR como fórmula. Texto livre (descrição, nome)
 * ganha um apóstrofo na frente; número de verdade (tipo number, ou texto só
 * de dígitos com sinal) passa intacto para não virar texto.
 */
const INICIO_DE_FORMULA = /^[=+\-@\t\r]/;
const PARECE_NUMERO = /^[+-]?\d[\d.,]*$/;

function neutralizarFormula(valor, texto) {
  if (typeof valor === 'number') return texto;
  if (!INICIO_DE_FORMULA.test(texto)) return texto;
  if (PARECE_NUMERO.test(texto)) return texto;
  return `'${texto}`;
}

/**
 * Instante (`Date`) sai em ISO 8601 UTC, igual em todo CSV do sistema. Sem isto o `String(Date)`
 * virava "Mon Dec 07 2026 08:13:38 GMT-0300 (Horário Padrão de Brasília)".
 */
function textoDoValor(valor) {
  if (valor === null || valor === undefined) return '';
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? '' : valor.toISOString();
  return String(valor);
}

function escaparCampo(valor) {
  const bruto = textoDoValor(valor);
  const texto = neutralizarFormula(valor, bruto);
  if (/[;"\n\r]/.test(texto)) return `"${texto.replace(/"/g, '""')}"`;
  return texto;
}

function linha(campos) {
  return campos.map(escaparCampo).join(';');
}

/** @param {string[]} cabecalho  @param {Array<Array<string|number|null>>} linhas */
export function montarCsv(cabecalho, linhas) {
  return [linha(cabecalho), ...linhas.map(linha)].join('\r\n');
}

export default { montarCsv };
