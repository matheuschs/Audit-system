/**
 * Fluxo sem justificativa nem aprovação (18/11/2026).
 *
 * Auditorias paradas em AGUARDANDO_JUSTIFICATIVA ou AGUARDANDO_APROVACAO voltam
 * para EM_ANALISE, de onde o Auditor ou o Gestor de Auditoria as finaliza. Cada
 * mudança fica no histórico de status (sem usuário: foi o sistema).
 */
export async function up(pgm) {
  pgm.sql(`
    WITH movidas AS (
      UPDATE auditorias a
         SET status = 'EM_ANALISE', updated_at = now()
        FROM (SELECT id, status AS anterior FROM auditorias
               WHERE status IN ('AGUARDANDO_JUSTIFICATIVA', 'AGUARDANDO_APROVACAO')) x
       WHERE a.id = x.id
      RETURNING a.id, x.anterior
    )
    INSERT INTO auditoria_status_historico (auditoria_id, status_anterior, status_novo, motivo, metadados)
    SELECT id, anterior, 'EM_ANALISE',
           'Fluxo sem justificativa nem aprovação: a auditoria volta para análise e é finalizada direto.',
           '{"origem": "migration_1700000058"}'::jsonb
      FROM movidas;
  `);
}

// Sem volta: o status anterior fica no histórico, mas a justificativa/aprovação
// não existe mais como etapa do fluxo.
export async function down() {}
