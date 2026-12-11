/** Descrição da auditoria sem limite de caracteres (18/11/2026): VARCHAR(200) -> TEXT. */
export async function up(pgm) {
  pgm.sql(`ALTER TABLE auditorias ALTER COLUMN descricao TYPE TEXT;`);
}

export async function down(pgm) {
  pgm.sql(`ALTER TABLE auditorias ALTER COLUMN descricao TYPE VARCHAR(200) USING left(descricao, 200);`);
}
