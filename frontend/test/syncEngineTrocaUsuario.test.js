// Arquivo próprio: o recuo do refresh é estado de módulo e contaminaria os outros testes.
import test from 'node:test';
import assert from 'node:assert/strict';

// Ambiente mínimo de navegador: sem IndexedDB, a fila cai para memória.
globalThis.window = { addEventListener() {}, removeEventListener() {} };
const armazenamento = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
globalThis.localStorage = armazenamento();
globalThis.sessionStorage = armazenamento();
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true, userAgent: 'teste', platform: 'teste' }, configurable: true,
});

const { default: appStore } = await import('../src/core/store.js');
const { SyncEngine } = await import('../src/services/offline/syncEngine.js');
const { default: scanQueue } = await import('../src/services/offline/scanQueue.js');

const usar = (id) => () => {
  appStore.set({ usuario: id === null ? null : { id } });
  if (id !== null) localStorage.setItem('sl.ultimo_usuario', String(id));
  return id;
};
const base = { auditoriaId: 7, areaId: 5, codigoLido: '7890000000011' };
const json = (status, corpo) => new Response(JSON.stringify(corpo), {
  status, headers: { 'content-type': 'application/json' },
});

test('troca de usuário durante o refresh aborta o envio: nada sobe com o token do outro', async () => {
  await scanQueue.enfileirar({ ...base, contagemId: 80, usuarioId: '10' });
  localStorage.setItem('sl.refresh_token', 'r2');
  const { sessao } = await import('../src/services/sessao.js');
  let enviouScans = 0;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/auth/refresh')) {
      appStore.set({ usuario: { id: '20' } });   // outra pessoa entrou enquanto o refresh voava
      return json(200, { access_token: 'a2', refresh_token: 'r3' });
    }
    enviouScans += 1;
    return json(200, { aceitos: [] });
  };
  // O motor ainda vê o usuário 10 (a troca acontece DURANTE o refresh, depois
  // das conferências dele): quem pega é a conferência do `http`.
  const motor = new SyncEngine({ auditoriaId: 7, contagemId: 80, usuarioAtual: () => '10' });
  appStore.set({ usuario: { id: '10' } });
  localStorage.setItem('sl.ultimo_usuario', '10');
  await motor.sincronizar();
  localStorage.removeItem('sl.refresh_token');
  assert.equal(enviouScans, 0, 'a requisição de leituras não pode sair');
  assert.equal(await scanQueue.total(7, 80, { usuarioId: '10' }), 1);
  assert.equal((await scanQueue.recusadas(7, 80)).length, 0);
});
