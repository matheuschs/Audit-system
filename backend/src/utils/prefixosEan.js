import { digitoVerificadorValido } from './codigoBarras.js';

/**
 * SKU embutida no EAN-13 pelo prefixo da loja.
 *
 *     7891033 | 51146 | 4
 *     prefixo | SKU   | dígito verificador
 *
 * O prefixo é a TRAVA: sem ele os dígitos 8 a 12 de qualquer EAN seriam tratados
 * como SKU, e como a maioria dos números de 5 dígitos é SKU de verdade, a leitura
 * cairia no produto errado sem nenhum aviso.
 *
 * Mudar esta regra sem mudar o espelho do aparelho
 * (`frontend/src/utils/prefixosEan.js`) faz o aparelho e o servidor discordarem
 * sobre o mesmo bip.
 */

const FORMATO_PREFIXO = /^\d{4,10}$/;
export const MAX_PREFIXOS_POR_LOJA = 10;

/**
 * Lê o que a pessoa digitou ("7891033, 7898000") ou uma lista já separada.
 * @returns {{ prefixos: string[], erros: string[] }}
 */
/**
 * Prefixo EAN de uso geral (Empresa Exemplo), tentado SEMPRE ao digitar uma SKU curta, além dos
 * prefixos cadastrados na loja: o cadastro que traz o EAN no lugar da SKU (planilha do ERP com o EAN na coluna do
 * código) não depende de a loja ter prefixo configurado. Espelho no aparelho.
 */
export const PREFIXO_EAN_PADRAO = '7891033';

export function lerPrefixos(entrada) {
  const bruto = Array.isArray(entrada) ? entrada : String(entrada ?? '').split(/[\s,;]+/);
  const prefixos = [];
  const erros = [];

  for (const parte of bruto.map((p) => String(p).trim()).filter(Boolean)) {
    if (!FORMATO_PREFIXO.test(parte)) {
      erros.push(`"${parte}" não é um prefixo válido: use só dígitos, de 4 a 10.`);
    } else if (!prefixos.includes(parte)) {
      prefixos.push(parte);
    }
  }
  if (prefixos.length > MAX_PREFIXOS_POR_LOJA) {
    erros.push(`No máximo ${MAX_PREFIXOS_POR_LOJA} prefixos por loja.`);
  }
  return { prefixos, erros };
}

/**
 * A SKU dentro do EAN-13, ou `null` se o código não casa com nenhum prefixo.
 *
 * Exige 13 dígitos e dígito verificador correto (leitura suja não vira SKU).
 * Prefixo mais longo vence quando dois casam. Zeros à esquerda da referência
 * são descartados (`02038` → `2038`).
 */
export function skuDoEan(codigo, prefixos = []) {
  if (!prefixos?.length) return null;
  const limpo = String(codigo ?? '').trim();
  if (!/^\d{13}$/.test(limpo) || !digitoVerificadorValido(limpo)) return null;

  const ordenados = [...prefixos].sort((a, b) => b.length - a.length);
  for (const prefixo of ordenados) {
    if (prefixo.length > 11 || !limpo.startsWith(prefixo)) continue;
    const referencia = limpo.slice(prefixo.length, 12);
    const sku = referencia.replace(/^0+/, '');
    if (sku) return sku;
  }
  return null;
}

/** Dígito verificador GS1 (mod-10) dos 12 primeiros dígitos de um EAN-13. */
export function digitoVerificador(dozeDigitos) {
  let acumulado = 0;
  let peso = 3;
  for (let i = dozeDigitos.length - 1; i >= 0; i -= 1) {
    acumulado += Number(dozeDigitos[i]) * peso;
    peso = peso === 3 ? 1 : 3;
  }
  return String((10 - (acumulado % 10)) % 10);
}

/**
 * O EAN-13 que o prefixo da loja dá a uma SKU — o caminho inverso de `skuDoEan`:
 *
 *     7891033 + 01302 + dígito  →  7891033013027
 *
 * `null` quando não cabe: SKU com letra, ou mais longa que o espaço que o
 * prefixo deixa (prefixo de 7 dígitos deixa 5 para a SKU).
 */
export function eanDaSku(sku, prefixo) {
  const referencia = String(sku ?? '').trim().replace(/^0+/, '');
  const base = String(prefixo ?? '').trim();
  if (!FORMATO_PREFIXO.test(base) || base.length > 11) return null;
  if (!/^\d+$/.test(referencia)) return null;

  const espaco = 12 - base.length;
  if (referencia.length > espaco) return null;

  const doze = base + referencia.padStart(espaco, '0');
  return doze + digitoVerificador(doze);
}

export default {
  lerPrefixos, skuDoEan, eanDaSku, digitoVerificador, MAX_PREFIXOS_POR_LOJA,
};
