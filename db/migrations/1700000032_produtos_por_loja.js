/**
 * Catalogo de produtos passa a ser POR LOJA, nao mais global.
 *
 * Ate esta migration, produtos.codigo_produto era unico em toda a rede
 * (produtos_codigo_uk, sem loja_id) -- o mesmo produto_id era "o mesmo
 * produto fisico" para qualquer loja, e e essa FK compartilhada que hoje
 * sustenta ranking/score de risco cross-loja (painelIndicadores.repository.js).
 * Pedido do usuario: cada loja passa a ter seu proprio catalogo independente
 * -- o mesmo codigo em lojas diferentes pode ser um produto fisico diferente.
 * Consequencia aceita e confirmada: ranking/score de risco deixam de cruzar
 * lojas (o GROUP BY produto_id ja existente simplesmente nao agrupa mais
 * entre lojas, porque cada produto_id passa a ser unico por loja).
 *
 * Produtos ja cadastrados: atribuidos a loja Centro de Distribuicao (CD001),
 * confirmada com o usuario como loja de referencia -- as demais lojas
 * comecam com catalogo vazio a partir desta migration.
 *
 * produtos_codigos_barras.loja_id e DESNORMALIZADO do produto pai (nao um
 * JOIN): um indice unico parcial do Postgres nao aceita subquery
 * correlacionada, entao nao ha como escrever um indice que derive loja_id
 * via SELECT dentro da propria clausula WHERE. A coluna duplicada e sempre
 * preenchida a partir de produtos.loja_id no momento do INSERT (nunca
 * recebida como parametro independente pelo chamador) -- ver
 * produto.repository.js.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    -- ------------------------------------------------------------------
    -- produtos
    -- ------------------------------------------------------------------
    ALTER TABLE produtos ADD COLUMN loja_id BIGINT REFERENCES lojas(id);

    UPDATE produtos
       SET loja_id = (SELECT id FROM lojas WHERE codigo_loja = 'CD001')
     WHERE loja_id IS NULL;

    ALTER TABLE produtos ALTER COLUMN loja_id SET NOT NULL;

    DROP INDEX IF EXISTS produtos_codigo_uk;
    CREATE UNIQUE INDEX produtos_codigo_uk
      ON produtos (loja_id, codigo_produto) WHERE deleted_at IS NULL;
    CREATE INDEX produtos_loja_idx ON produtos (loja_id) WHERE deleted_at IS NULL;

    -- ------------------------------------------------------------------
    -- produtos_codigos_barras
    -- ------------------------------------------------------------------
    ALTER TABLE produtos_codigos_barras ADD COLUMN loja_id BIGINT REFERENCES lojas(id);

    UPDATE produtos_codigos_barras b
       SET loja_id = p.loja_id
      FROM produtos p
     WHERE p.id = b.produto_id
       AND b.loja_id IS NULL;

    ALTER TABLE produtos_codigos_barras ALTER COLUMN loja_id SET NOT NULL;

    DROP INDEX IF EXISTS codigos_barras_uk;
    CREATE UNIQUE INDEX codigos_barras_uk
      ON produtos_codigos_barras (loja_id, codigo_barras) WHERE ativo;
    CREATE INDEX codigos_barras_loja_idx ON produtos_codigos_barras (loja_id);

    -- codigos_principal_uk (produto_id) continua valido como esta: um
    -- produto ja e de uma unica loja, entao "principal por produto" segue
    -- sendo "principal por produto da loja", sem precisar mudar.
  `);
}

export async function down(pgm) {
  // Reversivel apenas enquanto nenhuma loja tiver reaproveitado um
  // codigo_produto/codigo_barras que ja exista em outra loja -- depois que o
  // catalogo por loja estiver em uso real, recriar o indice unico GLOBAL
  // falha com erro de chave duplicada se houver colisao entre lojas
  // (esperado: o recurso inteiro existe para permitir exatamente essa
  // colisao).
  pgm.sql(`
    DROP INDEX IF EXISTS codigos_barras_loja_idx;
    DROP INDEX IF EXISTS codigos_barras_uk;
    CREATE UNIQUE INDEX codigos_barras_uk
      ON produtos_codigos_barras (codigo_barras) WHERE ativo;
    ALTER TABLE produtos_codigos_barras DROP COLUMN loja_id;

    DROP INDEX IF EXISTS produtos_loja_idx;
    DROP INDEX IF EXISTS produtos_codigo_uk;
    CREATE UNIQUE INDEX produtos_codigo_uk
      ON produtos (codigo_produto) WHERE deleted_at IS NULL;
    ALTER TABLE produtos DROP COLUMN loja_id;
  `);
}
