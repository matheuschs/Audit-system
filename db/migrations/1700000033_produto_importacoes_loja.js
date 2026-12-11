/**
 * A importacao de cadastro de produtos (produto_importacoes) tambem precisa
 * saber de qual loja, agora que o catalogo e por loja (ver migration
 * 1700000032_produtos_por_loja.js) -- sem isso, "confirmar" nao saberia em
 * qual loja gravar os produtos novos.
 *
 * NOT NULL direto, sem backfill: nao ha import pendente (status VALIDADA,
 * ainda nao aplicada) que sobreviva a esta migration sem loja definida, e uma
 * importacao ja APLICADA nao precisa ser corrigida retroativamente -- os
 * produtos que ela criou ja estao gravados em produtos.loja_id.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE produto_importacoes ADD COLUMN loja_id BIGINT REFERENCES lojas(id);
    CREATE INDEX produto_importacoes_loja_idx ON produto_importacoes (loja_id);
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP INDEX IF EXISTS produto_importacoes_loja_idx;
    ALTER TABLE produto_importacoes DROP COLUMN loja_id;
  `);
}
