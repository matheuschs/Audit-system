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

/**
 * Faz de `id` o usuário da sessão (o `http` confere `sessao.usuario` ao enviar)
 * e o último ativo do aparelho. Devolve o leitor que o motor recebe.
 */
const usar = (id) => () => {
  appStore.set({ usuario: id === null ? null : { id } });
  if (id !== null) localStorage.setItem('sl.ultimo_usuario', String(id));
  return id;
};

const base = { auditoriaId: 7, areaId: 5, codigoLido: '7890000000011' };
const json = (status, corpo) => new Response(JSON.stringify(corpo), {
  status, headers: { 'content-type': 'application/json' },
});

/** fetch falso: registra cada lote e responde conforme `responder(corpo, n)`. */
function falsoFetch(responder) {
  const chamadas = [];
  globalThis.fetch = async (url, opcoes) => {
    // As recusadas sobem em outra rota (RN-70, `syncEngineRecusadas.test.js`): aqui só se contam lotes de leituras.
    if (String(url).includes('/leituras-recusadas')) return json(201, { aceitos: [], duplicados: [] });
    const corpo = JSON.parse(opcoes.body);
    chamadas.push({ url, auth: opcoes.headers.get('Authorization'), corpo });
    return responder(corpo, chamadas.length);
  };
  return chamadas;
}
const aceitaTudo = (corpo) => json(200, { aceitos: corpo.scans.map((s) => s.client_uuid) });

test('o ajudante logado não envia as leituras do auditor; elas ficam na fila e sobem quando o auditor volta', async () => {
  const doAuditor = [];
  for (let i = 0; i < 3; i += 1) doAuditor.push(await scanQueue.enfileirar({ ...base, contagemId: 71, usuarioId: '10' }));
  let usuario = '20'; // ajudante
  const chamadas = falsoFetch(aceitaTudo);
  const motor = new SyncEngine({ auditoriaId: 7, contagemId: 71, areaId: 5, usuarioAtual: () => usar(usuario)() });

  await motor.sincronizar();
  assert.equal(chamadas.length, 0, 'nada pode sair no nome do ajudante');
  assert.equal(await scanQueue.total(7, 71), 3, 'as três continuam guardadas');
  assert.equal(await motor.pendentes(), 0, 'o selo do ajudante não mostra a fila alheia');

  usuario = '10'; // o auditor volta
  await motor.sincronizar();
  assert.equal(chamadas.length, 1);
  assert.deepEqual(
    chamadas[0].corpo.scans.map((s) => s.client_uuid).sort(),
    doAuditor.map((l) => l.client_uuid).sort(),
  );
  assert.equal('usuario_id' in chamadas[0].corpo, false, 'o dono nunca vai no corpo: o servidor usa o token');
  assert.equal(chamadas[0].corpo.scans.every((s) => !('usuario_id' in s)), true);
  assert.equal(await scanQueue.total(7, 71), 0);
});

test('sem sessão nada é enviado', async () => {
  await scanQueue.enfileirar({ ...base, contagemId: 72, usuarioId: '10' });
  const chamadas = falsoFetch(aceitaTudo);
  await new SyncEngine({ auditoriaId: 7, contagemId: 72, usuarioAtual: usar(null) }).sincronizar();
  assert.equal(chamadas.length, 0);
  assert.equal(await scanQueue.total(7, 72), 1);
});

test('leitura antiga, sem dono, é adotada só pelo último usuário ativo do aparelho', async () => {
  const antiga = await scanQueue.enfileirar({ ...base, contagemId: 73 });
  const chamadas = falsoFetch(aceitaTudo);
  await new SyncEngine({ auditoriaId: 7, contagemId: 73, usuarioAtual: usar('30') }).sincronizar();
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].corpo.scans[0].client_uuid, antiga.client_uuid);
});

test('leitura recusada em definitivo (409) é guardada como recusada e não trava as outras', async () => {
  // Duas áreas: o lote de uma área só sai com leituras dela, então são dois lotes.
  const ruim = await scanQueue.enfileirar({ ...base, contagemId: 74, areaId: 99, usuarioId: '10' });
  const boa = await scanQueue.enfileirar({ ...base, contagemId: 74, areaId: 5, usuarioId: '10' });
  const chamadas = falsoFetch((corpo) => (corpo.area_id === '99'
    ? json(409, { error: { codigo: 'CONFLITO', mensagem: 'Conflito.' } })
    : aceitaTudo(corpo)));
  const motor = new SyncEngine({ auditoriaId: 7, contagemId: 74, usuarioAtual: usar('10') });

  await motor.sincronizar();

  assert.equal(chamadas.length, 2, 'o lote seguinte foi enviado mesmo depois da recusa');
  assert.deepEqual(chamadas[1].corpo.scans.map((s) => s.client_uuid), [boa.client_uuid]);
  const guardadas = await scanQueue.recusadas(7, 74);
  assert.deepEqual(guardadas.map((l) => l.client_uuid), [ruim.client_uuid]);
  assert.equal(await scanQueue.total(7, 74), 0, 'a recusada não bloqueia o encerramento');
});

test('leitura rejeitada na resposta do lote (contagem encerrada) também vira recusada; pausada continua na fila', async () => {
  const a = await scanQueue.enfileirar({ ...base, contagemId: 75, usuarioId: '10' });
  const p = await scanQueue.enfileirar({ ...base, contagemId: 75, usuarioId: '10' });
  falsoFetch(() => json(200, { aceitos: [], rejeitados: [
    { client_uuid: a.client_uuid, codigo: 'CONTAGEM_FECHADA', mensagem: 'A contagem já foi encerrada.' },
    { client_uuid: p.client_uuid, codigo: 'CONTAGEM_PAUSADA', mensagem: 'Pausada.' },
  ] }));
  await new SyncEngine({ auditoriaId: 7, contagemId: 75, usuarioAtual: usar('10') }).sincronizar();
  assert.deepEqual((await scanQueue.recusadas(7, 75)).map((l) => l.client_uuid), [a.client_uuid]);
  assert.deepEqual((await scanQueue.pendentes(7, 75)).map((l) => l.client_uuid), [p.client_uuid]);
});

test('leitura antiga NÃO sobe no nome de outro usuário: fica parada até o dono entrar', async () => {
  const antiga = await scanQueue.enfileirar({ ...base, contagemId: 76 });
  localStorage.setItem('sl.ultimo_usuario', '10');
  const chamadas = falsoFetch(aceitaTudo);
  // Sessão do usuário 40, mas o último ativo registrado é o 10: `usar` não registra.
  const motor = new SyncEngine({
    auditoriaId: 7, contagemId: 76,
    usuarioAtual: () => { appStore.set({ usuario: { id: '40' } }); return '40'; },
  });
  await motor.sincronizar();
  assert.equal(chamadas.length, 0);
  assert.equal(await scanQueue.totalDeOutros(7, 76, '40'), 1, 'continua guardada e é de outro');
  await new SyncEngine({ auditoriaId: 7, contagemId: 76, usuarioAtual: usar('10') }).sincronizar();
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].corpo.scans[0].client_uuid, antiga.client_uuid);
});

test('422 de UMA leitura não recusa o lote: bisseção isola a ruim e as boas sobem', async () => {
  const leituras = [];
  for (let i = 0; i < 4; i += 1) leituras.push(await scanQueue.enfileirar({ ...base, contagemId: 77, usuarioId: '10' }));
  const ruim = leituras[2].client_uuid;
  const chamadas = falsoFetch((corpo) => (corpo.scans.some((s) => s.client_uuid === ruim)
    ? json(422, { error: { codigo: 'VALIDACAO', mensagem: 'Quantidade inválida.' } })
    : aceitaTudo(corpo)));
  await new SyncEngine({ auditoriaId: 7, contagemId: 77, usuarioAtual: usar('10') }).sincronizar();
  assert.deepEqual((await scanQueue.recusadas(7, 77)).map((l) => l.client_uuid), [ruim]);
  assert.equal(await scanQueue.total(7, 77), 0);
  const aceitas = new Set(chamadas.filter((c) => !c.corpo.scans.some((s) => s.client_uuid === ruim))
    .flatMap((c) => c.corpo.scans.map((s) => s.client_uuid)));
  assert.deepEqual([...aceitas].sort(), leituras.filter((l) => l.client_uuid !== ruim).map((l) => l.client_uuid).sort());
});

test('404/403 é recuperável: a leitura continua PENDENTE (com recuo), não vira recusada', async () => {
  const l = await scanQueue.enfileirar({ ...base, contagemId: 78, usuarioId: '10' });
  const chamadas = falsoFetch(() => json(403, { error: { codigo: 'SEM_PERMISSAO', mensagem: 'Sem permissão.' } }));
  const motor = new SyncEngine({ auditoriaId: 7, contagemId: 78, usuarioAtual: usar('10') });
  await motor.sincronizar();
  assert.equal(chamadas.length, 1);
  assert.equal((await scanQueue.recusadas(7, 78)).length, 0);
  assert.equal(await scanQueue.total(7, 78), 1, 'segue bloqueando o encerramento: nada foi perdido');
  await motor.sincronizar();
  assert.equal(chamadas.length, 1, 'em recuo: não martela o servidor');
  assert.equal((await scanQueue.pendentes(7, 78))[0].client_uuid, l.client_uuid);
});
