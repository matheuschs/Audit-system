/**
 * Trocar auditor de um setor sem motivo obrigatório (30/11/2026).
 *
 * A migration 041 exigia 10 caracteres de `motivo_substituicao` em toda substituição. O motivo
 * passa a ser opcional: a troca continua registrada (quem saiu, quem entrou, quando), só o texto
 * deixa de ser exigido.
 */
export async function up(pgm) {
  pgm.sql('ALTER TABLE auditoria_area_auditores DROP CONSTRAINT IF EXISTS area_auditores_motivo_na_troca;');
}

// Sem volta: recolocar a trava reprovaria as trocas já feitas sem motivo.
export async function down() {}
