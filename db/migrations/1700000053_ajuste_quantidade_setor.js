/**
 * Recontagem por edição: em qual SETOR o produto foi encontrado (17/11/2026).
 *
 * Ao corrigir a quantidade de um SKU na tela de divergências, quem recontou informa o
 * setor onde achou o produto — um dos setores contados na contagem normal. Fica no
 * ajuste, ao lado de quem editou e quando. Nullable: os ajustes antigos não tinham setor.
 * `ON DELETE SET NULL` para que apagar um setor nunca seja barrado por um ajuste.
 */
export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE auditoria_ajustes_quantidade
      ADD COLUMN IF NOT EXISTS area_id BIGINT REFERENCES auditoria_areas(id) ON DELETE SET NULL;
  `);
}

export async function down(pgm) {
  pgm.sql('ALTER TABLE auditoria_ajustes_quantidade DROP COLUMN IF EXISTS area_id;');
}
