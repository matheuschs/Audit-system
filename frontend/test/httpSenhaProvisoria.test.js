import test from 'node:test';
import assert from 'node:assert/strict';

const armazenamento = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.localStorage = armazenamento();
globalThis.sessionStorage = armazenamento();

const { http } = await import('../src/services/http.js');
const { sessao } = await import('../src/services/sessao.js');

const json = (status, corpo) => new Response(JSON.stringify(corpo), {
  status, headers: { 'content-type': 'application/json' },
});

test('403 SENHA_PROVISORIA_PENDENTE avisa a sessão (que leva à troca de senha) e não encerra o login', async () => {
  localStorage.setItem('sl.refresh_token', 'r1');
  let avisos = 0;
  let encerrada = 0;
  sessao.addEventListener('sessao:senha-provisoria', () => { avisos += 1; });
  sessao.addEventListener('sessao:encerrada', () => { encerrada += 1; });
  globalThis.fetch = async () => json(403, { error: { codigo: 'SENHA_PROVISORIA_PENDENTE', mensagem: 'Defina uma nova senha.' } });

  await assert.rejects(() => http.get('/auditorias', { autenticar: false }), (e) => e.status === 403);
  assert.equal(avisos, 1);
  assert.equal(encerrada, 0);
  assert.equal(localStorage.getItem('sl.refresh_token'), 'r1');
});

test('outros 403 não disparam o aviso de senha provisória', async () => {
  let avisos = 0;
  sessao.addEventListener('sessao:senha-provisoria', () => { avisos += 1; });
  globalThis.fetch = async () => json(403, { error: { codigo: 'NAO_AUTORIZADO' } });
  await assert.rejects(() => http.get('/usuarios', { autenticar: false }), (e) => e.status === 403);
  assert.equal(avisos, 0);
});
