/**
 * Quais recursos da página entram no cache do Service Worker para o app reabrir sem rede.
 *
 * Em vez de uma lista mantida à mão (que esquece um módulo novo e quebra o offline em
 * silêncio), usa o que a própria página carregou: o navegador já sabe a lista exata de
 * JS/CSS/imagens/fontes da tela aberta. O Service Worker só guarda o que chegar aqui.
 */

const EXTENSOES = /\.(?:js|mjs|css|svg|png|jpg|jpeg|webp|woff2?|ico|webmanifest)$/i;

/** Caminhos (mesma origem, sem /api/) dos recursos GET da página que valem guardar. */
export function caminhosDoShell(urls, origem) {
  const caminhos = new Set();
  for (const bruta of urls ?? []) {
    let url;
    try {
      url = new URL(bruta, origem);
    } catch {
      continue;
    }
    if (url.origin !== origem) continue;
    if (url.pathname.startsWith('/api/')) continue;
    if (!EXTENSOES.test(url.pathname)) continue;
    caminhos.add(url.pathname + url.search);
  }
  return [...caminhos];
}

/** Manda ao Service Worker os recursos ainda não enviados (idempotente). */
export function criarEnviadorDoShell({ origem, listarRecursos, enviar }) {
  const enviados = new Set();
  return async function enviarNovos() {
    const novos = caminhosDoShell(listarRecursos(), origem).filter((c) => !enviados.has(c));
    if (!novos.length) return 0;
    novos.forEach((c) => enviados.add(c));
    await enviar({ tipo: 'guardar-shell', caminhos: novos });
    return novos.length;
  };
}
