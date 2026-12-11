/**
 * Parametrização do sistema (seções 17, 23 e 24 do briefing).
 *
 * Nenhum valor de negócio fica no código. A resolução é hierárquica:
 * AUDITORIA > LOJA > REGIONAL > GLOBAL — o mais específico vence.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    -- ------------------------------------------------------------------
    -- configuracoes
    -- ------------------------------------------------------------------
    CREATE TABLE configuracoes (
      id          BIGSERIAL PRIMARY KEY,
      chave       VARCHAR(80) NOT NULL,
      escopo_tipo VARCHAR(12) NOT NULL DEFAULT 'GLOBAL',
      escopo_id   BIGINT,
      valor       JSONB       NOT NULL,
      tipo_dado   VARCHAR(15) NOT NULL DEFAULT 'string',
      descricao   TEXT,
      editavel    BOOLEAN     NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      updated_by BIGINT REFERENCES usuarios(id),
      CONSTRAINT config_escopo_valido
        CHECK (escopo_tipo IN ('GLOBAL','REGIONAL','LOJA','AUDITORIA')),
      CONSTRAINT config_escopo_coerente
        CHECK ((escopo_tipo = 'GLOBAL') = (escopo_id IS NULL)),
      CONSTRAINT config_tipo_valido
        CHECK (tipo_dado IN ('number','string','boolean','json'))
    );

    CREATE UNIQUE INDEX configuracoes_uk
      ON configuracoes (chave, escopo_tipo, COALESCE(escopo_id, 0));
    CREATE INDEX configuracoes_chave_idx ON configuracoes (chave);

    CREATE TRIGGER configuracoes_set_updated_at BEFORE UPDATE ON configuracoes
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- ------------------------------------------------------------------
    -- criticidade_faixas
    -- ------------------------------------------------------------------
    CREATE TABLE criticidade_faixas (
      id           BIGSERIAL PRIMARY KEY,
      codigo       VARCHAR(20) NOT NULL,
      nome         VARCHAR(50) NOT NULL,
      cor_hex      CHAR(7)     NOT NULL DEFAULT '#6D7F96',
      base_calculo VARCHAR(10) NOT NULL DEFAULT 'CUSTO',
      -- numrange semiaberto: [0,50) [50,250) [250,1000) [1000,)
      faixa        NUMRANGE    NOT NULL,
      ordem        SMALLINT    NOT NULL DEFAULT 0,
      exige_justificativa     BOOLEAN NOT NULL DEFAULT FALSE,
      exige_evidencia         BOOLEAN NOT NULL DEFAULT FALSE,
      exige_terceira_contagem BOOLEAN NOT NULL DEFAULT FALSE,
      escopo_tipo  VARCHAR(12) NOT NULL DEFAULT 'GLOBAL',
      escopo_id    BIGINT,
      ativo        BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      updated_by BIGINT REFERENCES usuarios(id),
      CONSTRAINT criticidade_base_valida CHECK (base_calculo IN ('CUSTO','VENDA')),
      CONSTRAINT criticidade_cor_valida  CHECK (cor_hex ~ '^#[0-9A-Fa-f]{6}$'),
      CONSTRAINT criticidade_escopo_valido
        CHECK (escopo_tipo IN ('GLOBAL','REGIONAL','LOJA')),
      CONSTRAINT criticidade_escopo_coerente
        CHECK ((escopo_tipo = 'GLOBAL') = (escopo_id IS NULL))
    );

    -- O banco garante que as faixas não se sobreponham dentro do mesmo
    -- escopo e base. Uma sobreposição classificaria o mesmo valor em duas
    -- criticidades e distorceria o relatório executivo sem ninguém perceber.
    ALTER TABLE criticidade_faixas
      ADD CONSTRAINT criticidade_sem_sobreposicao
      EXCLUDE USING gist (
        base_calculo WITH =,
        escopo_tipo WITH =,
        (COALESCE(escopo_id, 0)) WITH =,
        faixa WITH &&
      ) WHERE (ativo);

    CREATE UNIQUE INDEX criticidade_codigo_uk
      ON criticidade_faixas (codigo, escopo_tipo, COALESCE(escopo_id, 0), base_calculo)
      WHERE ativo;

    CREATE TRIGGER criticidade_set_updated_at BEFORE UPDATE ON criticidade_faixas
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- ------------------------------------------------------------------
    -- motivos_divergencia
    -- ------------------------------------------------------------------
    CREATE TABLE motivos_divergencia (
      id               BIGSERIAL PRIMARY KEY,
      codigo           VARCHAR(40)  NOT NULL UNIQUE,
      nome             VARCHAR(120) NOT NULL,
      descricao        TEXT,
      tipo_aplicavel   VARCHAR(10)  NOT NULL DEFAULT 'AMBOS',
      categoria        VARCHAR(30),
      exige_observacao BOOLEAN NOT NULL DEFAULT FALSE,
      exige_evidencia  BOOLEAN NOT NULL DEFAULT FALSE,
      ordem            SMALLINT NOT NULL DEFAULT 0,
      ativo            BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      updated_by BIGINT REFERENCES usuarios(id),
      CONSTRAINT motivo_tipo_valido CHECK (tipo_aplicavel IN ('FALTA','SOBRA','AMBOS')),
      CONSTRAINT motivo_categoria_valida
        CHECK (categoria IS NULL OR categoria IN
          ('PERDA','PROCESSO','CADASTRO','LOGISTICA','OUTROS'))
    );

    CREATE INDEX motivos_ativos_idx ON motivos_divergencia (ordem) WHERE ativo;

    CREATE TRIGGER motivos_set_updated_at BEFORE UPDATE ON motivos_divergencia
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS motivos_divergencia;
    DROP TABLE IF EXISTS criticidade_faixas;
    DROP TABLE IF EXISTS configuracoes;
  `);
}
