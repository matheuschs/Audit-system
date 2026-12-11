import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { pool, query } from '../../src/config/database.js';
import { limparMassaDeTeste, GATILHOS_DO_TEARDOWN } from '../limpeza.js';

/**
 * O teardown desliga triggers de imutabilidade e os religa na mesma transação. Se algum ficar
 * desligado, a imutabilidade some do banco compartilhado (dados reais e container). Sem massa
 * nenhuma o teardown nem abre transação; com ids inexistentes ele percorre tudo e religa; se o
 * corpo lançar, o ROLLBACK desfaz o DISABLE.
 */

async function desligados() {
  const { rows } = await query(
    `SELECT c.relname || '.' || t.tgname AS nome, t.tgenabled
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace AND t.tgenabled <> 'O'`,
  );
  return rows;
}

describe('limparMassaDeTeste não deixa trigger desligado', () => {
  after(() => pool.end());

  it('a lista de gatilhos do teardown existe no schema', async () => {
    for (const [tabela, gatilho] of GATILHOS_DO_TEARDOWN) {
      const { rowCount } = await query(
        `SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
          WHERE c.relname = $1 AND t.tgname = $2`,
        [tabela, gatilho],
      );
      assert.equal(rowCount, 1, `${tabela}.${gatilho} não existe`);
    }
  });

  it('depois do teardown normal, nenhum trigger do schema public fica com tgenabled <> O', async () => {
    await limparMassaDeTeste({ auditorias: ['0'], usuarios: ['0'], lojas: ['0'], produtos: ['0'] });
    assert.deepEqual(await desligados(), []);
  });

  it('se o teardown falhar no meio, o ROLLBACK também deixa tudo ligado', async () => {
    await assert.rejects(() => limparMassaDeTeste({ auditorias: ['nao-e-numero'] }));
    assert.deepEqual(await desligados(), []);
  });
});
