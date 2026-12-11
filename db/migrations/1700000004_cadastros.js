/**
 * Cadastros base: regionais, marcas, lojas, produtos e códigos de barras.
 *
 * Regional e marca são entidades, não texto livre: o ranking por regional
 * (seção 31) e os filtros (seção 40) precisam agrupar de forma confiável, e
 * "Regional Norte" / "regional norte" / "R. Norte" digitados à mão inviabilizam
 * qualquer agregação.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    -- ------------------------------------------------------------------
    -- regionais e marcas
    -- ------------------------------------------------------------------
    CREATE TABLE regionais (
      id         BIGSERIAL PRIMARY KEY,
      codigo     VARCHAR(20)  NOT NULL UNIQUE,
      nome       VARCHAR(100) NOT NULL,
      ativo      BOOLEAN      NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      updated_by BIGINT REFERENCES usuarios(id)
    );

    CREATE TABLE marcas (
      id         BIGSERIAL PRIMARY KEY,
      codigo     VARCHAR(20)  NOT NULL UNIQUE,
      nome       VARCHAR(100) NOT NULL,
      ativo      BOOLEAN      NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      updated_by BIGINT REFERENCES usuarios(id)
    );

    CREATE TRIGGER regionais_set_updated_at BEFORE UPDATE ON regionais
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE TRIGGER marcas_set_updated_at BEFORE UPDATE ON marcas
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- ------------------------------------------------------------------
    -- lojas
    -- ------------------------------------------------------------------
    CREATE TABLE lojas (
      id            BIGSERIAL PRIMARY KEY,
      codigo_loja   VARCHAR(20)  NOT NULL,
      nome_loja     VARCHAR(150) NOT NULL,
      nome_fantasia VARCHAR(150),
      cnpj          VARCHAR(14),
      regional_id   BIGINT REFERENCES regionais(id),
      marca_id      BIGINT REFERENCES marcas(id),
      estado        CHAR(2),
      cidade        VARCHAR(100),
      endereco      VARCHAR(200),
      cep           VARCHAR(8),
      tipo_loja     VARCHAR(30)  NOT NULL DEFAULT 'PROPRIA',
      status        VARCHAR(20)  NOT NULL DEFAULT 'ATIVA',
      timezone      VARCHAR(40)  NOT NULL DEFAULT 'America/Sao_Paulo',
      observacoes   TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      updated_by BIGINT REFERENCES usuarios(id),
      deleted_at TIMESTAMPTZ,
      deleted_by BIGINT REFERENCES usuarios(id),
      CONSTRAINT lojas_estado_valido CHECK (estado IS NULL OR estado ~ '^[A-Z]{2}$'),
      CONSTRAINT lojas_cnpj_digitos  CHECK (cnpj IS NULL OR cnpj ~ '^[0-9]{14}$'),
      CONSTRAINT lojas_tipo_valido
        CHECK (tipo_loja IN ('PROPRIA','FRANQUIA','QUIOSQUE','CD','OUTRO')),
      CONSTRAINT lojas_status_valido
        CHECK (status IN ('ATIVA','INATIVA','EM_IMPLANTACAO','ENCERRADA'))
    );

    -- Código e CNPJ únicos apenas entre lojas vivas: uma loja encerrada não
    -- pode bloquear o cadastro de outra que reutilize o código.
    CREATE UNIQUE INDEX lojas_codigo_uk ON lojas (codigo_loja) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX lojas_cnpj_uk
      ON lojas (cnpj) WHERE cnpj IS NOT NULL AND deleted_at IS NULL;
    CREATE INDEX lojas_regional_idx ON lojas (regional_id) WHERE deleted_at IS NULL;
    CREATE INDEX lojas_marca_idx    ON lojas (marca_id)    WHERE deleted_at IS NULL;
    CREATE INDEX lojas_uf_cidade_idx ON lojas (estado, cidade) WHERE deleted_at IS NULL;
    CREATE INDEX lojas_status_idx   ON lojas (status)      WHERE deleted_at IS NULL;

    CREATE TRIGGER lojas_set_updated_at BEFORE UPDATE ON lojas
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- ------------------------------------------------------------------
    -- produtos
    -- ------------------------------------------------------------------
    CREATE TABLE produtos (
      id                 BIGSERIAL PRIMARY KEY,
      codigo_produto     VARCHAR(50)  NOT NULL,
      descricao          VARCHAR(255) NOT NULL,
      descricao_reduzida VARCHAR(60),
      unidade_medida     VARCHAR(10)  NOT NULL DEFAULT 'UN',
      categoria          VARCHAR(100),
      subcategoria       VARCHAR(100),
      fabricante         VARCHAR(100),
      foto_url           TEXT,
      controla_serial    BOOLEAN NOT NULL DEFAULT FALSE,
      marcado_critico    BOOLEAN NOT NULL DEFAULT FALSE,
      score_risco        NUMERIC(6,2),
      score_risco_em     TIMESTAMPTZ,
      origem_cadastro    VARCHAR(20) NOT NULL DEFAULT 'MANUAL',
      ativo              BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      updated_by BIGINT REFERENCES usuarios(id),
      deleted_at TIMESTAMPTZ,
      deleted_by BIGINT REFERENCES usuarios(id),
      CONSTRAINT produtos_origem_valida
        CHECK (origem_cadastro IN ('MANUAL','IMPORTACAO','ERP','CONTAGEM'))
    );

    CREATE UNIQUE INDEX produtos_codigo_uk
      ON produtos (codigo_produto) WHERE deleted_at IS NULL;
    CREATE INDEX produtos_categoria_idx ON produtos (categoria) WHERE deleted_at IS NULL;
    CREATE INDEX produtos_criticos_idx  ON produtos (marcado_critico) WHERE marcado_critico;

    -- Busca por descrição sem acento e sem depender de maiúsculas.
    -- unaccent não é IMMUTABLE por padrão, então indexamos o tsvector direto.
    CREATE INDEX produtos_descricao_busca_idx
      ON produtos USING gin (to_tsvector('portuguese', descricao));
    CREATE INDEX produtos_descricao_trgm_idx
      ON produtos (lower(descricao) varchar_pattern_ops) WHERE deleted_at IS NULL;

    CREATE TRIGGER produtos_set_updated_at BEFORE UPDATE ON produtos
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- ------------------------------------------------------------------
    -- produtos_codigos_barras
    -- ------------------------------------------------------------------
    CREATE TABLE produtos_codigos_barras (
      id              BIGSERIAL PRIMARY KEY,
      produto_id      BIGINT NOT NULL REFERENCES produtos(id) ON DELETE CASCADE,
      codigo_barras   VARCHAR(60) NOT NULL,
      tipo            VARCHAR(15) NOT NULL DEFAULT 'EAN13',
      principal       BOOLEAN NOT NULL DEFAULT FALSE,
      -- Permite bipar a caixa fechada e somar N unidades (RN-10).
      fator_conversao NUMERIC(12,4) NOT NULL DEFAULT 1,
      ativo           BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      updated_by BIGINT REFERENCES usuarios(id),
      CONSTRAINT codigos_tipo_valido
        CHECK (tipo IN ('EAN8','EAN13','DUN14','UPC','GTIN','INTERNO')),
      CONSTRAINT codigos_fator_positivo CHECK (fator_conversao > 0),
      CONSTRAINT codigos_nao_vazio CHECK (length(btrim(codigo_barras)) > 0)
    );

    -- Um código de barras ativo aponta para um único produto. Sem isto, a
    -- resolução do bip vira ambígua e a contagem some com a rastreabilidade.
    CREATE UNIQUE INDEX codigos_barras_uk
      ON produtos_codigos_barras (codigo_barras) WHERE ativo;
    CREATE UNIQUE INDEX codigos_principal_uk
      ON produtos_codigos_barras (produto_id) WHERE principal AND ativo;
    CREATE INDEX codigos_produto_idx ON produtos_codigos_barras (produto_id);

    CREATE TRIGGER codigos_set_updated_at BEFORE UPDATE ON produtos_codigos_barras
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS produtos_codigos_barras;
    DROP TABLE IF EXISTS produtos;
    DROP TABLE IF EXISTS lojas;
    DROP TABLE IF EXISTS marcas;
    DROP TABLE IF EXISTS regionais;
  `);
}
