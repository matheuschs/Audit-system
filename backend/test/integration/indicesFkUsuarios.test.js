import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { pool, query } from '../../src/config/database.js';

/**
 * Excluir um usuário checa, em cada FK que aponta para `usuarios`, se ainda há linha referenciando.
 * Sem índice na coluna referenciadora é uma varredura sequencial por FK; em tabela grande isso
 * estourava o statement timeout do teardown dos testes (migration 1700000070).
 *
 * Regra geral: FK de coluna única para `usuarios` em tabela acima de 8 MB tem índice VÁLIDO com a
 * coluna como primeira chave. Em CI o banco costuma ter tabela pequena e o corte de 8 MB não pega
 * nada; por isso as 5 colunas conhecidas (catálogo de produtos) são checadas por nome, sempre.
 */

const LIMITE_BYTES = 8 * 1024 * 1024;
const COLUNAS_NOMEADAS = [
  ['produtos', 'created_by'],
  ['produtos', 'updated_by'],
  ['produtos', 'deleted_by'],
  ['produtos_codigos_barras', 'created_by'],
  ['produtos_codigos_barras', 'updated_by'],
];

async function fksSemIndiceValido() {
  const { rows } = await query(
    `SELECT c.conrelid::regclass::text AS tabela, a.attname AS coluna,
            pg_relation_size(c.conrelid) AS bytes
       FROM pg_constraint c
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confrelid = 'usuarios'::regclass
        AND array_length(c.conkey, 1) = 1
        AND NOT EXISTS (SELECT 1 FROM pg_index i
                         WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1]
                           AND i.indisvalid AND i.indisready)`,
  );
  return rows;
}

describe('FKs para usuarios têm índice (exclusão de usuário não varre tabela grande)', () => {
  after(() => pool.end());

  it('toda FK de coluna única em tabela > 8 MB tem índice válido com a coluna na frente', async () => {
    const grandes = (await fksSemIndiceValido()).filter((r) => Number(r.bytes) > LIMITE_BYTES);
    assert.deepEqual(
      grandes.map((r) => `${r.tabela}.${r.coluna}`),
      [],
    );
  });

  it('as 5 colunas do catálogo de produtos têm índice válido (independe do tamanho da tabela)', async () => {
    const sem = new Set((await fksSemIndiceValido()).map((r) => `${r.tabela}.${r.coluna}`));
    for (const [tabela, coluna] of COLUNAS_NOMEADAS) {
      assert.ok(!sem.has(`${tabela}.${coluna}`), `${tabela}.${coluna} sem índice válido`);
    }
  });
});
