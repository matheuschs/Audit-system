/**
 * Versão em texto puro do e-mail, gravada junto com o HTML.
 *
 * O e-mail sai como `multipart/alternative` (HTML + texto). O texto é
 * renderizado na emissão, como o HTML, pelo mesmo motivo: o worker roda minutos
 * depois e reconsultar a auditoria produziria uma mensagem diferente da que a
 * pessoa viu na central — ou vazaria um número que ficou proibido nesse meio
 * tempo. Nullable: envios antigos e os demais canais não têm texto alternativo.
 *
 * Também fecha o padrão de e-mail: só os eventos que justificam e-mail nascem
 * com ele ligado (ver `canaisPadraoDe` em catalogo/comuns.js). Para bases já
 * inicializadas, desliga o canal e-mail das regras que NUNCA foram editadas
 * (updated_at = created_at) dos eventos que deixaram de ter e-mail por padrão;
 * regra editada por administrador é preservada.
 */

export const shorthands = undefined;

const SEM_EMAIL_POR_PADRAO = [
  'AUDITORIA_AGENDADA', 'AUDITORIA_REAGENDADA', 'AUDITORIA_PARTICIPANTE_REMOVIDO',
  'AUDITORIA_INICIADA', 'AUDITORIA_CONTAGEM_FINALIZADA', 'AUDITORIA_CONTAGEM_REABERTA',
  'AUDITORIA_SETORES_CONCLUIDOS', 'AUDITORIA_CANCELADA', 'AUDITORIA_PRAZO_PROXIMO',
  'AUDITORIA_CONTAGEM_PARADA', 'ESTOQUE_IMPORTACAO_REJEITADA',
  'ESTOQUE_PRODUTOS_NAO_IDENTIFICADOS', 'ESTOQUE_DIVERGENCIA_RELEVANTE',
];

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE notificacao_envios ADD COLUMN corpo_texto TEXT;

    UPDATE notificacao_regras
       SET canal_email = false
     WHERE tipo_codigo = ANY('{${SEM_EMAIL_POR_PADRAO.join(',')}}'::text[])
       AND canal_email = true
       AND updated_at = created_at
       AND (canal_push OR canal_whatsapp);
  `);
}

export async function down(pgm) {
  pgm.sql(`ALTER TABLE notificacao_envios DROP COLUMN corpo_texto;`);
}
