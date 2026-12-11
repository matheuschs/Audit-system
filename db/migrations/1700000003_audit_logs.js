/**
 * Trilha de auditoria da aplicação (seção 42 do briefing).
 *
 * Não confundir com log de aplicação: isto é DADO DE NEGÓCIO. Fica no
 * PostgreSQL, nunca expira e não admite UPDATE nem DELETE — a proibição é
 * imposta por trigger, não apenas por convenção (RN da seção 42).
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE audit_logs (
      id                 BIGSERIAL PRIMARY KEY,
      usuario_id         BIGINT REFERENCES usuarios(id),
      usuario_nome       VARCHAR(150),   -- desnormalizado: o log sobrevive à
                                         -- exclusão lógica do usuário
      acao               VARCHAR(50)  NOT NULL,
      entidade           VARCHAR(60)  NOT NULL,
      entidade_id        BIGINT,
      auditoria_id       BIGINT,         -- FK adicionada na migration de auditorias
      valores_anteriores JSONB,
      valores_novos      JSONB,
      contexto           JSONB,
      ip                 INET,
      user_agent         TEXT,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE INDEX audit_logs_entidade_idx
      ON audit_logs (entidade, entidade_id, created_at DESC);
    CREATE INDEX audit_logs_usuario_idx
      ON audit_logs (usuario_id, created_at DESC);
    CREATE INDEX audit_logs_auditoria_idx
      ON audit_logs (auditoria_id, created_at DESC) WHERE auditoria_id IS NOT NULL;
    CREATE INDEX audit_logs_acao_idx ON audit_logs (acao, created_at DESC);

    -- Somente inserção. Uma trilha de auditoria editável não é trilha.
    CREATE OR REPLACE FUNCTION audit_logs_somente_insercao()
    RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'AUDIT_LOG_IMUTAVEL: % nao e permitido em audit_logs', TG_OP
        USING ERRCODE = '23514';
    END;
    $$;

    CREATE TRIGGER audit_logs_imutavel
      BEFORE UPDATE OR DELETE ON audit_logs
      FOR EACH ROW EXECUTE FUNCTION audit_logs_somente_insercao();
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TRIGGER IF EXISTS audit_logs_imutavel ON audit_logs;
    DROP FUNCTION IF EXISTS audit_logs_somente_insercao();
    DROP TABLE IF EXISTS audit_logs;
  `);
}
