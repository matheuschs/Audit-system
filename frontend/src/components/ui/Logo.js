/**
 * Assinaturas visuais do StockLens (desenho original deste projeto).
 *
 * - símbolo   → moldura de leitura (visor) com lente e marca de conferido
 * - horizontal → símbolo + nome "StockLens" em texto
 *
 * Ficam em módulo próprio porque o SVG precisa ir para o DOM via `innerHTML`
 * (`el()` não cria nós SVG com namespace). A cor vem do `color` do elemento
 * pai (`currentColor`): claro sobre fundo escuro, escuro sobre fundo claro.
 * Os mesmos desenhos estão em `frontend/assets/brand/`.
 */

const TRACOS = '<path d="M8 20v-8a4 4 0 0 1 4-4h8M44 8h8a4 4 0 0 1 4 4v8M56 44v8a4 4 0 0 1-4 4h-8M20 56h-8a4 4 0 0 1-4-4v-8"/><circle cx="32" cy="32" r="12"/><path d="M27 32.5l3.5 3.5 7-8"/>';

/** Símbolo (visor + lente + conferido). */
export const simboloSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">${TRACOS}</svg>`;

/** Assinatura horizontal (símbolo + nome em texto). */
export const logoHorizontalSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 248 64" role="img" aria-label="StockLens" focusable="false"><g fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">${TRACOS}</g><text x="76" y="43" font-family="Inter, 'Segoe UI', system-ui, sans-serif" font-size="30" font-weight="700" letter-spacing="-0.5" fill="currentColor">StockLens</text></svg>`;

/** Insere o símbolo como `innerHTML` de um wrapper — cor herdada via `color` do pai. */
export function montarSimbolo(elemento) {
  elemento.innerHTML = simboloSvg;
  return elemento;
}

/** Idem, para a assinatura horizontal. */
export function montarHorizontal(elemento) {
  elemento.innerHTML = logoHorizontalSvg;
  return elemento;
}

export default { simboloSvg, logoHorizontalSvg, montarSimbolo, montarHorizontal };
