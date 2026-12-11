import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ORIGEM = 'https://sl.exemplo.test';
const fonte = readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8');

/** Roda o service-worker.js num contexto isolado e devolve o que ele registrou e guardou. */
function carregar() {
  const ouvintes = {};
  const guardados = [];
  const cache = {
    match: async () => undefined,
    add: async (pedido) => { guardados.push(new URL(pedido.url).pathname + new URL(pedido.url).search); },
    addAll: async () => {},
    put: async () => {},
  };
  const contexto = {
    self: {
      location: { origin: ORIGEM },
      addEventListener: (tipo, fn) => { ouvintes[tipo] = fn; },
      skipWaiting: () => {},
      clients: { claim: async () => {}, matchAll: async () => [] },
    },
    caches: { open: async () => cache, keys: async () => [], delete: async () => true, match: async () => undefined },
    Request: class { constructor(url) { this.url = new URL(url, ORIGEM).href; } },
    URL, Promise, console,
  };
  vm.createContext(contexto);
  vm.runInContext(fonte, contexto);
  return { ouvintes, guardados };
}

async function enviar(caminhos, source) {
  const { ouvintes, guardados } = carregar();
  let espera = Promise.resolve();
  ouvintes.message({
    data: { tipo: 'guardar-shell', caminhos },
    source,
    waitUntil: (p) => { espera = p; },
  });
  await espera;
  return guardados;
}

const daPagina = { url: `${ORIGEM}/contagem` };

test('guarda recursos do shell enviados pela própria página', async () => {
  const guardados = await enviar(['/src/main.js', '/assets/app.css?v=3'], daPagina);
  assert.deepEqual(guardados, ['/src/main.js', '/assets/app.css?v=3']);
});

test('API nunca entra no cache do shell, nem por grafia alternativa do caminho', async () => {
  const guardados = await enviar([
    '/api/v1/auditorias', '/x/../api/v1/auth/me', '/./api/v1/usuarios', '/a/b/../../api/v1/x?y=1', '/src/ok.js',
  ], daPagina);
  assert.deepEqual(guardados, ['/src/ok.js']);
});

test('outra origem e esquema estranho são recusados', async () => {
  const guardados = await enviar(['//outro.test/x.js', 'https://outro.test/x.js', '/\\outro.test/x.js', 'javascript:1'], daPagina);
  assert.deepEqual(guardados, []);
});

test('mensagem de cliente de outra origem ou sem origem é ignorada', async () => {
  assert.deepEqual(await enviar(['/src/main.js'], { url: 'https://outro.test/' }), []);
  assert.deepEqual(await enviar(['/src/main.js'], undefined), []);
  assert.deepEqual(await enviar(['/src/main.js'], { url: 'nao-e-url' }), []);
});
