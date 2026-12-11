/**
 * Service Worker — cache do app shell para uso no coletor (Zebra/Honeywell)
 * e no celular do auditor sem depender de sinal o tempo todo.
 *
 * O leitor físico do coletor (USB/Bluetooth, ou o leitor integrado do
 * Zebra/Honeywell configurado em modo teclado via DataWedge) já funciona com
 * esta PWA desde a Fase 3 — não precisa de app nativo nenhum para bipar. O
 * que faltava era instalar como app na tela do coletor e continuar
 * funcionando se a rede cair no meio do turno: os dois papéis deste arquivo.
 *
 * Três responsabilidades:
 *
 *  1. Deixar a PWA "instalável" (junto com manifest.webmanifest + ícones).
 *  2. Servir o SHELL da aplicação (HTML/CSS/JS) do cache quando a rede
 *     falhar. Os DADOS (scans, catálogo) já são responsabilidade da Fase 3
 *     (IndexedDB + `syncEngine`/`scanQueue`) — este arquivo nunca intercepta
 *     `/api/`, para não duplicar nem conflitar com aquela lógica.
 *  3. Mostrar a notificação quando chega um push (VAPID, Fase 8+) e abrir a
 *     tela certa quando o auditor toca nela — `services/push.js` cuida só da
 *     inscrição, o recebimento em si só existe aqui, é o contrato do
 *     Push API (o evento `push` só chega no Service Worker).
 *
 * Estratégia por requisição: network-first com cache-as-you-go. Enquanto
 * online, sempre busca a versão mais nova (o projeto está em evolução — o
 * mesmo motivo do `Cache-Control: no-cache` em `/src/` no nginx.conf) e
 * atualiza o cache silenciosamente; só cai para o cache quando a rede falha
 * de verdade. Isso também é o que permite ficar offline em qualquer rota já
 * visitada nesta sessão, não só nas pré-cacheadas abaixo.
 */

const VERSAO = 'v4'; // v4: guarda os recursos que a página carregou (ver `guardar-shell`); v3: shell buscado sem cache HTTP (ver buscarComFallback)
const CACHE = `stocklens-shell-${VERSAO}`;

// Só o essencial para o boot funcionar offline na primeira visita; o resto
// (páginas de cada rota, importadas via `import()` dinâmico) entra no cache
// sozinho conforme o auditor navega, ainda online.
const SHELL_MINIMO = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/src/main.js',
  '/src/styles/tokens.css',
  '/src/styles/reset.css',
  '/src/styles/base.css',
  '/src/styles/layout.css',
  '/src/styles/components.css',
  '/src/styles/dados.css',
  '/src/styles/pages/login.css',
  '/src/styles/pages/contagem.css',
  '/src/styles/pages/contagem-foto.css',
  '/src/styles/pages/divergencias.css',
  '/src/styles/pages/indicadores.css',
];

self.addEventListener('install', (evento) => {
  self.skipWaiting();
  evento.waitUntil(
    caches.open(CACHE).then((cache) =>
      // `addAll` é tudo-ou-nada; um único 404 não pode impedir o resto de
      // instalar, então cada arquivo entra com a própria falha isolada.
      Promise.allSettled(SHELL_MINIMO.map((url) => cache.add(url))),
    ),
  );
});

/**
 * Caminho (com query) guardável no shell, ou `null`. A URL é normalizada ANTES de testar o
 * prefixo `/api/`: '/x/../api/v1/...' é outra grafia da mesma rota de dados, e dado de API
 * autenticado nunca entra no cache do shell.
 */
function caminhoDoShell(bruto) {
  if (typeof bruto !== 'string' || !bruto.startsWith('/') || bruto.startsWith('//')) return null;
  let url;
  try {
    url = new URL(bruto, self.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== self.location.origin) return null;
  if (url.pathname.startsWith('/api/')) return null;
  return url.pathname + url.search;
}

/**
 * A página manda a lista do que ela mesma carregou (JS das rotas, CSS, fontes). Na primeira
 * visita os módulos chegam antes de este Service Worker controlar a página e, sem isto, só
 * entrariam no cache numa segunda visita — e recarregar offline cairia na tela de erro.
 */
self.addEventListener('message', (evento) => {
  const dados = evento.data;
  if (dados?.tipo !== 'guardar-shell' || !Array.isArray(dados.caminhos)) return;
  // Só uma página desta própria origem pode mandar o que entra no cache.
  let origemDoCliente = null;
  try {
    origemDoCliente = evento.source?.url ? new URL(evento.source.url).origin : null;
  } catch { /* url ilegível: recusa */ }
  if (origemDoCliente !== self.location.origin) return;

  evento.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.allSettled(
        dados.caminhos
          .map(caminhoDoShell)
          .filter(Boolean)
          .map(async (caminho) => {
            if (await cache.match(caminho)) return;
            await cache.add(new Request(caminho, { cache: 'no-cache' }));
          }),
      ),
    ),
  );
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    (async () => {
      const nomes = await caches.keys();
      await Promise.all(
        nomes.filter((nome) => nome !== CACHE).map((nome) => caches.delete(nome)),
      );
      await self.clients.claim();
    })(),
  );
});

/**
 * Push web (VAPID, Fase 8+) — o payload chega como JSON
 * `{ titulo, corpo, url }` (ver `backend/src/services/push/pushService.js`).
 * `waitUntil` é obrigatório aqui: sem ele, o navegador pode suspender o
 * Service Worker antes de `showNotification` terminar, e a notificação nunca
 * aparece — silenciosamente, sem erro nenhum para investigar depois.
 */
self.addEventListener('push', (evento) => {
  let dados = { titulo: 'StockLens', corpo: 'Você tem uma notificação.', url: '/' };
  try {
    if (evento.data) dados = { ...dados, ...evento.data.json() };
  } catch {
    /* payload não é JSON — fica no texto padrão acima em vez de quebrar */
  }

  evento.waitUntil(
    self.registration.showNotification(dados.titulo, {
      body: dados.corpo,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: dados.url },
    }),
  );
});

/** Clique na notificação: foca uma aba já aberta na URL certa, ou abre uma nova. */
self.addEventListener('notificationclick', (evento) => {
  evento.notification.close();
  const url = evento.notification.data?.url ?? '/';

  evento.waitUntil(
    (async () => {
      const clientes = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existente = clientes.find((c) => new URL(c.url).pathname === url);
      if (existente) return existente.focus();
      return self.clients.openWindow(url);
    })(),
  );
});

self.addEventListener('fetch', (evento) => {
  const { request } = evento;

  if (request.method !== 'GET') return; // POST/PUT/etc: nunca interceptar.

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // nunca cross-origin.
  if (url.pathname.startsWith('/api/')) return; // dados: é a syncEngine que cuida.

  evento.respondWith(buscarComFallback(request));
});

async function buscarComFallback(request) {
  try {
    // `cache: 'no-cache'` revalida com o servidor em vez de aceitar a cópia do
    // cache HTTP do navegador. Sem isso, um proxy de borda que troque o
    // `Cache-Control: no-cache` do nginx por `max-age` longo deixava o
    // navegador preso a JS velho por horas depois de um deploy — mesmo com
    // esta estratégia network-first, porque o fetch() consultava o cache HTTP
    // antes da rede. O ETag ainda vale: resposta 304 continua barata.
    const resposta = await fetch(request, { cache: 'no-cache' });
    // Só respostas boas entram no cache — uma 4xx/5xx cacheada travaria o
    // shell num erro até a próxima atualização de verdade.
    if (resposta.ok) {
      const cache = await caches.open(CACHE);
      cache.put(request, resposta.clone());
    }
    return resposta;
  } catch {
    const doCache = await caches.match(request);
    if (doCache) return doCache;

    // Navegação para uma rota da SPA sem cache próprio (ex.: primeira vez
    // offline numa rota nova) cai para o shell — o router do lado do
    // cliente resolve a partir daí, igual ao `try_files ... /index.html`
    // que o nginx já faz quando a rede está de pé.
    if (request.mode === 'navigate') {
      const shell = await caches.match('/index.html');
      if (shell) return shell;
    }

    throw new Error(`offline e sem cache para ${request.url}`);
  }
}
