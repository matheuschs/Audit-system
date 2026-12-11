/**
 * Extensões e tipos base do banco.
 *
 * Nenhuma delas é opcional:
 *   citext      → e-mail único sem depender de LOWER() em todo lugar
 *   btree_gist  → EXCLUDE de faixas de criticidade (= em texto + && em numrange)
 *   unaccent    → busca de produto por descrição sem acento
 *   pgcrypto    → hash e UUID em contexto de auditoria
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.createExtension('citext', { ifNotExists: true });
  pgm.createExtension('btree_gist', { ifNotExists: true });
  pgm.createExtension('unaccent', { ifNotExists: true });
  pgm.createExtension('pgcrypto', { ifNotExists: true });

  // Função de apoio usada por triggers de updated_at em todas as tabelas.
  pgm.sql(`
    CREATE OR REPLACE FUNCTION set_updated_at()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      NEW.updated_at = now();
      RETURN NEW;
    END;
    $$;
  `);

  // Bloqueio genérico de alteração em registro imutável (RN-05, RN-32).
  // A mensagem sobe até a API como erro de regra de negócio.
  pgm.sql(`
    CREATE OR REPLACE FUNCTION impedir_alteracao()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      RAISE EXCEPTION 'REGISTRO_IMUTAVEL: % em % nao pode ser alterado apos congelamento',
        TG_OP, TG_TABLE_NAME
        USING ERRCODE = '23514';
    END;
    $$;
  `);
}

export async function down(pgm) {
  pgm.sql('DROP FUNCTION IF EXISTS impedir_alteracao();');
  pgm.sql('DROP FUNCTION IF EXISTS set_updated_at();');
  pgm.dropExtension('pgcrypto', { ifExists: true });
  pgm.dropExtension('unaccent', { ifExists: true });
  pgm.dropExtension('btree_gist', { ifExists: true });
  pgm.dropExtension('citext', { ifExists: true });
}
