/**
 * Estado efêmero do fluxo de contagem visual por IA (VC01-VC06).
 *
 * Módulo singleton, não storage: um `Blob` de foto não sobrevive a
 * `JSON.stringify` (sessionStorage/localStorage), e persistir a imagem em
 * IndexedDB só para atravessar 2-3 telas de uma mesma navegação de SPA seria
 * complexidade sem necessidade — a instância deste módulo já vive enquanto a
 * aba estiver aberta (é a mesma garantia que `appStore`/`sessao` usam).
 *
 * Perdido ao recarregar a página (F5) de propósito: uma foto capturada não é
 * um dado que precise sobreviver a isso — o auditor volta ao VC01 e
 * fotografa de novo, mesma experiência de "a câmera fechou, tento outra vez".
 */

let atual = null;

/**
 * Grava a foto recém-capturada (VC02→VC03) e o contexto que a acompanha.
 *
 * Não guarda número de tentativa: o servidor calcula isso a partir do
 * histórico real de análises da SKU (nunca confia em contador de cliente,
 * que um F5 no meio do fluxo perderia).
 */
export function definirCaptura({ blob, mimeType, produto, area, contagem, auditoriaId, captureUuid }) {
  atual = { blob, mimeType, produto, area, contagem, auditoriaId, captureUuid };
}

export function capturaAtual() {
  return atual;
}

export function limparCaptura() {
  atual = null;
}

export default { definirCaptura, capturaAtual, limparCaptura };
