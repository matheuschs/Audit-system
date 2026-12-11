/**
 * Catálogo de produtos ÚNICO para a rede (desfaz a migration 1700000032).
 *
 * A SKU é o mesmo produto físico em qualquer loja: `produtos` e
 * `produtos_codigos_barras` deixam de ter `loja_id`, e `codigo_produto` /
 * `codigo_barras` (ativo) voltam a ser únicos em toda a rede. O que é de uma
 * loja é o SALDO (`auditoria_snapshot_itens`), nunca o cadastro.
 *
 * Esta migration é só o ESQUEMA e é rápida. Ela NÃO funde os produtos repetidos:
 * isso é o script `backend/scripts/catalogo-unico-fase1-unificar.sql`, que
 * precisa rodar ANTES (com o sistema parado e depois de um backup) — fundir
 * milhões de linhas de auditoria dentro do deploy deixaria o backend preso até
 * terminar. Sem a fusão, a migration recusa rodar, em vez de falhar no meio
 * com "chave duplicada".
 *
 * `lojas.prefixos_ean` e `produto_importacoes.loja_id` continuam existindo:
 * o primeiro ainda resolve o bip (SKU embutida no EAN), o segundo é só histórico.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    DO $$
    DECLARE c bigint;
    BEGIN
      SELECT count(*) INTO c FROM (
        SELECT codigo_produto FROM produtos WHERE deleted_at IS NULL
         GROUP BY 1 HAVING count(*) > 1) x;
      IF c > 0 THEN
        RAISE EXCEPTION 'CATALOGO_UNICO: % códigos de produto repetidos entre lojas. Rode backend/scripts/catalogo-unico-fase1-unificar.sql antes.', c;
      END IF;

      SELECT count(*) INTO c FROM (
        SELECT codigo_barras FROM produtos_codigos_barras WHERE ativo
         GROUP BY 1 HAVING count(*) > 1) x;
      IF c > 0 THEN
        RAISE EXCEPTION 'CATALOGO_UNICO: % códigos de barras repetidos entre lojas. Rode backend/scripts/catalogo-unico-fase1-unificar.sql antes.', c;
      END IF;
    END $$;

    DROP INDEX IF EXISTS codigos_barras_loja_idx;
    DROP INDEX IF EXISTS codigos_barras_uk;
    DROP INDEX IF EXISTS produtos_loja_idx;
    DROP INDEX IF EXISTS produtos_codigo_uk;

    ALTER TABLE produtos_codigos_barras DROP COLUMN loja_id;
    ALTER TABLE produtos DROP COLUMN loja_id;

    CREATE UNIQUE INDEX produtos_codigo_uk
      ON produtos (codigo_produto) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX codigos_barras_uk
      ON produtos_codigos_barras (codigo_barras) WHERE ativo;
  `);
}

export async function down() {
  throw new Error(
    'Irreversível: a fusão dos produtos repetidos entre lojas não se desfaz. Restaure o backup tirado antes da unificação.',
  );
}
