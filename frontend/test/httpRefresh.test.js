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

/** Servidor falso: `/auth/refresh` responde `refresh()`, o resto `resto()`. */
function servidor({ refresh, resto = () => json(200, { ok: true }) }) {
  const chamadas = { refresh: 0, resto: 0 };
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/auth/refresh')) { chamadas.refresh += 1; return refresh(); }
    chamadas.resto += 1;
    return resto();
  };
  return chamadas;
}

function sessaoComRefresh() {
  localStorage.setItem('sl.refresh_token', 'r1');
  localStorage.setItem('sl.usuario', JSON.stringify({ id: 10 }));
}

test('refresh recusado (401) encerra a sessão e apaga o refresh token', async () => {
  sessaoComRefresh();
  let encerrada = 0;
  sessao.addEventListener('sessao:encerrada', () => { encerrada += 1; });
  servidor({ refresh: () => json(401, { error: { codigo: 'TOKEN_INVALIDO' } }) });

  await assert.rejects(() => http.get('/algo'), (e) => e.status === 401);
  assert.equal(encerrada, 1);
  assert.equal(localStorage.getItem('sl.refresh_token'), null);
});

test('refresh com 503 NÃO derruba a sessão: o token fica e o erro volta para quem pediu', async () => {
  sessaoComRefresh();
  let encerrada = 0;
  sessao.addEventListener('sessao:encerrada', () => { encerrada += 1; });
  const chamadas = servidor({ refresh: () => json(503, { error: { codigo: 'INDISPONIVEL' } }) });

  await assert.rejects(() => http.get('/algo'), (e) => e.status === 503);
  assert.equal(encerrada, 0);
  assert.equal(localStorage.getItem('sl.refresh_token'), 'r1');
  assert.equal(chamadas.refresh, 1);

  // Dentro do recuo, outras requisições não martelam o servidor.
  await assert.rejects(() => http.get('/outra'), (e) => e.status === 503);
  await assert.rejects(() => http.get('/mais-uma'), (e) => e.status === 503);
  assert.equal(chamadas.refresh, 1, 'sem tempestade de refresh durante o recuo');
  assert.equal(chamadas.resto, 0);
});
