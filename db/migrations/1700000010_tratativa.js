/**
 * Tratativa, aprovação e encerramento (RN-27 a RN-34).
 *
 * `auditoria_justificativas`, `auditoria_evidencias`, `auditoria_aprovacoes`,
 * `auditoria_reaberturas` e `auditoria_indicadores` — as cinco tabelas que
 * faltavam para uma auditoria sair de `EM_ANALISE` e chegar a `FINALIZADA`.
 *
 * A peça central desta migration é a imutabilidade pós-encerramento (RN-32):
 * com a auditoria `FINALIZADA`, o banco recusa alteração em `itens_resultado`,
 * `evidencias`, `justificativas` e `indicadores` — a mesma filosofia já usada
 * em `auditoria_scans` e `auditoria_snapshot_itens` desde as Fases 3 e 2.
 * "Congelar" é uma garantia de banco, não uma convenção de service.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    -- ------------------------------------------------------------------
    -- auditoria_justificativas
    -- ------------------------------------------------------------------
    -- Sem UNIQUE em item_resultado_id: uma reprovação gera uma nova
    -- justificativa, e a antiga fica como histórico de quem tentou o quê.
    CREATE TABLE auditoria_justificativas (
      id                BIGSERIAL PRIMARY KEY,
      item_resultado_id BIGINT NOT NULL REFERENCES auditoria_itens_resultado(id) ON DELETE CASCADE,
      motivo_id         BIGINT NOT NULL REFERENCES motivos_divergencia(id),
      observacao        TEXT,
      quantidade_justificada NUMERIC(18,4),
      usuario_id        BIGINT NOT NULL REFERENCES usuarios(id),
      status            VARCHAR(15) NOT NULL DEFAULT 'PENDENTE',
      avaliada_por      BIGINT REFERENCES usuarios(id),
      avaliada_em       TIMESTAMPTZ,
      parecer           TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      updated_by BIGINT REFERENCES usuarios(id),
      CONSTRAINT justificativa_status_valido CHECK (status IN ('PENDENTE','APROVADA','REPROVADA')),
      CONSTRAINT justificativa_avaliacao_coerente
        CHECK ((status = 'PENDENTE') = (avaliada_em IS NULL))
    );

    CREATE INDEX justificativas_item_idx ON auditoria_justificativas (item_resultado_id, created_at DESC);
    CREATE INDEX justificativas_pendentes_idx
      ON auditoria_justificativas (item_resultado_id) WHERE status = 'PENDENTE';

    CREATE TRIGGER justificativas_set_updated_at BEFORE UPDATE ON auditoria_justificativas
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- ------------------------------------------------------------------
    -- auditoria_evidencias
    -- ------------------------------------------------------------------
    -- auditoria_id fica denormalizado (também alcançável via item/justificativa)
    -- de propósito: é o que permite "todas as evidências desta auditoria" e o
    -- trigger de imutabilidade pós-encerramento sem precisar de JOIN.
    CREATE TABLE auditoria_evidencias (
      id                BIGSERIAL PRIMARY KEY,
      auditoria_id      BIGINT NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      escopo            VARCHAR(15) NOT NULL,
      item_resultado_id BIGINT REFERENCES auditoria_itens_resultado(id) ON DELETE CASCADE,
      justificativa_id  BIGINT REFERENCES auditoria_justificativas(id) ON DELETE CASCADE,
      arquivo_nome  VARCHAR(255) NOT NULL,
      arquivo_path  TEXT         NOT NULL,
      mime_type     VARCHAR(100) NOT NULL,
      tamanho_bytes INTEGER      NOT NULL,
      hash_sha256   CHAR(64)     NOT NULL,
      descricao     TEXT,
      enviado_por   BIGINT REFERENCES usuarios(id),
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at    TIMESTAMPTZ,
      deleted_by    BIGINT REFERENCES usuarios(id),
      motivo_exclusao TEXT,
      CONSTRAINT evidencia_escopo_valido CHECK (escopo IN ('AUDITORIA','ITEM','JUSTIFICATIVA')),
      CONSTRAINT evidencia_vinculo_coerente CHECK (
        (escopo = 'AUDITORIA'    AND item_resultado_id IS NULL     AND justificativa_id IS NULL) OR
        (escopo = 'ITEM'         AND item_resultado_id IS NOT NULL AND justificativa_id IS NULL) OR
        (escopo = 'JUSTIFICATIVA' AND item_resultado_id IS NOT NULL AND justificativa_id IS NOT NULL)
      ),
      CONSTRAINT evidencia_exclusao_coerente
        CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
    );

    CREATE INDEX evidencias_auditoria_idx ON auditoria_evidencias (auditoria_id) WHERE deleted_at IS NULL;
    -- Consulta de "este item já tem evidência?" (RN-28) é o caminho quente:
    -- roda a cada tentativa de registrar justificativa em item que a exige.
    CREATE INDEX evidencias_item_idx
      ON auditoria_evidencias (item_resultado_id) WHERE deleted_at IS NULL;
    CREATE INDEX evidencias_justificativa_idx
      ON auditoria_evidencias (justificativa_id) WHERE deleted_at IS NULL;

    -- ------------------------------------------------------------------
    -- auditoria_aprovacoes
    -- ------------------------------------------------------------------
    CREATE TABLE auditoria_aprovacoes (
      id           BIGSERIAL PRIMARY KEY,
      auditoria_id BIGINT NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      etapa        VARCHAR(20) NOT NULL,
      ordem        SMALLINT    NOT NULL,
      usuario_id   BIGINT NOT NULL REFERENCES usuarios(id),
      decisao      VARCHAR(12) NOT NULL,
      observacao   TEXT,
      decidida_em  TIMESTAMPTZ NOT NULL DEFAULT now(),
      ip           INET,
      CONSTRAINT aprovacao_etapa_valida CHECK (etapa IN ('ANALISE','GESTOR','DIRETORIA')),
      CONSTRAINT aprovacao_decisao_valida CHECK (decisao IN ('APROVADA','REPROVADA','DEVOLVIDA')),
      UNIQUE (auditoria_id, etapa, ordem)
    );

    CREATE INDEX aprovacoes_auditoria_idx ON auditoria_aprovacoes (auditoria_id, ordem);

    -- Uma decisão registrada nunca é editada — só UPDATE é bloqueado, de
    -- propósito. DELETE continua liberado: quando uma etapa reprova ou
    -- devolve, o service apaga a cadeia inteira de aprovações desta auditoria
    -- (ver aprovacaoRepo.reiniciar) para forçar nova decisão sobre o estado
    -- atual, e não deixar uma aprovação antiga valendo para um resultado que
    -- já mudou. Bloquear DELETE aqui travaria esse fluxo por completo.
    CREATE TRIGGER aprovacoes_sem_edicao
      BEFORE UPDATE ON auditoria_aprovacoes
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao();

    -- ------------------------------------------------------------------
    -- auditoria_reaberturas
    -- ------------------------------------------------------------------
    CREATE TABLE auditoria_reaberturas (
      id              BIGSERIAL PRIMARY KEY,
      auditoria_id    BIGINT NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      motivo          TEXT   NOT NULL,
      autorizado_por  BIGINT NOT NULL REFERENCES usuarios(id),
      status_anterior VARCHAR(30) NOT NULL,
      -- Cópia integral do resultado e dos indicadores no instante da
      -- reabertura: é a prova do que a auditoria dizia antes de mexer de novo.
      resultado_congelado JSONB NOT NULL,
      reencerrada_em  TIMESTAMPTZ,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      ip              INET,
      CONSTRAINT reabertura_motivo_minimo CHECK (length(btrim(motivo)) >= 20)
    );

    CREATE INDEX reaberturas_auditoria_idx ON auditoria_reaberturas (auditoria_id, created_at DESC);

    -- ------------------------------------------------------------------
    -- auditoria_indicadores — materializado no encerramento (RN-31)
    -- ------------------------------------------------------------------
    CREATE TABLE auditoria_indicadores (
      auditoria_id BIGINT PRIMARY KEY REFERENCES auditorias(id) ON DELETE CASCADE,

      total_skus                    INTEGER NOT NULL DEFAULT 0,
      skus_conformes                INTEGER NOT NULL DEFAULT 0,
      skus_conformes_pos_recontagem INTEGER NOT NULL DEFAULT 0,
      skus_divergentes              INTEGER NOT NULL DEFAULT 0,
      skus_falta                    INTEGER NOT NULL DEFAULT 0,
      skus_sobra                    INTEGER NOT NULL DEFAULT 0,
      skus_nao_localizados          INTEGER NOT NULL DEFAULT 0,
      skus_inesperados              INTEGER NOT NULL DEFAULT 0,

      quantidade_teorica NUMERIC(18,4) NOT NULL DEFAULT 0,
      quantidade_fisica  NUMERIC(18,4) NOT NULL DEFAULT 0,

      valor_teorico_custo NUMERIC(18,2) NOT NULL DEFAULT 0,
      valor_teorico_venda NUMERIC(18,2) NOT NULL DEFAULT 0,
      valor_falta_custo   NUMERIC(18,2) NOT NULL DEFAULT 0,
      valor_sobra_custo   NUMERIC(18,2) NOT NULL DEFAULT 0,
      valor_falta_venda   NUMERIC(18,2) NOT NULL DEFAULT 0,
      valor_sobra_venda   NUMERIC(18,2) NOT NULL DEFAULT 0,

      divergencia_liquida_custo  NUMERIC(18,2) NOT NULL DEFAULT 0,
      divergencia_absoluta_custo NUMERIC(18,2) NOT NULL DEFAULT 0,
      divergencia_liquida_venda  NUMERIC(18,2) NOT NULL DEFAULT 0,
      divergencia_absoluta_venda NUMERIC(18,2) NOT NULL DEFAULT 0,

      acuracidade_sku               NUMERIC(7,4),
      acuracidade_financeira_custo  NUMERIC(7,4),
      acuracidade_financeira_venda  NUMERIC(7,4),
      acuracidade_custo_anomala     BOOLEAN NOT NULL DEFAULT FALSE,
      acuracidade_venda_anomala     BOOLEAN NOT NULL DEFAULT FALSE,

      total_scans     INTEGER,
      total_auditores INTEGER,
      duracao_contagem_minutos INTEGER,

      calculado_em TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- ------------------------------------------------------------------
    -- Imutabilidade pós-encerramento (RN-32)
    -- ------------------------------------------------------------------
    -- Uma função para as tabelas com auditoria_id direto na linha.
    CREATE OR REPLACE FUNCTION impedir_alteracao_pos_encerramento()
    RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      alvo BIGINT;
      situacao VARCHAR(30);
    BEGIN
      alvo := COALESCE(NEW.auditoria_id, OLD.auditoria_id);
      SELECT status INTO situacao FROM auditorias WHERE id = alvo;

      IF situacao = 'FINALIZADA' THEN
        RAISE EXCEPTION
          'AUDITORIA_FINALIZADA: a auditoria % esta finalizada e nao admite %',
          alvo, TG_OP
          USING ERRCODE = '23514';
      END IF;

      RETURN COALESCE(NEW, OLD);
    END;
    $$;

    CREATE TRIGGER resultado_imutavel_pos_encerramento
      BEFORE UPDATE OR DELETE ON auditoria_itens_resultado
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_pos_encerramento();

    CREATE TRIGGER evidencias_imutaveis_pos_encerramento
      BEFORE UPDATE OR DELETE ON auditoria_evidencias
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_pos_encerramento();

    CREATE TRIGGER indicadores_imutaveis_pos_encerramento
      BEFORE UPDATE OR DELETE ON auditoria_indicadores
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_pos_encerramento();

    -- Justificativas não têm auditoria_id direto: o caminho é
    -- item_resultado_id → auditoria_itens_resultado.auditoria_id.
    CREATE OR REPLACE FUNCTION impedir_alteracao_justificativa_pos_encerramento()
    RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      situacao VARCHAR(30);
    BEGIN
      SELECT a.status INTO situacao
        FROM auditoria_itens_resultado r
        JOIN auditorias a ON a.id = r.auditoria_id
       WHERE r.id = COALESCE(NEW.item_resultado_id, OLD.item_resultado_id);

      IF situacao = 'FINALIZADA' THEN
        RAISE EXCEPTION
          'AUDITORIA_FINALIZADA: a justificativa % pertence a uma auditoria finalizada',
          COALESCE(NEW.id, OLD.id)
          USING ERRCODE = '23514';
      END IF;

      RETURN COALESCE(NEW, OLD);
    END;
    $$;

    CREATE TRIGGER justificativas_imutaveis_pos_encerramento
      BEFORE UPDATE OR DELETE ON auditoria_justificativas
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_justificativa_pos_encerramento();
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TRIGGER IF EXISTS justificativas_imutaveis_pos_encerramento ON auditoria_justificativas;
    DROP FUNCTION IF EXISTS impedir_alteracao_justificativa_pos_encerramento();
    DROP TRIGGER IF EXISTS indicadores_imutaveis_pos_encerramento ON auditoria_indicadores;
    DROP TRIGGER IF EXISTS evidencias_imutaveis_pos_encerramento ON auditoria_evidencias;
    DROP TRIGGER IF EXISTS resultado_imutavel_pos_encerramento ON auditoria_itens_resultado;
    DROP FUNCTION IF EXISTS impedir_alteracao_pos_encerramento();
    DROP TABLE IF EXISTS auditoria_indicadores;
    DROP TABLE IF EXISTS auditoria_reaberturas;
    DROP TRIGGER IF EXISTS aprovacoes_sem_edicao ON auditoria_aprovacoes;
    DROP TABLE IF EXISTS auditoria_aprovacoes;
    DROP TABLE IF EXISTS auditoria_evidencias;
    DROP TABLE IF EXISTS auditoria_justificativas;
  `);
}
