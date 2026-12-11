/**
 * Identidade e controle de acesso.
 *
 * A decisão estrutural desta migration é o escopo em `usuarios_perfis`:
 * permissão não é só "o que o usuário pode fazer", é "o que ele pode fazer
 * sobre qual conjunto de lojas". Sem isso, o perfil Gestor de Loja veria
 * todas as lojas do grupo — ver RN-35 em docs/04-regras-de-negocio.md.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    -- ------------------------------------------------------------------
    -- usuarios
    -- ------------------------------------------------------------------
    CREATE TABLE usuarios (
      id                 BIGSERIAL PRIMARY KEY,
      nome               VARCHAR(150) NOT NULL,
      email              CITEXT       NOT NULL,
      senha_hash         VARCHAR(60)  NOT NULL,
      matricula          VARCHAR(30),
      telefone           VARCHAR(20),
      ativo              BOOLEAN      NOT NULL DEFAULT TRUE,
      deve_trocar_senha  BOOLEAN      NOT NULL DEFAULT TRUE,
      ultimo_login_em    TIMESTAMPTZ,
      tentativas_login   SMALLINT     NOT NULL DEFAULT 0,
      bloqueado_ate      TIMESTAMPTZ,
      created_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
      updated_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
      created_by         BIGINT REFERENCES usuarios(id),
      updated_by         BIGINT REFERENCES usuarios(id),
      deleted_at         TIMESTAMPTZ,
      deleted_by         BIGINT REFERENCES usuarios(id),
      CONSTRAINT usuarios_nome_nao_vazio CHECK (length(btrim(nome)) > 0)
    );

    -- Unicidade só entre ativos: um e-mail pode ser reaproveitado depois
    -- de um desligamento, sem apagar o histórico do usuário anterior.
    CREATE UNIQUE INDEX usuarios_email_uk
      ON usuarios (email) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX usuarios_matricula_uk
      ON usuarios (matricula) WHERE matricula IS NOT NULL AND deleted_at IS NULL;
    CREATE INDEX usuarios_ativos_idx
      ON usuarios (ativo) WHERE deleted_at IS NULL;

    CREATE TRIGGER usuarios_set_updated_at
      BEFORE UPDATE ON usuarios
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- ------------------------------------------------------------------
    -- perfis
    -- ------------------------------------------------------------------
    CREATE TABLE perfis (
      id          BIGSERIAL PRIMARY KEY,
      codigo      VARCHAR(40)  NOT NULL UNIQUE,
      nome        VARCHAR(80)  NOT NULL,
      descricao   TEXT,
      sistema     BOOLEAN      NOT NULL DEFAULT FALSE,
      ativo       BOOLEAN      NOT NULL DEFAULT TRUE,
      ordem       SMALLINT     NOT NULL DEFAULT 0,
      created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
      created_by  BIGINT REFERENCES usuarios(id),
      updated_by  BIGINT REFERENCES usuarios(id)
    );

    CREATE TRIGGER perfis_set_updated_at
      BEFORE UPDATE ON perfis
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- Perfis de sistema não podem ser removidos: são referenciados pela
    -- lógica de negócio (contagem cega depende de identificar o AUDITOR).
    CREATE OR REPLACE FUNCTION impedir_exclusao_perfil_sistema()
    RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.sistema THEN
        RAISE EXCEPTION 'PERFIL_SISTEMA: o perfil % nao pode ser excluido', OLD.codigo
          USING ERRCODE = '23514';
      END IF;
      RETURN OLD;
    END;
    $$;

    CREATE TRIGGER perfis_protege_sistema
      BEFORE DELETE ON perfis
      FOR EACH ROW EXECUTE FUNCTION impedir_exclusao_perfil_sistema();

    -- ------------------------------------------------------------------
    -- permissoes
    -- ------------------------------------------------------------------
    CREATE TABLE permissoes (
      id         BIGSERIAL PRIMARY KEY,
      codigo     VARCHAR(60) NOT NULL UNIQUE,
      modulo     VARCHAR(40) NOT NULL,
      descricao  TEXT        NOT NULL,
      ordem      SMALLINT    NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE INDEX permissoes_modulo_idx ON permissoes (modulo);

    -- ------------------------------------------------------------------
    -- perfis_permissoes
    -- ------------------------------------------------------------------
    CREATE TABLE perfis_permissoes (
      perfil_id     BIGINT NOT NULL REFERENCES perfis(id) ON DELETE CASCADE,
      permissao_id  BIGINT NOT NULL REFERENCES permissoes(id) ON DELETE CASCADE,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by    BIGINT REFERENCES usuarios(id),
      PRIMARY KEY (perfil_id, permissao_id)
    );

    CREATE INDEX perfis_permissoes_permissao_idx ON perfis_permissoes (permissao_id);

    -- ------------------------------------------------------------------
    -- usuarios_perfis  (vínculo COM escopo)
    -- ------------------------------------------------------------------
    CREATE TABLE usuarios_perfis (
      id          BIGSERIAL PRIMARY KEY,
      usuario_id  BIGINT      NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      perfil_id   BIGINT      NOT NULL REFERENCES perfis(id),
      escopo_tipo VARCHAR(10) NOT NULL DEFAULT 'GLOBAL',
      escopo_id   BIGINT,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by  BIGINT REFERENCES usuarios(id),
      CONSTRAINT usuarios_perfis_escopo_valido
        CHECK (escopo_tipo IN ('GLOBAL', 'REGIONAL', 'LOJA')),
      -- GLOBAL não tem alvo; REGIONAL e LOJA obrigatoriamente têm.
      CONSTRAINT usuarios_perfis_escopo_coerente
        CHECK ((escopo_tipo = 'GLOBAL') = (escopo_id IS NULL))
    );

    CREATE UNIQUE INDEX usuarios_perfis_uk
      ON usuarios_perfis (usuario_id, perfil_id, escopo_tipo, COALESCE(escopo_id, 0));
    CREATE INDEX usuarios_perfis_usuario_idx ON usuarios_perfis (usuario_id);
    CREATE INDEX usuarios_perfis_escopo_idx  ON usuarios_perfis (escopo_tipo, escopo_id);

    -- ------------------------------------------------------------------
    -- refresh_tokens
    -- ------------------------------------------------------------------
    -- Token opaco, guardado apenas como SHA-256. Rotação a cada uso e
    -- agrupamento por família para detectar reuso de token revogado.
    CREATE TABLE refresh_tokens (
      id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
      usuario_id       BIGINT      NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      token_hash       CHAR(64)    NOT NULL UNIQUE,
      familia_id       UUID        NOT NULL,
      expira_em        TIMESTAMPTZ NOT NULL,
      revogado_em      TIMESTAMPTZ,
      motivo_revogacao VARCHAR(40),
      substituido_por  UUID REFERENCES refresh_tokens(id),
      user_agent       TEXT,
      ip               INET,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE INDEX refresh_tokens_ativos_idx
      ON refresh_tokens (usuario_id) WHERE revogado_em IS NULL;
    CREATE INDEX refresh_tokens_familia_idx ON refresh_tokens (familia_id);
    CREATE INDEX refresh_tokens_expiracao_idx
      ON refresh_tokens (expira_em) WHERE revogado_em IS NULL;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS refresh_tokens;
    DROP TABLE IF EXISTS usuarios_perfis;
    DROP TABLE IF EXISTS perfis_permissoes;
    DROP TABLE IF EXISTS permissoes;
    DROP TRIGGER IF EXISTS perfis_protege_sistema ON perfis;
    DROP FUNCTION IF EXISTS impedir_exclusao_perfil_sistema();
    DROP TABLE IF EXISTS perfis;
    DROP TABLE IF EXISTS usuarios;
  `);
}
