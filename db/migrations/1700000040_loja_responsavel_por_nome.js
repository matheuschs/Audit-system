/**
 * Responsável da loja passa a ser o NOME da pessoa, não um usuário do sistema.
 *
 * Pedido de 22/10/2026: o responsável é o líder da loja (coluna
 * `lider_responsavel`, texto, já vinda das planilhas comerciais), sem e-mail
 * nem cadastro de usuário. A coluna `responsavel_usuario_id` (migration
 * 1700000037) não tinha nenhum valor gravado quando esta migration foi
 * escrita e sai, para não existirem dois "responsáveis" na mesma loja. A
 * obrigatoriedade continua na API e na importação, agora sobre o nome.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    DROP INDEX IF EXISTS lojas_responsavel_idx;
    ALTER TABLE lojas DROP COLUMN IF EXISTS responsavel_usuario_id;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE lojas
      ADD COLUMN responsavel_usuario_id BIGINT REFERENCES usuarios(id) ON DELETE SET NULL;
    CREATE INDEX lojas_responsavel_idx ON lojas (responsavel_usuario_id)
      WHERE responsavel_usuario_id IS NOT NULL AND deleted_at IS NULL;
  `);
}
