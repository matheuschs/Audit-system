/**
 * Horários reais (decisão do usuário em 04/11/2026): o horário previsto saiu
 * do cadastro; o início e o término passam a ser registrados sozinhos quando
 * cada ação acontece.
 *
 * A auditoria já tinha os marcos (`iniciada_em`, `contagem_finalizada_em`,
 * `analise_iniciada_em`, `finalizada_em`, `cancelada_em`) e o setor e a parte
 * de cada pessoa já tinham `concluida_em`. Faltava o INÍCIO:
 * - `auditoria_areas.iniciada_em`: primeira vez que o setor saiu de PENDENTE
 *   (primeiro bip ou "Começar");
 * - `auditoria_area_auditores.iniciada_em`: primeira vez que aquela pessoa
 *   começou a contar o setor.
 * Os dois só são gravados uma vez (COALESCE): reabrir não apaga o começo.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE auditoria_areas ADD COLUMN IF NOT EXISTS iniciada_em TIMESTAMPTZ;
    ALTER TABLE auditoria_area_auditores ADD COLUMN IF NOT EXISTS iniciada_em TIMESTAMPTZ;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE auditoria_area_auditores DROP COLUMN IF EXISTS iniciada_em;
    ALTER TABLE auditoria_areas DROP COLUMN IF EXISTS iniciada_em;
  `);
}
