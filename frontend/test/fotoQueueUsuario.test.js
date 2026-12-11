import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { addEventListener() {}, removeEventListener() {} };
const armazenamento = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
globalThis.localStorage = armazenamento();
globalThis.sessionStorage = armazenamento();
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true, userAgent: 'teste', platform: 'teste' }, configurable: true,
});

const { default: appStore } = await import('../src/core/store.js');
const { SyncEngine } = await import('../src/services/offline/syncEngine.js');
const { default: fotoQueue } = await import('../src/services/offline/fotoQueue.js');

const usar = (id) => () => {
  appStore.set({ usuario: { id } });
  localStorage.setItem('sl.ultimo_usuario', String(id));
  return id;
};
const json = (status, corpo) => new Response(JSON.stringify(corpo), {
  status, headers: { 'content-type': 'application/json' },
});
const foto = (uuid, usuarioId) => fotoQueue.guardar({
  clientUuid: uuid, auditoriaId: 9, codigo: '789', blob: new Blob(['x'], { type: 'image/jpeg' }), usuarioId,
});

test('a foto tem dono: o envio só pega as da sessão atual', async () => {
  await foto('f-10', '10');
  await foto('f-20', '20');
  assert.deepEqual((await fotoQueue.pendentes(9, { usuarioId: '20' })).map((f) => f.client_uuid), ['f-20']);
  assert.equal((await fotoQueue.pendentes(9, { usuarioId: '' })).length, 0);
  assert.equal((await fotoQueue.pendentes(9)).length, 2);
});

test('403 na foto NÃO a marca como enviada: fica guardada (com a imagem), fora do envio', async () => {
  await foto('f-403', '30');
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    return String(url).includes('/foto')
      ? json(403, { error: { codigo: 'SEM_PERMISSAO', mensagem: 'Só quem bipou.' } })
      : json(200, { aceitos: [] });
  };
  await new SyncEngine({ auditoriaId: 9, contagemId: 1, usuarioAtual: usar('30') }).sincronizar();
  assert.equal(urls.some((u) => u.includes('/foto')), true);
  const registro = await fotoQueue.obter('f-403');
  assert.equal(registro.enviada, false, 'não é dada como enviada');
  assert.ok(registro.blob, 'a imagem continua guardada');
  assert.equal(registro.recusada, true);
  assert.equal((await fotoQueue.pendentes(9, { usuarioId: '30' })).length, 0, 'não é reenviada em loop');
});
