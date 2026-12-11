/**
 * Horário previsto da auditoria (Agenda de Auditorias, RN-42).
 *
 * `auditorias.data_prevista` sempre foi só o DIA. A Agenda mostra a auditoria
 * num calendário com visão diária/semanal, e para isso precisa de um horário
 * de início (e, quando fizer sentido, de término) — opcionais, porque a
 * maioria das auditorias existentes foi agendada sem essa informação e nada
 * no fluxo de status exige o horário para agendar/iniciar.
 *
 * Duas colunas TIME em vez de um TIMESTAMPTZ: a data continua sendo
 * `data_prevista` (única fonte, usada por prazo/notificação/Central), e o
 * horário é um detalhe que se soma a ela — não uma segunda data que poderia
 * divergir da primeira.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE auditorias
      ADD COLUMN hora_inicio_prevista TIME,
      ADD COLUMN hora_fim_prevista    TIME;

    ALTER TABLE auditorias ADD CONSTRAINT auditorias_horario_previsto_coerente CHECK (
      hora_inicio_prevista IS NULL
      OR hora_fim_prevista IS NULL
      OR hora_fim_prevista > hora_inicio_prevista
    );
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE auditorias DROP CONSTRAINT IF EXISTS auditorias_horario_previsto_coerente;
    ALTER TABLE auditorias DROP COLUMN IF EXISTS hora_fim_prevista;
    ALTER TABLE auditorias DROP COLUMN IF EXISTS hora_inicio_prevista;
  `);
}
