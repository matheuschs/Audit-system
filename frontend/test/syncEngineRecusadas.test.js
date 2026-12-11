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
const { default: scanQueue } = await import('../src/services/offline/scanQueue.js');

const usar = (id) => () => {
  appStore.set({ usuario: { id } });
  localStorage.setItem('sl.ultimo_usuario', String(id));
  return id;
};
const json = (status, corpo) => new Response(JSON.stringify(corpo), {
  status, headers: { 'content-type': 'application/json' },
});

/** fetch falso por rota: scans devolve a recusa do setor apagado; recusadas segue `responderRecusadas`. */
function servidor({ responderRecusadas }) {
  const chamadas = { scans: [], recusadas: [] };
  globalThis.fetch = async (url, opcoes) => {
    const corpo = JSON.parse(opcoes.body);
    if (String(url).includes('/leituras-recusadas')) {
      chamadas.recusadas.push({ auth: opcoes.headers.get('Authorization'), corpo });
      return responderRecusadas(corpo, chamadas.recusadas.length);
    }
    chamadas.scans.push(corpo);
    return json(207, {
      aceitos: [],
      rejeitados: corpo.scans.map((s) => ({ client_uuid: s.client_uuid, codigo: 'SETOR_APAGADO', mensagem: 'O setor foi apagado.' })),
    });
  };
  return chamadas;
}

async function recusada(contagemId, usuarioId = '10') {
  const l = await scanQueue.enfileirar({
    auditoriaId: 9, contagemId, areaId: 5, areaNome: 'Frios', codigoLido: '7890000000011', usuarioId,
  });
  await scanQueue.recusar([l.client_uuid], 'O setor foi apagado.');
  return l;
}

const motor = (contagemId, id = '10') => new SyncEngine({
  auditoriaId: 9, contagemId, areaId: 5, usuarioAtual: () => usar(id)(),
});

test('leitura recusada sobe como pendência do gestor e só some do envio depois do 201', async () => {
  const l = await recusada(91);
  const chamadas = servidor({
    responderRecusadas: (corpo) => json(201, { aceitos: corpo.leituras.map((x) => x.client_uuid), duplicados: [] }),
  });
  const m = motor(91);
  await m.sincronizar();

  assert.equal(chamadas.recusadas.length, 1);
  assert.equal(chamadas.recusadas[0].corpo.leituras[0].client_uuid, l.client_uuid);
  assert.equal(chamadas.recusadas[0].corpo.leituras[0].area_nome, 'Frios');
  const guardadas = await scanQueue.recusadas(9, 91);
  assert.equal(guardadas.length, 1, 'continua guardada para o auditor ver o estado');
  assert.ok(guardadas[0].enviada_ao_gestor_em, 'marcada como enviada');

  await m.sincronizar();
  assert.equal(chamadas.recusadas.length, 1, 'o que já subiu não sobe de novo');
});

test('erro transitório mantém a leitura sem marcar como enviada', async () => {
  await recusada(92);
  servidor({ responderRecusadas: () => json(503, { error: { codigo: 'INDISPONIVEL', mensagem: 'x' } }) });
  await motor(92).sincronizar();
  const [guardada] = await scanQueue.recusadas(9, 92);
  assert.ok(guardada, 'nunca apagada antes do 201');
  assert.equal(guardada.enviada_ao_gestor_em, undefined);
});

test('409 AUDITORIA_ENCERRADA descarta a fila local e avisa uma única vez', async () => {
  await recusada(93);
  servidor({
    responderRecusadas: () => json(409, { error: { codigo: 'AUDITORIA_ENCERRADA', mensagem: 'A auditoria está finalizada.' } }),
  });
  const m = motor(93);
  const avisos = [];
  m.addEventListener('recusadas-descartadas', (e) => avisos.push(e.detail));
  await m.sincronizar();
  await m.sincronizar();
  assert.equal((await scanQueue.recusadas(9, 93)).length, 0);
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].total, 1);
});

test('recusada de outro usuário do aparelho não sobe no nome de quem está logado', async () => {
  await recusada(94, '10');
  const chamadas = servidor({ responderRecusadas: () => json(201, { aceitos: [], duplicados: [] }) });
  await motor(94, '20').sincronizar();
  assert.equal(chamadas.recusadas.length, 0);
  assert.equal((await scanQueue.recusadas(9, 94)).length, 1);
});

test('a recusa que acaba de acontecer no mesmo ciclo já sobe', async () => {
  const l = await scanQueue.enfileirar({ auditoriaId: 9, contagemId: 95, areaId: 5, areaNome: 'Frios', codigoLido: '7890000000028', usuarioId: '10' });
  const chamadas = servidor({
    responderRecusadas: (corpo) => json(201, { aceitos: corpo.leituras.map((x) => x.client_uuid), duplicados: [] }),
  });
  await motor(95).sincronizar();
  assert.equal(chamadas.scans.length, 1);
  assert.equal(chamadas.recusadas.length, 1);
  assert.equal(chamadas.recusadas[0].corpo.leituras[0].client_uuid, l.client_uuid);
  assert.equal(chamadas.recusadas[0].corpo.leituras[0].motivo_recusa, 'SETOR_APAGADO');
});
