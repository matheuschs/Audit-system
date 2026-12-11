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

test('refresh 4xx que não é 401/403 chega ao motor como indisponibilidade, nunca como recusa das leituras', async () => {
  await scanQueue.enfileirar({ ...base, contagemId: 79, usuarioId: '10' });
  localStorage.setItem('sl.refresh_token', 'r1');
  const { sessao } = await import('../src/services/sessao.js');
  assert.equal(sessao.accessToken, null);
  globalThis.fetch = async (url) => (String(url).endsWith('/auth/refresh')
    ? json(400, { error: { codigo: 'REQUISICAO_INVALIDA', mensagem: 'x' } })
    : json(200, { aceitos: [] }));
  const eventos = [];
  const motor = new SyncEngine({ auditoriaId: 7, contagemId: 79, usuarioAtual: usar('10') });
  motor.addEventListener('rejeitados', (e) => eventos.push(e.detail));
  await motor.sincronizar();
  localStorage.removeItem('sl.refresh_token');
  assert.equal((await scanQueue.recusadas(7, 79)).length, 0);
  assert.equal(await scanQueue.total(7, 79), 1);
  assert.equal(eventos.every((e) => e.definitivo === false), true);
});

