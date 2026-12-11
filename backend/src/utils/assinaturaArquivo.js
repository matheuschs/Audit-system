/**
 * Confere o CONTEÚDO de um arquivo recebido, não só o que o cliente declarou.
 *
 * O `Content-Type` e a extensão vêm do navegador e valem tanto quanto qualquer
 * outro campo do formulário: um HTML renomeado para `.png` chega como
 * `image/png`. A assinatura (magic bytes) nos primeiros bytes é o que de fato
 * distingue uma imagem de um script.
 */

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP = [0x50, 0x4b, 0x03, 0x04]; // .xlsx é um zip

function comecaCom(buffer, assinatura, deslocamento = 0) {
  if (buffer.length < deslocamento + assinatura.length) return false;
  return assinatura.every((byte, i) => buffer[deslocamento + i] === byte);
}

/**
 * Tipo real de uma imagem ou PDF, ou `null` se o conteúdo não for nenhum deles.
 * @param {Buffer} buffer
 * @returns {'image/jpeg'|'image/png'|'image/webp'|'application/pdf'|null}
 */
export function detectarTipoMidia(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
  if (comecaCom(buffer, JPEG)) return 'image/jpeg';
  if (comecaCom(buffer, PNG)) return 'image/png';
  if (comecaCom(buffer, PDF)) return 'application/pdf';
  // WebP: "RIFF" + 4 bytes de tamanho + "WEBP".
  if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/** Um .xlsx de verdade é um zip; qualquer outra coisa com essa extensão é recusada. */
export function pareceXlsx(buffer) {
  return Buffer.isBuffer(buffer) && comecaCom(buffer, ZIP);
}

/**
 * Texto (CSV/TXT) não tem byte nulo. Um binário renomeado para `.csv` tem, quase
 * sempre, e seria lido como lixo pelo parser em vez de ser recusado de cara.
 */
export function pareceTexto(buffer) {
  if (!Buffer.isBuffer(buffer)) return false;
  const amostra = buffer.subarray(0, Math.min(buffer.length, 8192));
  return !amostra.includes(0x00);
}

export default { detectarTipoMidia, pareceXlsx, pareceTexto };
