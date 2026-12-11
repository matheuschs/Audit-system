/**
 * Só código de barras (ou SKU digitada) entra na contagem — QR code é
 * ignorado em silêncio, sem aviso e sem bipe (decisão do usuário em
 * 03/11/2026).
 *
 * A câmera já não procura QR (`LeitorCamera.js`), mas o leitor físico lê QR
 * como teclado e despeja o conteúdo no campo: uma URL, um JSON, um texto com
 * espaços, `:` e `/`. Nenhum código de produto da base tem isso — só letras,
 * dígitos, `.`, `-` e `_`, até 25 caracteres. A mesma regra existe no
 * servidor (`resolvedorCodigo.ehCodigoDeBarras`), que é a rede de segurança.
 */
const FORMATO_CODIGO = /^[0-9A-Za-z][0-9A-Za-z._-]{0,39}$/;

export function ehCodigoDeBarras(codigo) {
  const bruto = String(codigo ?? '').trim();
  return !/\s/.test(bruto) && FORMATO_CODIGO.test(bruto);
}

export default { ehCodigoDeBarras };
