/**
 * Caixa como tipo de setor (09/11/2026).
 *
 * Além de contar por setor (coluna e linha, e rack na VD), o auditor pode contar
 * uma CAIXA: ela é só um número. Reaproveita `auditoria_areas` — o `nome` guarda o
 * número da caixa — e o `tipo` separa as duas coisas: "Caixa 5" e "Coluna 5" são
 * setores diferentes. Tudo o que já existe é SETOR.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE auditoria_areas
      ADD COLUMN IF NOT EXISTS tipo VARCHAR(10) NOT NULL DEFAULT 'SETOR',
      ADD CONSTRAINT areas_tipo_valido CHECK (tipo IN ('SETOR', 'CAIXA'));
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE auditoria_areas
      DROP CONSTRAINT IF EXISTS areas_tipo_valido,
      DROP COLUMN IF EXISTS tipo;
  `);
}
