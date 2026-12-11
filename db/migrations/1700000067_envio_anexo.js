/**
 * Anexo do e-mail (03/12/2026).
 *
 * `notificacao_envios.anexo` guarda a DESCRIÇÃO do anexo, não o arquivo: `{ "tipo": "RELATORIO_AUDITORIA",
 * "auditoria_id": 123 }`. O worker gera o PDF na hora do envio (e de cada nova tentativa), então o
 * banco não carrega arquivos e o anexo sempre reflete o resultado congelado da auditoria.
 * Hoje só o e-mail "auditoria finalizada" usa.
 */
export async function up(pgm) {
  pgm.sql(`ALTER TABLE notificacao_envios ADD COLUMN IF NOT EXISTS anexo JSONB;`);
}

export async function down(pgm) {
  pgm.sql(`ALTER TABLE notificacao_envios DROP COLUMN IF EXISTS anexo;`);
}
