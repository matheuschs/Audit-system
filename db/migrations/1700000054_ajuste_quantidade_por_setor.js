/**
 * Recontagem por edição, por SETOR (17/11/2026).
 *
 * Um mesmo produto pode ser achado em mais de um setor na recontagem. A edição de
 * quantidade passa a ter uma linha por setor (`auditoria_ajuste_setores`): a quantidade
 * final do SKU é a soma das linhas. Substitui o `area_id` único da migration 53, que
 * não cabia nesse caso (e nunca foi usado em produção).
 */
export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE auditoria_ajustes_quantidade DROP COLUMN IF EXISTS area_id;

    CREATE TABLE IF NOT EXISTS auditoria_ajuste_setores (
      id          BIGSERIAL PRIMARY KEY,
      ajuste_id   BIGINT        NOT NULL REFERENCES auditoria_ajustes_quantidade(id) ON DELETE CASCADE,
      area_id     BIGINT        NOT NULL REFERENCES auditoria_areas(id) ON DELETE CASCADE,
      quantidade  NUMERIC(18,4) NOT NULL,
      CONSTRAINT ajuste_setor_quantidade_positiva CHECK (quantidade > 0),
      CONSTRAINT ajuste_setor_unico UNIQUE (ajuste_id, area_id)
    );
    CREATE INDEX IF NOT EXISTS ajuste_setores_area_idx ON auditoria_ajuste_setores (area_id);
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS auditoria_ajuste_setores;
    ALTER TABLE auditoria_ajustes_quantidade
      ADD COLUMN IF NOT EXISTS area_id BIGINT REFERENCES auditoria_areas(id) ON DELETE SET NULL;
  `);
}
