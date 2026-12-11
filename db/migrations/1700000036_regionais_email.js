/**
 * E-mail de contato opcional da regional (ex.: do gestor regional) — só em
 * `regionais`, não em `marcas`: as duas tabelas têm o mesmo formato hoje,
 * mas esse campo é específico de quem recebe contato pela regional.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE regionais ADD COLUMN email VARCHAR(180);
    ALTER TABLE regionais ADD CONSTRAINT regionais_email_valido
      CHECK (email IS NULL OR email ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$');
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE regionais DROP CONSTRAINT IF EXISTS regionais_email_valido;
    ALTER TABLE regionais DROP COLUMN IF EXISTS email;
  `);
}
