/**
 * Importação do saldo de estoque e snapshot (seções 7 e 8 do briefing).
 *
 * O snapshot é o fato bruto mais importante do sistema: é a resposta à
 * pergunta "quanto deveria existir?". Depois que a auditoria começa, ele não
 * pode mudar por nenhum caminho — nem pela aplicação, nem por SQL direto.
 * Daí o trigger de imutabilidade, e não apenas uma regra no service.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    -- ------------------------------------------------------------------
    -- importacao_mapeamentos — template reutilizável de colunas
    -- ------------------------------------------------------------------
    CREATE TABLE importacao_mapeamentos (
      id          BIGSERIAL PRIMARY KEY,
      nome        VARCHAR(80) NOT NULL,
      loja_id     BIGINT REFERENCES lojas(id),   -- NULL = template global
      origem      VARCHAR(30),
      mapa        JSONB NOT NULL,
      delimitador CHAR(1)     NOT NULL DEFAULT ';',
      encoding    VARCHAR(20) NOT NULL DEFAULT 'utf-8',
      decimal_sep CHAR(1)     NOT NULL DEFAULT ',',
      milhar_sep  CHAR(1)     NOT NULL DEFAULT '.',
      linha_cabecalho SMALLINT NOT NULL DEFAULT 1,
      padrao      BOOLEAN NOT NULL DEFAULT FALSE,
      ativo       BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      updated_by BIGINT REFERENCES usuarios(id),
      CONSTRAINT mapeamento_decimal_valido CHECK (decimal_sep IN (',', '.')),
      CONSTRAINT mapeamento_separadores_distintos CHECK (decimal_sep <> milhar_sep)
    );

    CREATE UNIQUE INDEX mapeamentos_padrao_uk
      ON importacao_mapeamentos (COALESCE(loja_id, 0)) WHERE padrao AND ativo;
    CREATE INDEX mapeamentos_loja_idx ON importacao_mapeamentos (loja_id) WHERE ativo;

    CREATE TRIGGER mapeamentos_set_updated_at BEFORE UPDATE ON importacao_mapeamentos
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- ------------------------------------------------------------------
    -- auditoria_importacoes
    -- ------------------------------------------------------------------
    CREATE TABLE auditoria_importacoes (
      id            BIGSERIAL PRIMARY KEY,
      auditoria_id  BIGINT NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      arquivo_nome  VARCHAR(255) NOT NULL,
      arquivo_path  TEXT         NOT NULL,
      -- SHA-256 do arquivo original: prova de que o saldo auditado veio
      -- exatamente daquele arquivo, e não de uma versão editada depois.
      arquivo_hash  CHAR(64)     NOT NULL,
      arquivo_bytes INTEGER      NOT NULL DEFAULT 0,
      formato       VARCHAR(10)  NOT NULL,
      mapeamento    JSONB,
      colunas_detectadas JSONB,
      total_linhas    INTEGER NOT NULL DEFAULT 0,
      linhas_validas  INTEGER NOT NULL DEFAULT 0,
      linhas_erro     INTEGER NOT NULL DEFAULT 0,
      linhas_aviso    INTEGER NOT NULL DEFAULT 0,
      status        VARCHAR(15) NOT NULL DEFAULT 'PENDENTE',
      mensagem_erro TEXT,
      usuario_id    BIGINT REFERENCES usuarios(id),
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      validada_em   TIMESTAMPTZ,
      aplicada_em   TIMESTAMPTZ,
      CONSTRAINT importacao_formato_valido CHECK (formato IN ('CSV','XLSX')),
      CONSTRAINT importacao_status_valido
        CHECK (status IN ('PENDENTE','VALIDANDO','VALIDADA','APLICADA','REJEITADA'))
    );

    CREATE INDEX importacoes_auditoria_idx
      ON auditoria_importacoes (auditoria_id, created_at DESC);

    -- ------------------------------------------------------------------
    -- auditoria_importacao_erros
    -- ------------------------------------------------------------------
    CREATE TABLE auditoria_importacao_erros (
      id             BIGSERIAL PRIMARY KEY,
      importacao_id  BIGINT NOT NULL REFERENCES auditoria_importacoes(id) ON DELETE CASCADE,
      linha_numero   INTEGER NOT NULL,
      coluna         VARCHAR(80),
      valor_original TEXT,
      erro_codigo    VARCHAR(40) NOT NULL,
      mensagem       TEXT NOT NULL,
      severidade     VARCHAR(10) NOT NULL DEFAULT 'ERRO',
      dados_linha    JSONB,
      CONSTRAINT importacao_erro_severidade CHECK (severidade IN ('ERRO','AVISO'))
    );

    CREATE INDEX importacao_erros_idx
      ON auditoria_importacao_erros (importacao_id, severidade, linha_numero);

    -- ------------------------------------------------------------------
    -- auditoria_snapshots
    -- ------------------------------------------------------------------
    CREATE TABLE auditoria_snapshots (
      id            BIGSERIAL PRIMARY KEY,
      auditoria_id  BIGINT   NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      versao        SMALLINT NOT NULL DEFAULT 1,
      importacao_id BIGINT REFERENCES auditoria_importacoes(id),
      origem        VARCHAR(20) NOT NULL DEFAULT 'ARQUIVO',
      gerado_em     TIMESTAMPTZ NOT NULL DEFAULT now(),
      gerado_por    BIGINT REFERENCES usuarios(id),
      -- Preenchido no início da auditoria. A partir daí, imutável.
      congelado_em  TIMESTAMPTZ,
      total_skus         INTEGER NOT NULL DEFAULT 0,
      total_quantidade   NUMERIC(18,4) NOT NULL DEFAULT 0,
      total_valor_custo  NUMERIC(18,2) NOT NULL DEFAULT 0,
      total_valor_venda  NUMERIC(18,2) NOT NULL DEFAULT 0,
      hash_conteudo      CHAR(64),
      CONSTRAINT snapshot_origem_valida CHECK (origem IN ('ARQUIVO','API','ETL')),
      UNIQUE (auditoria_id, versao)
    );

    CREATE INDEX snapshots_auditoria_idx ON auditoria_snapshots (auditoria_id, versao DESC);

    ALTER TABLE auditorias
      ADD CONSTRAINT auditorias_snapshot_fk
      FOREIGN KEY (snapshot_id) REFERENCES auditoria_snapshots(id);

    -- ------------------------------------------------------------------
    -- auditoria_snapshot_itens  —  IMUTÁVEL após congelamento
    -- ------------------------------------------------------------------
    CREATE TABLE auditoria_snapshot_itens (
      id          BIGSERIAL PRIMARY KEY,
      snapshot_id BIGINT NOT NULL REFERENCES auditoria_snapshots(id) ON DELETE CASCADE,
      produto_id  BIGINT NOT NULL REFERENCES produtos(id),
      codigo_produto_origem VARCHAR(50)  NOT NULL,
      descricao_origem      VARCHAR(255),
      quantidade      NUMERIC(18,4) NOT NULL,
      custo_unitario  NUMERIC(18,6) NOT NULL DEFAULT 0,
      preco_venda     NUMERIC(18,6) NOT NULL DEFAULT 0,
      valor_total_custo NUMERIC(18,2)
        GENERATED ALWAYS AS (ROUND(quantidade * custo_unitario, 2)) STORED,
      valor_total_venda NUMERIC(18,2)
        GENERATED ALWAYS AS (ROUND(quantidade * preco_venda, 2)) STORED,
      estoque_minimo NUMERIC(18,4),
      estoque_maximo NUMERIC(18,4),
      linha_origem   INTEGER,
      -- Colunas do arquivo que não foram mapeadas: nada do original se perde.
      dados_extras   JSONB,
      CONSTRAINT snapshot_item_qtd_valida CHECK (quantidade >= 0),
      CONSTRAINT snapshot_item_custo_valido CHECK (custo_unitario >= 0),
      CONSTRAINT snapshot_item_preco_valido CHECK (preco_venda >= 0),
      UNIQUE (snapshot_id, produto_id)
    );

    CREATE INDEX snapshot_itens_produto_idx ON auditoria_snapshot_itens (produto_id);

    -- Bloqueia alteração de item cujo snapshot já foi congelado (RN-05).
    -- Não é regra de aplicação: é regra do banco, inalcançável por bug de
    -- service ou por UPDATE manual.
    CREATE OR REPLACE FUNCTION impedir_alteracao_snapshot_congelado()
    RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      congelado TIMESTAMPTZ;
      alvo BIGINT;
    BEGIN
      alvo := COALESCE(NEW.snapshot_id, OLD.snapshot_id);
      SELECT s.congelado_em INTO congelado
        FROM auditoria_snapshots s WHERE s.id = alvo;

      IF congelado IS NOT NULL THEN
        RAISE EXCEPTION
          'SNAPSHOT_CONGELADO: o snapshot % foi congelado em % e nao admite %',
          alvo, congelado, TG_OP
          USING ERRCODE = '23514';
      END IF;
      RETURN COALESCE(NEW, OLD);
    END;
    $$;

    CREATE TRIGGER snapshot_itens_imutaveis
      BEFORE INSERT OR UPDATE OR DELETE ON auditoria_snapshot_itens
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_snapshot_congelado();

    -- Congelar é irreversível: descongelar reabriria a porta que o trigger fecha.
    CREATE OR REPLACE FUNCTION impedir_descongelamento_snapshot()
    RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.congelado_em IS NOT NULL AND NEW.congelado_em IS DISTINCT FROM OLD.congelado_em THEN
        RAISE EXCEPTION 'SNAPSHOT_CONGELADO: o congelamento do snapshot % nao pode ser alterado', OLD.id
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $$;

    CREATE TRIGGER snapshots_congelamento_definitivo
      BEFORE UPDATE ON auditoria_snapshots
      FOR EACH ROW EXECUTE FUNCTION impedir_descongelamento_snapshot();
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE auditorias DROP CONSTRAINT IF EXISTS auditorias_snapshot_fk;
    DROP TRIGGER IF EXISTS snapshots_congelamento_definitivo ON auditoria_snapshots;
    DROP TRIGGER IF EXISTS snapshot_itens_imutaveis ON auditoria_snapshot_itens;
    DROP FUNCTION IF EXISTS impedir_descongelamento_snapshot();
    DROP FUNCTION IF EXISTS impedir_alteracao_snapshot_congelado();
    DROP TABLE IF EXISTS auditoria_snapshot_itens;
    DROP TABLE IF EXISTS auditoria_snapshots;
    DROP TABLE IF EXISTS auditoria_importacao_erros;
    DROP TABLE IF EXISTS auditoria_importacoes;
    DROP TABLE IF EXISTS importacao_mapeamentos;
  `);
}
