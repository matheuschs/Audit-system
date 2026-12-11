import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ehLegada, ehRecusaDefinitiva, estaRecusada, separarPorUsuario, classificarErroDeEnvio, mensagemFilaPendente,
} from '../src/services/offline/politicaDeEnvio.js';

const L = (uuid, usuario_id) => ({ client_uuid: uuid, ...(usuario_id === undefined ? {} : { usuario_id }) });

test('a sessão atual só envia o que ela mesma bipou; o resto fica de fora', () => {
  const fila = [L('a1', '10'), L('a2', '10'), L('h1', '20')];
  const { minhas, deOutros } = separarPorUsuario(fila, '20');
  assert.deepEqual(minhas.map((l) => l.client_uuid), ['h1']);
  assert.deepEqual(deOutros.map((l) => l.client_uuid), ['a1', 'a2']);
});

test('compara o usuário como texto (número do estado, texto no IndexedDB)', () => {
  assert.equal(separarPorUsuario([L('a', '10')], 10).minhas.length, 1);
});

test('sem sessão nada é enviável', () => {
  for (const vazio of [null, undefined, '']) {
    const { minhas, deOutros } = separarPorUsuario([L('a', '10'), L('b')], vazio);
    assert.equal(minhas.length, 0);
    assert.equal(deOutros.length, 2);
  }
});

test('leitura antiga, sem dono, só é de quem é o último usuário ativo do aparelho', () => {
  assert.equal(ehLegada(L('x')), true);
  assert.equal(ehLegada(L('x', null)), true);
  assert.equal(ehLegada(L('x', '10')), false);
  assert.deepEqual(separarPorUsuario([L('x')], '30', { ultimoUsuario: '30' }).minhas.map((l) => l.client_uuid), ['x']);
  const outro = separarPorUsuario([L('x')], '30', { ultimoUsuario: '10' });
  assert.equal(outro.minhas.length, 0);
  assert.equal(outro.deOutros.length, 1);
});

test('recusa definitiva: 4xx de negócio; 401/408/429 e 5xx não', () => {
  for (const s of [400, 403, 404, 409, 422]) assert.equal(ehRecusaDefinitiva(s), true, `status ${s}`);
  for (const s of [0, 401, 408, 429, 500, 503, undefined]) assert.equal(ehRecusaDefinitiva(s), false, `status ${s}`);
});

test('estaRecusada olha o estado da leitura', () => {
  assert.equal(estaRecusada({ estado: 'RECUSADA' }), true);
  assert.equal(estaRecusada({}), false);
});

test('erro do refresh nunca é recusa definitiva, mesmo com status 4xx', () => {
  assert.equal(ehRecusaDefinitiva({ status: 400, origem: 'refresh' }), false);
  assert.equal(ehRecusaDefinitiva({ status: 404, origem: 'refresh' }), false);
  assert.equal(ehRecusaDefinitiva({ status: 409 }), true);
});

test('classificação do erro de envio: validação isola, 403/404 é recuperável, 409 é definitivo', () => {
  assert.equal(classificarErroDeEnvio({ status: 422 }), 'validacao');
  assert.equal(classificarErroDeEnvio({ status: 400 }), 'validacao');
  assert.equal(classificarErroDeEnvio({ status: 403 }), 'recuperavel');
  assert.equal(classificarErroDeEnvio({ status: 404 }), 'recuperavel');
  assert.equal(classificarErroDeEnvio({ status: 409 }), 'definitiva');
  for (const e of [{ status: 0 }, { status: 503 }, { status: 401 }, { status: 429 }, { status: 400, origem: 'refresh' }]) {
    assert.equal(classificarErroDeEnvio(e), 'transitoria', JSON.stringify(e));
  }
});

test('Finalizar bloqueado por leitura de outro usuário diz isso, sem expor dados', () => {
  const m = mensagemFilaPendente({ minhas: 0, deOutros: 3 });
  assert.match(m, /outro usuário/);
  assert.match(mensagemFilaPendente({ minhas: 2, deOutros: 0 }), /Ainda há 2 leitura/);
  assert.doesNotMatch(mensagemFilaPendente({ minhas: 2, deOutros: 0 }), /outro usuário/);
});

test('uma recusa recuperável (403/404, ex.: setor apagado) vira pendência do gestor em poucos minutos, não em horas', async () => {
  const { recuoRecuperavelMs, esgotouRecuperavel } = await import('../src/services/offline/politicaDeEnvio.js');
  let agora = 0;
  let tentativas = 0;
  const primeira = 0;
  while (!esgotouRecuperavel({ tentativas_recuperaveis: tentativas, primeira_falha_recuperavel_em: primeira }, agora)) {
    tentativas += 1;
    agora += recuoRecuperavelMs(tentativas);
    assert.ok(tentativas < 50, 'nunca esgotou');
  }
  assert.ok(agora <= 6 * 60 * 1000, `levou ${agora / 1000}s para recusar (limite: 6 min)`);
  assert.ok(tentativas >= 5, 'dá pelo menos 5 chances antes de recusar');
  // Nenhuma espera individual passa de 1 minuto: o auditor não fica sem tentar.
  for (let n = 1; n <= 20; n += 1) assert.ok(recuoRecuperavelMs(n) <= 60 * 1000);
});
