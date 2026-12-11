/**
 * SKU embutida no EAN-13 pelo prefixo da loja — espelho de
 * `backend/src/utils/prefixosEan.js`. Mudar um sem o outro faz o aparelho e o
 * servidor discordarem sobre o mesmo bip.
 *
 *     7891033 | 51146 | 4
 *     prefixo | SKU   | dígito verificador
 *
 * O prefixo é a trava: sem ele, os dígitos 8 a 12 de qualquer EAN virariam SKU.
 */

function digitoVerificadorValido(codigo) {
  let acumulado = 0;
  let peso = 3;
  for (let i = codigo.length - 2; i >= 0; i -= 1) {
    acumulado += Number(codigo[i]) * peso;
    peso = peso === 3 ? 1 : 3;
  }
  return (10 - (acumulado % 10)) % 10 === Number(codigo[codigo.length - 1]);
}

/** Prefixo EAN de uso geral, tentado sempre ao digitar uma SKU curta. Espelho de `backend/src/utils/prefixosEan.js`. */
export const PREFIXO_EAN_PADRAO = '7891033';

export function skuDoEan(codigo, prefixos = []) {
  if (!prefixos?.length) return null;
  const limpo = String(codigo ?? '').trim();
  if (!/^\d{13}$/.test(limpo) || !digitoVerificadorValido(limpo)) return null;

  const ordenados = [...prefixos].sort((a, b) => b.length - a.length);
  for (const prefixo of ordenados) {
    if (prefixo.length > 11 || !limpo.startsWith(prefixo)) continue;
    const sku = limpo.slice(prefixo.length, 12).replace(/^0+/, '');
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
 * O EAN-13 que o prefixo dá a uma SKU (prefixo + SKU com zeros + dígito), ou
 * `null` se não cabe. Espelho de `eanDaSku` no servidor, que é quem grava.
 */
export function eanDaSku(sku, prefixo) {
  const referencia = String(sku ?? '').trim().replace(/^0+/, '');
  const base = String(prefixo ?? '').trim();
  if (!/^\d{4,10}$/.test(base) || !/^\d+$/.test(referencia)) return null;

  const espaco = 12 - base.length;
  if (referencia.length > espaco) return null;

  const doze = base + referencia.padStart(espaco, '0');
  return doze + digitoVerificador(doze);
}

/** Lista de prefixos a partir do texto digitado (mesma tolerância do servidor). */
export function prefixosDoTexto(texto) {
  return [...new Set(String(texto ?? '').split(/[\s,;]+/).map((p) => p.trim()).filter(Boolean))];
}

export function prefixosIguais(a, b) {
  return [...a].sort().join(',') === [...b].sort().join(',');
}

/**
 * Os 5 dígitos de referência (SKU) dentro de um EAN-13: os que ficam antes do verificador.
 * Ex.: 7891033|87890|1 → "87890"; 0033000|00001|5 → "00001". Null se não for EAN-13 válido.
 * Espelho de `skuCodeDoEan` do backend, mas aqui mantém os zeros: é para exibição.
 */
export function skuCincoDigitos(codigo) {
  const limpo = String(codigo ?? '').trim();
  if (!/^\d{13}$/.test(limpo) || !digitoVerificadorValido(limpo)) return null;
  return limpo.slice(7, 12);
}

export default { PREFIXO_EAN_PADRAO, skuCincoDigitos, skuDoEan, eanDaSku, digitoVerificador, prefixosDoTexto, prefixosIguais };
