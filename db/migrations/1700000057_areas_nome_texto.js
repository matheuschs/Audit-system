/**
 * Identificação da caixa sem limite de caracteres (18/11/2026): `auditoria_areas.nome`
 * passa de VARCHAR(80) para TEXT. O teto de 80 caracteres dos setores comuns
 * continua, agora conferido no serviço (`garantirNomeSetor`), porque só ele sabe o tipo.
 */
export async function up(pgm) {
  pgm.sql(`ALTER TABLE auditoria_areas ALTER COLUMN nome TYPE TEXT;`);
}

export async function down(pgm) {
  pgm.sql(`ALTER TABLE auditoria_areas ALTER COLUMN nome TYPE VARCHAR(80) USING left(nome, 80);`);
}
