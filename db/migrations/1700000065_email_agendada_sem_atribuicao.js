/**
 * Ajuste do pacote de e-mail (01/12/2026).
 *
 * - "Participante adicionado" deixa de ir por e-mail (fica no sino/push).
 * - "Auditoria agendada" passa a ir por e-mail para quem o catálogo já indicava:
 *   gestor e auditor participantes e Gestor de Loja.
 *
 * Regra que só tinha e-mail é apagada (a constraint exige ao menos um canal; a central entrega
 * de qualquer forma). Não reversível pelo mesmo motivo da 1700000064.
 */
export async function up(pgm) {
  pgm.sql(`
    DELETE FROM notificacao_regras
     WHERE tipo_codigo = 'AUDITORIA_PARTICIPANTE_ADICIONADO'
       AND canal_email AND NOT canal_push AND NOT canal_whatsapp;
    UPDATE notificacao_regras SET canal_email = FALSE
     WHERE tipo_codigo = 'AUDITORIA_PARTICIPANTE_ADICIONADO' AND canal_email;

    INSERT INTO notificacao_regras (tipo_codigo, alvo_tipo, alvo_valor, canal_push, canal_email, canal_whatsapp)
    SELECT v.* FROM (VALUES ('AUDITORIA_AGENDADA', 'PARTICIPANTE', 'GESTOR', FALSE, TRUE, FALSE),
           ('AUDITORIA_AGENDADA', 'PARTICIPANTE', 'AUDITOR', FALSE, TRUE, FALSE),
           ('AUDITORIA_AGENDADA', 'PERFIL', 'GESTOR_LOJA', FALSE, TRUE, FALSE)
    ) AS v(tipo_codigo, alvo_tipo, alvo_valor, canal_push, canal_email, canal_whatsapp)
     -- Em banco novo, os tipos só nascem no seed; sem o tipo, a regra fica para o seed.
     WHERE EXISTS (SELECT 1 FROM notificacao_tipos t WHERE t.codigo = v.tipo_codigo)
    ON CONFLICT (tipo_codigo, alvo_tipo, alvo_valor)
    DO UPDATE SET canal_email = TRUE, ativo = TRUE;
  `);
}

export async function down() {
  // Sem volta: não há registro de quem recebia o quê antes.
}
