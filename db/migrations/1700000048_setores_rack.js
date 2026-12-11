/**
 * Rack do setor (auditorias de loja VD).
 *
 * Na VD a loja se divide em racks, e cada rack em colunas e linhas. O setor
 * continua sendo a coluna (o `nome`) com a linha opcional; o rack é o terceiro
 * eixo, numérico e opcional. Loja comum (LJ/HB) não usa: segue só coluna e linha.
 * Rack, coluna e linha formam a identidade do setor — o rack 1 coluna 3 e o rack 2
 * coluna 3 são setores diferentes.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE auditoria_areas
      ADD COLUMN IF NOT EXISTS rack INTEGER,
      ADD CONSTRAINT areas_rack_positivo CHECK (rack IS NULL OR rack > 0);
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE auditoria_areas
      DROP CONSTRAINT IF EXISTS areas_rack_positivo,
      DROP COLUMN IF EXISTS rack;
  `);
}
