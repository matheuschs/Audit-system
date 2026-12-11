/**
 * E-mail só para o que importa (01/12/2026).
 *
 * Decisão: por e-mail saem apenas os resultados da auditoria (auditoria finalizada e índice de
 * divergência alto) e o aviso de atribuição a uma auditoria. Todo o resto continua na central
 * (sino) e no push. Alertas técnicos do Administrador também deixam o e-mail.
 *
 * - Regras de eventos fora da lista: o e-mail é desligado; a regra que só tinha e-mail é apagada
 *   (a constraint exige ao menos um canal, e a central entrega de qualquer forma).
 * - Atribuição: o Administrador deixa de receber (fica o próprio atribuído e o Gestor de Auditoria).
 * - Eventos descontinuados em 18/11 (justificativa/aprovação): regras desativadas.
 *
 * Não reversível: o histórico de quem recebia o quê fica na trilha de auditoria, não aqui.
 */

const EMAIL_MANTIDO = ['AUDITORIA_FINALIZADA', 'ESTOQUE_INDICE_DIVERGENCIA_ALTO'];

const DESCONTINUADOS = [
  'AUDITORIA_JUSTIFICATIVA_SOLICITADA', 'AUDITORIA_JUSTIFICATIVA_REGISTRADA',
  'AUDITORIA_JUSTIFICATIVA_APROVADA', 'AUDITORIA_JUSTIFICATIVA_REPROVADA',
  'AUDITORIA_JUSTIFICATIVA_PENDENTE', 'AUDITORIA_APROVACAO_SOLICITADA',
  'AUDITORIA_APROVACAO_PENDENTE', 'AUDITORIA_DEVOLVIDA', 'AUDITORIA_REPROVADA',
  'JUSTIFICATIVA_REPROVADA',
];

const lista = (codigos) => codigos.map((c) => `'${c}'`).join(', ');

// Regras cujo e-mail some: tudo que não é resultado nem atribuição, mais o Admin na atribuição.
const SAI_DO_EMAIL = `
  canal_email
  AND NOT (tipo_codigo IN (${lista(EMAIL_MANTIDO)}))
  AND NOT (tipo_codigo = 'AUDITORIA_PARTICIPANTE_ADICIONADO'
           AND NOT (alvo_tipo = 'PERFIL' AND alvo_valor = 'ADMIN'))`;

export async function up(pgm) {
  pgm.sql(`
    DELETE FROM notificacao_regras
     WHERE ${SAI_DO_EMAIL} AND NOT canal_push AND NOT canal_whatsapp;
  `);
  pgm.sql(`
    UPDATE notificacao_regras SET canal_email = FALSE WHERE ${SAI_DO_EMAIL};
  `);
  pgm.sql(`
    UPDATE notificacao_regras SET ativo = FALSE
     WHERE tipo_codigo IN (${lista(DESCONTINUADOS)});
  `);
}

export async function down() {
  // Sem volta: não há registro de quem recebia o quê antes.
}
