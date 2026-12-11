/**
 * Autocadastro na tela de login.
 *
 * `perfil_solicitado` guarda o perfil que a pessoa escolheu ao se cadastrar.
 * Para Auditor, Gestor de Auditoria e Gestor de Loja o vínculo é criado na hora e a
 * coluna só registra a origem. Para Diretoria e Gestor Regional a conta nasce
 * INATIVA, sem vínculo, e a coluna é o que o administrador vê para aprovar:
 * ativar a conta + vincular o perfil (o Gestor Regional exige a regional).
 */
export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS perfil_solicitado VARCHAR(30);
  `);
}

export async function down(pgm) {
  pgm.sql(`ALTER TABLE usuarios DROP COLUMN IF EXISTS perfil_solicitado;`);
}
