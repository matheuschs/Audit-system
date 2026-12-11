import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { addEventListener() {}, removeEventListener() {} };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });

const { default: painelPadrao, criarPainelCache } = await import('../src/services/offline/painelCache.js');
const { VALIDADE_PAINEL_MS } = await import('../src/services/offline/politicaDePainel.js');

/** Armazém em memória com a mesma interface do IndexedDB (sem dependência nova). */
function armazemFalso() {
  const mapa = new Map();
  return {
    mapa,
    ler: async (chave) => mapa.get(chave) ?? null,
    gravar: async (chave, valor) => { mapa.set(chave, valor); },
    apagar: async (chaves) => { chaves.forEach((c) => mapa.delete(c)); },
    chaves: async (prefixo) => [...mapa.keys()].filter((c) => c.startsWith(prefixo)),
  };
}

function montar({ usuario = '10', agora = () => 1_000_000, esperaMaximaMs = 8000 } = {}) {
  const armazem = armazemFalso();
  const estado = { usuario, agora: agora() };
  const cache = criarPainelCache({
    armazem, usuarioAtual: () => estado.usuario, agora: () => estado.agora, esperaMaximaMs,
  });
  return { armazem, cache, estado };
}
const semRede = () => Object.assign(new Error('Sem conexão'), { status: 0 });
const falhar = (erro) => async () => { throw erro; };
const aguardarGravacao = () => new Promise((r) => setImmediate(r));

test('online devolve o painel do servidor e guarda uma cópia', async () => {
  const { cache, armazem } = montar();
  const painel = { contagem: { id: 1 } };
  assert.equal(await cache.obterPainel('7', '5', async () => painel), painel);
  await aguardarGravacao();
  assert.equal(armazem.mapa.size, 1);
});

test('guardar, perder a rede (status 0) e reabrir: lê o guardado', async () => {
  const { cache } = montar();
  const painel = { contagem: { id: 1 }, progresso: { skus_contados: 3 } };
  await cache.obterPainel('7', '5', async () => painel);
  await aguardarGravacao();
  assert.deepEqual(await cache.obterPainel('7', '5', falhar(semRede())), painel);
});

test('502/503/504 também usam o guardado', async () => {
  const { cache } = montar();
  await cache.obterPainel('7', '5', async () => ({ ok: 1 }));
  await aguardarGravacao();
  for (const status of [502, 503, 504]) {
    assert.deepEqual(await cache.obterPainel('7', '5', falhar(Object.assign(new Error('x'), { status }))), { ok: 1 });
  }
});

test('sem painel guardado, o erro de rede original aparece', async () => {
  const { cache } = montar();
  const erro = semRede();
  await assert.rejects(cache.obterPainel('7', '5', falhar(erro)), erro);
});

test('outro usuário no mesmo aparelho não lê o painel guardado', async () => {
  const { cache, estado } = montar({ usuario: '10' });
  await cache.obterPainel('7', '5', async () => ({ ok: 1 }));
  await aguardarGravacao();
  estado.usuario = '20';
  const erro = semRede();
  await assert.rejects(cache.obterPainel('7', '5', falhar(erro)), erro);
});

test('limpar apaga o painel de todos', async () => {
  const { cache, armazem } = montar();
  await cache.obterPainel('7', '5', async () => ({ ok: 1 }));
  await cache.obterSetores('7', async () => ({ setores: [] }));
  await aguardarGravacao();
  assert.equal(armazem.mapa.size, 2);
  await cache.limpar();
  assert.equal(armazem.mapa.size, 0);
  const erro = semRede();
  await assert.rejects(cache.obterPainel('7', '5', falhar(erro)), erro);
});

test('401, 403 e 404 não usam o cache mesmo havendo painel guardado', async () => {
  const { cache } = montar();
  await cache.obterPainel('7', '5', async () => ({ ok: 1 }));
  await aguardarGravacao();
  for (const status of [401, 403, 404, 409, 422]) {
    const erro = Object.assign(new Error('recusado'), { status });
    await assert.rejects(cache.obterPainel('7', '5', falhar(erro)), erro, `status ${status}`);
  }
});

test('painel vencido não serve e é apagado ao ler e ao guardar', async () => {
  const { cache, armazem, estado } = montar();
  await cache.obterPainel('7', '5', async () => ({ ok: 1 }));
  await cache.obterPainel('7', '6', async () => ({ ok: 2 }));
  await aguardarGravacao();
  estado.agora += VALIDADE_PAINEL_MS + 1;

  const erro = semRede();
  await assert.rejects(cache.obterPainel('7', '5', falhar(erro)), erro);
  assert.equal(armazem.mapa.size, 0, 'a leitura varreu os vencidos');

  await cache.obterPainel('9', '1', async () => ({ ok: 3 }));
  await aguardarGravacao();
  estado.agora += VALIDADE_PAINEL_MS + 1;
  await cache.obterPainel('9', '2', async () => ({ ok: 4 }));
  await aguardarGravacao();
  assert.equal(armazem.mapa.size, 1, 'guardar varreu o vencido e manteve só o novo');
});

test('registro de outro usuário é apagado quando este usuário guarda', async () => {
  const { cache, armazem, estado } = montar({ usuario: '10' });
  await cache.obterPainel('7', '5', async () => ({ ok: 1 }));
  await aguardarGravacao();
  estado.usuario = '20';
  await cache.obterPainel('7', '5', async () => ({ ok: 2 }));
  await aguardarGravacao();
  assert.deepEqual([...armazem.mapa.keys()], ['painel.20.7.5']);
});

test('rede pendurada (lie-fi): passado o prazo, usa o guardado como status 0', async () => {
  const { cache } = montar({ esperaMaximaMs: 30 });
  await cache.obterPainel('7', '5', async () => ({ ok: 1 }));
  await aguardarGravacao();
  const pendurada = () => new Promise(() => {});
  assert.deepEqual(await cache.obterPainel('7', '5', pendurada), { ok: 1 });
});

test('lie-fi sem painel guardado: continua esperando o servidor em vez de falhar', async () => {
  const { cache } = montar({ esperaMaximaMs: 20 });
  const lenta = () => new Promise((r) => setTimeout(() => r({ lento: true }), 80));
  assert.deepEqual(await cache.obterPainel('7', '5', lenta), { lento: true });
});

test('lista de setores usa o mesmo mecanismo, separada do painel', async () => {
  const { cache } = montar();
  await cache.obterSetores('7', async () => ({ setores: [1, 2] }));
  await aguardarGravacao();
  assert.deepEqual(await cache.obterSetores('7', falhar(semRede())), { setores: [1, 2] });
  await assert.rejects(cache.obterPainel('7', '5', falhar(semRede())));
});

test('sem IndexedDB (padrão em Node) o erro de rede segue em frente e limpar não falha', async () => {
  const erro = semRede();
  await assert.rejects(painelPadrao.obterPainel('7', '5', falhar(erro)), erro);
  await painelPadrao.limpar();
});
