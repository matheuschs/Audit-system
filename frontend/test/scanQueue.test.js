import test from 'node:test';
import assert from 'node:assert/strict';

// Sem `window`/IndexedDB aqui: a fila cai sozinha para memória, que é o
// mesmo contrato (o que muda é só onde fica guardado).
import scanQueue from '../src/services/offline/scanQueue.js';

const base = { auditoriaId: 1, contagemId: 1, areaId: 5, codigoLido: '7890000000011' };

test('cada leitura guarda o usuário que bipou, no momento do enfileiramento', async () => {
  const l = await scanQueue.enfileirar({ ...base, usuarioId: 21325 });
  assert.equal(l.usuario_id, '21325');
});

test('pendentes por usuário não devolve nem conta a leitura de outro, e total geral conta tudo', async () => {
  const auditor = await scanQueue.enfileirar({ ...base, contagemId: 2, usuarioId: '10' });
  const ajudante = await scanQueue.enfileirar({ ...base, contagemId: 2, usuarioId: '20' });
  const doAjudante = await scanQueue.pendentes(1, 2, { usuarioId: '20' });
  assert.deepEqual(doAjudante.map((l) => l.client_uuid), [ajudante.client_uuid]);
  assert.equal(await scanQueue.total(1, 2, { usuarioId: '20' }), 1);
  assert.equal(await scanQueue.total(1, 2), 2);
  // a do auditor continua inteira na fila, esperando ele voltar
  const doAuditor = await scanQueue.pendentes(1, 2, { usuarioId: '10' });
  assert.deepEqual(doAuditor.map((l) => l.client_uuid), [auditor.client_uuid]);
});

test('atribuirLegadas só adota se a sessão for o último usuário ativo; senão deixa paradas', async () => {
  const legada = await scanQueue.enfileirar({ ...base, contagemId: 31 });
  assert.equal(await scanQueue.atribuirLegadas(1, 31, '30', { ultimoUsuario: '10' }), 0);
  assert.equal((await scanQueue.pendentes(1, 31))[0].usuario_id, null);
  assert.equal(await scanQueue.atribuirLegadas(1, 31, '10', { ultimoUsuario: '10' }), 1);
  assert.equal((await scanQueue.pendentes(1, 31))[0].usuario_id, '10');
  assert.equal(legada.client_uuid, (await scanQueue.pendentes(1, 31))[0].client_uuid);
});

test('reabrirRecusadas devolve as recusadas ao envio e limpa o recuo', async () => {
  const l = await scanQueue.enfileirar({ ...base, contagemId: 32, usuarioId: '10' });
  await scanQueue.recusar([l.client_uuid], 'Setor não encontrado');
  assert.equal(await scanQueue.total(1, 32), 0);
  assert.equal((await scanQueue.recusadas(1, 32)).length, 1);
  assert.equal(await scanQueue.reabrirRecusadas(1, 32), 1);
  assert.equal((await scanQueue.recusadas(1, 32)).length, 0);
  assert.equal(await scanQueue.total(1, 32), 1);
});

test('falha recuperável: continua pendente em recuo; só vira recusada após várias tentativas E horas', async () => {
  const l = await scanQueue.enfileirar({ ...base, contagemId: 33, usuarioId: '10' });
  for (let i = 0; i < 10; i += 1) assert.equal(await scanQueue.adiarRecuperavel([l.client_uuid], 'x'), 0);
  assert.equal(await scanQueue.total(1, 33), 1, 'muitas tentativas em minutos ainda não recusam');
  assert.equal((await scanQueue.pendentes(1, 33, { prontas: true })).length, 0, 'em recuo não é reenviada já');
  const agora = Date.now;
  Date.now = () => agora() + 4 * 60 * 60 * 1000;
  try {
    assert.equal(await scanQueue.adiarRecuperavel([l.client_uuid], 'x'), 1);
  } finally { Date.now = agora; }
  assert.equal((await scanQueue.recusadas(1, 33)).length, 1);
});

test('atribuirLegadas dá dono às leituras antigas, só às sem dono', async () => {
  const legada = await scanQueue.enfileirar({ ...base, contagemId: 3 });
  assert.equal(legada.usuario_id, null);
  const alheia = await scanQueue.enfileirar({ ...base, contagemId: 3, usuarioId: '10' });
  await scanQueue.atribuirLegadas(1, 3, '30', { ultimoUsuario: '30' });
  const todas = await scanQueue.pendentes(1, 3);
  assert.equal(todas.find((l) => l.client_uuid === legada.client_uuid).usuario_id, '30');
  assert.equal(todas.find((l) => l.client_uuid === alheia.client_uuid).usuario_id, '10');
});

test('leitura recusada em definitivo sai do envio e do bloqueio, mas continua guardada', async () => {
  const ruim = await scanQueue.enfileirar({ ...base, contagemId: 4, usuarioId: '10' });
  const boa = await scanQueue.enfileirar({ ...base, contagemId: 4, usuarioId: '10' });
  await scanQueue.recusar([ruim.client_uuid], 'Setor não encontrado');
  const aEnviar = await scanQueue.pendentes(1, 4, { usuarioId: '10' });
  assert.deepEqual(aEnviar.map((l) => l.client_uuid), [boa.client_uuid]);
  assert.equal(await scanQueue.total(1, 4), 1);
  const recusadas = await scanQueue.recusadas(1, 4);
  assert.equal(recusadas.length, 1);
  assert.equal(recusadas[0].client_uuid, ruim.client_uuid);
  assert.equal(recusadas[0].ultimo_erro, 'Setor não encontrado');
  // reabrir devolve à fila
  await scanQueue.reabrirRecusadas(1, 4);
  assert.equal(await scanQueue.total(1, 4), 2);
});
