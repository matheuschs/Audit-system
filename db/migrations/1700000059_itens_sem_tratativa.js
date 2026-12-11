/**
 * Fluxo sem justificativa (18/11/2026), parte 2: nas auditorias ainda abertas, os
 * itens do resultado deixam de exigir justificativa/evidência e a tratativa volta
 * a "não se aplica". As FINALIZADAS ficam como estão (são prova congelada; o
 * trigger `resultado_imutavel_pos_encerramento` nem deixaria mexer).
 */
export async function up(pgm) {
  pgm.sql(`
    UPDATE auditoria_itens_resultado r
       SET exige_justificativa = FALSE,
           exige_evidencia = FALSE,
           status_tratativa = 'NAO_APLICAVEL'
      FROM auditorias a
     WHERE a.id = r.auditoria_id
       AND a.status NOT IN ('FINALIZADA', 'CANCELADA')
       AND (r.exige_justificativa OR r.exige_evidencia OR r.status_tratativa <> 'NAO_APLICAVEL');
  `);
}

export async function down() {}
