import { describe, it, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { pool, withTransaction } from '../../../src/config/database.js';
import cacheService, { PREFIXOS_DERIVADOS_DE_AUDITORIA } from '../../../src/services/cache/cacheService.js';

/**
 * `client.aposCommit` (withTransaction) e `invalidarDerivadosDeAuditoria`: a invalidação do cache só
 * pode rodar DEPOIS de um COMMIT confirmado. Sem banco: o pool é trocado por um client falso.
 */

function clienteFalso({ falharEm } = {}) {
  const chamadas = [];
  const client = {
    query: async (sql) => {
      chamadas.push(sql);
      if (sql === falharEm) throw new Error(`falha em ${sql}`);
      return { rows: [] };
    },
    release: () => chamadas.push('RELEASE'),
  };
  mock.method(pool, 'connect', async () => client);
  return { client, chamadas };
}

afterEach(() => mock.restoreAll());

describe('withTransaction + aposCommit', () => {
  it('COMMIT confirmado executa a ação, uma vez por chave, depois de liberar o client', async () => {
    const { chamadas } = clienteFalso();
    const acao = mock.fn(async () => { chamadas.push('ACAO'); });
    await withTransaction(async (client) => {
      client.aposCommit('k', acao);
      client.aposCommit('k', acao);
    });
    assert.equal(acao.mock.callCount(), 1);
    assert.deepEqual(chamadas, ['BEGIN', 'COMMIT', 'RELEASE', 'ACAO']);
  });

  it('erro no corpo faz ROLLBACK e NÃO executa a ação', async () => {
    const { chamadas } = clienteFalso();
    const acao = mock.fn();
    await assert.rejects(
      withTransaction(async (client) => { client.aposCommit('k', acao); throw new Error('corpo'); }),
      /corpo/,
    );
    assert.equal(acao.mock.callCount(), 0);
    assert.deepEqual(chamadas, ['BEGIN', 'ROLLBACK', 'RELEASE']);
  });

  it('erro no COMMIT não executa a ação e o erro original não é mascarado', async () => {
    clienteFalso({ falharEm: 'COMMIT' });
    const acao = mock.fn();
    await assert.rejects(
      withTransaction(async (client) => { client.aposCommit('k', acao); }),
      /falha em COMMIT/,
    );
    assert.equal(acao.mock.callCount(), 0);
  });

  it('ação que falha não derruba nem muda o resultado da transação', async () => {
    clienteFalso();
    const r = await withTransaction(async (client) => {
      client.aposCommit('k', async () => { throw new Error('cache fora'); });
      return 'ok';
    });
    assert.equal(r, 'ok');
  });
});

describe('cacheService.invalidarDerivadosDeAuditoria', () => {
  async function encher() {
    const chaves = PREFIXOS_DERIVADOS_DE_AUDITORIA.map((p) => `${p}teste-unit:${Math.random()}`);
    const cargas = chaves.map(() => mock.fn(async () => ({ v: 1 })));
    for (let i = 0; i < chaves.length; i += 1) await cacheService.obterOuCarregar(chaves[i], 60, cargas[i]);
    return { chaves, cargas };
  }

  it('sem client invalida na hora os três prefixos', async () => {
    const { chaves, cargas } = await encher();
    await cacheService.invalidarDerivadosDeAuditoria();
    for (let i = 0; i < chaves.length; i += 1) await cacheService.obterOuCarregar(chaves[i], 60, cargas[i]);
    assert.ok(cargas.every((c) => c.mock.callCount() === 2), 'todos recarregaram');
  });

  it('com client de transação só invalida depois do COMMIT', async () => {
    clienteFalso();
    const { chaves, cargas } = await encher();
    await withTransaction(async (client) => {
      await cacheService.invalidarDerivadosDeAuditoria(client);
      await cacheService.obterOuCarregar(chaves[0], 60, cargas[0]);
      assert.equal(cargas[0].mock.callCount(), 1, 'dentro da transação o cache ainda vale');
    });
    await cacheService.obterOuCarregar(chaves[0], 60, cargas[0]);
    assert.equal(cargas[0].mock.callCount(), 2, 'depois do COMMIT recarregou');
  });
});
