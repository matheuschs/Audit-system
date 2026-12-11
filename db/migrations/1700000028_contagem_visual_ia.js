/**
 * Contagem visual por IA (câmera + OpenAI Vision) — modelo de dados.
 *
 * Ver `docs/10-contagem-visual-ia.md` para a análise completa. Duas peças:
 *
 * 1. `auditoria_evidencias` ganha o escopo `SCAN`: hoje uma evidência só se
 *    vincula a AUDITORIA (solta), ITEM ou JUSTIFICATIVA (os dois exigindo um
 *    resultado apurado, que só existe a partir de CONTAGEM_FINALIZADA — tarde
 *    demais para uma foto tirada durante a própria contagem). `scan_id`
 *    aponta para a leitura que a foto gerou, rastreabilidade que o briefing
 *    pede (regras 54-55) e que não existia.
 *
 * 2. `auditoria_contagem_ia_analises` — tabela nova, não colunas soltas em
 *    `auditoria_evidencias`. Mesmo precedente de `auditoria_erp_sincronizacoes`
 *    (migration 1700000013): resultado estruturado de uma chamada a um serviço
 *    externo, com várias tentativas possíveis, merece linha própria — uma
 *    evidência de AUDITORIA/ITEM/JUSTIFICATIVA não tem "tentativa" nem
 *    "confiança da IA", só um subtipo de uso teria. `scan_id` é NULLABLE
 *    porque a análise acontece ANTES da confirmação (regra 78: a IA sugere,
 *    o Auditor confirma depois) — o scan só passa a existir quando o Auditor
 *    finaliza a SKU (VC05→VC06), reaproveitando `scanService.registrarLote`
 *    sem duplicar o motor de contagem (regra 51).
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    -- ------------------------------------------------------------------
    -- auditoria_evidencias: escopo SCAN
    -- ------------------------------------------------------------------
    ALTER TABLE auditoria_evidencias
      ADD COLUMN scan_id BIGINT REFERENCES auditoria_scans(id) ON DELETE SET NULL;

    ALTER TABLE auditoria_evidencias DROP CONSTRAINT evidencia_escopo_valido;
    ALTER TABLE auditoria_evidencias
      ADD CONSTRAINT evidencia_escopo_valido
      CHECK (escopo IN ('AUDITORIA','ITEM','JUSTIFICATIVA','SCAN'));

    ALTER TABLE auditoria_evidencias DROP CONSTRAINT evidencia_vinculo_coerente;
    ALTER TABLE auditoria_evidencias
      ADD CONSTRAINT evidencia_vinculo_coerente CHECK (
        (escopo = 'AUDITORIA'     AND item_resultado_id IS NULL     AND justificativa_id IS NULL AND scan_id IS NULL) OR
        (escopo = 'ITEM'          AND item_resultado_id IS NOT NULL AND justificativa_id IS NULL AND scan_id IS NULL) OR
        (escopo = 'JUSTIFICATIVA' AND item_resultado_id IS NOT NULL AND justificativa_id IS NOT NULL AND scan_id IS NULL) OR
        (escopo = 'SCAN'          AND item_resultado_id IS NULL     AND justificativa_id IS NULL AND scan_id IS NOT NULL)
      );

    CREATE INDEX evidencias_scan_idx
      ON auditoria_evidencias (scan_id) WHERE deleted_at IS NULL;

    -- ------------------------------------------------------------------
    -- auditoria_contagem_ia_analises
    -- ------------------------------------------------------------------
    CREATE TABLE auditoria_contagem_ia_analises (
      id              BIGSERIAL PRIMARY KEY,
      auditoria_id    BIGINT NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      contagem_id     BIGINT NOT NULL REFERENCES auditoria_contagens(id) ON DELETE CASCADE,
      area_id         BIGINT NOT NULL REFERENCES auditoria_areas(id),
      produto_id      BIGINT NOT NULL REFERENCES produtos(id),
      -- Aponta para o scan só depois que o Auditor finaliza a SKU (VC05→VC06).
      -- Até lá, a análise existe sem leitura nenhuma registrada — é só a
      -- sugestão da IA aguardando confirmação humana (regra 78).
      scan_id         BIGINT REFERENCES auditoria_scans(id) ON DELETE SET NULL,
      -- Só passa a existir quando scan_id existe: auditoria_evidencias
      -- (escopo SCAN) exige scan_id NOT NULL. Até lá, o arquivo da fotografia
      -- fica guardado nas 4 colunas abaixo — a análise É o rascunho da
      -- evidência antes de a leitura correspondente ser gravada.
      evidencia_id    BIGINT REFERENCES auditoria_evidencias(id) ON DELETE SET NULL,
      arquivo_nome    VARCHAR(255),
      arquivo_path    TEXT,
      mime_type       VARCHAR(100),
      tamanho_bytes   INTEGER,
      hash_sha256     CHAR(64),
      -- Idempotência de captura (regra 59): duplo toque, timeout, retry HTTP
      -- não podem gerar duas análises da mesma fotografia.
      capture_uuid    UUID NOT NULL,
      usuario_id      BIGINT NOT NULL REFERENCES usuarios(id),
      tentativa       SMALLINT NOT NULL DEFAULT 1,
      ai_detected_quantity INTEGER,
      confirmed_quantity  INTEGER,
      ai_quality      VARCHAR(12),
      ai_confidence   VARCHAR(10),
      ai_estimated    BOOLEAN NOT NULL DEFAULT FALSE,
      retry_recommended BOOLEAN NOT NULL DEFAULT FALSE,
      retry_reason    TEXT,
      status          VARCHAR(20) NOT NULL DEFAULT 'ANALISADA',
      modelo          VARCHAR(60),
      analisada_em    TIMESTAMPTZ NOT NULL DEFAULT now(),
      confirmada_em   TIMESTAMPTZ,
      ip              INET,

      CONSTRAINT ia_analise_tentativa_valida CHECK (tentativa BETWEEN 1 AND 3),
      -- Regra 27: 0-10, inteiro. Resposta fora disso é inválida e não deveria
      -- ter sido persistida como ANALISADA — o service recusa antes de chegar
      -- aqui, este CHECK é o cinto de segurança do banco.
      CONSTRAINT ia_analise_quantidade_detectada_valida
        CHECK (ai_detected_quantity IS NULL OR ai_detected_quantity BETWEEN 0 AND 10),
      CONSTRAINT ia_analise_quantidade_confirmada_valida
        CHECK (confirmed_quantity IS NULL OR confirmed_quantity BETWEEN 0 AND 10),
      CONSTRAINT ia_analise_quality_valida
        CHECK (ai_quality IS NULL OR ai_quality IN ('good','acceptable','poor')),
      CONSTRAINT ia_analise_confidence_valida
        CHECK (ai_confidence IS NULL OR ai_confidence IN ('high','medium','low')),
      CONSTRAINT ia_analise_status_valido
        CHECK (status IN ('ANALISADA','FALHOU','REJEITADA_QUALIDADE','CONFIRMADA')),
      -- Confirmação sempre grava os dois valores juntos (regras 42-43): nunca
      -- um confirmed_quantity sem o ai_detected_quantity que ele corrige.
      CONSTRAINT ia_analise_confirmacao_coerente
        CHECK ((status = 'CONFIRMADA') = (confirmed_quantity IS NOT NULL AND confirmada_em IS NOT NULL)),
      -- O arquivo só é gravado na confirmação (regra 78: a foto vira
      -- evidência só quando para de ser rascunho) — as 4 colunas nascem e
      -- morrem juntas.
      CONSTRAINT ia_analise_arquivo_coerente CHECK (
        (arquivo_path IS NULL AND arquivo_nome IS NULL AND mime_type IS NULL
          AND tamanho_bytes IS NULL AND hash_sha256 IS NULL) OR
        (arquivo_path IS NOT NULL AND arquivo_nome IS NOT NULL AND mime_type IS NOT NULL
          AND tamanho_bytes IS NOT NULL AND hash_sha256 IS NOT NULL)
      )
    );

    CREATE UNIQUE INDEX ia_analises_capture_uuid_uk ON auditoria_contagem_ia_analises (capture_uuid);
    CREATE INDEX ia_analises_scan_idx ON auditoria_contagem_ia_analises (scan_id) WHERE scan_id IS NOT NULL;
    -- Consulta quente: "quais fotos já confirmadas desta SKU nesta contagem"
    -- (VC05, acumulado da SKU) — antes do scan existir, é por aqui que a soma
    -- de confirmed_quantity é calculada.
    CREATE INDEX ia_analises_contagem_produto_area_idx
      ON auditoria_contagem_ia_analises (contagem_id, produto_id, area_id);

    -- Fato de análise: como auditoria_scans, não se edita depois de gravado.
    -- A ÚNICA transição permitida é ANALISADA/REJEITADA_QUALIDADE -> CONFIRMADA
    -- (a confirmação humana, regra 78) e o preenchimento de scan_id/evidencia_id
    -- no momento em que passam a existir. Nunca trocar ai_detected_quantity.
    -- Cada um desses preenchimentos só pode acontecer UMA vez (NULL -> valor);
    -- depois de preenchido, fica tão imutável quanto o resultado bruto da IA.
    CREATE OR REPLACE FUNCTION impedir_alteracao_ia_analise()
    RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'IA_ANALISE_IMUTAVEL: análises de contagem por IA não podem ser apagadas'
          USING ERRCODE = '23514';
      END IF;

      IF NEW.ai_detected_quantity IS DISTINCT FROM OLD.ai_detected_quantity
        OR NEW.ai_quality IS DISTINCT FROM OLD.ai_quality
        OR NEW.ai_confidence IS DISTINCT FROM OLD.ai_confidence
        OR NEW.ai_estimated IS DISTINCT FROM OLD.ai_estimated
        OR NEW.retry_recommended IS DISTINCT FROM OLD.retry_recommended
        OR NEW.retry_reason IS DISTINCT FROM OLD.retry_reason
        OR NEW.modelo IS DISTINCT FROM OLD.modelo
        OR NEW.tentativa IS DISTINCT FROM OLD.tentativa
        OR NEW.capture_uuid IS DISTINCT FROM OLD.capture_uuid
        OR NEW.auditoria_id IS DISTINCT FROM OLD.auditoria_id
        OR NEW.produto_id IS DISTINCT FROM OLD.produto_id
        OR NEW.contagem_id IS DISTINCT FROM OLD.contagem_id
        OR NEW.area_id IS DISTINCT FROM OLD.area_id
        OR NEW.usuario_id IS DISTINCT FROM OLD.usuario_id
        OR NEW.analisada_em IS DISTINCT FROM OLD.analisada_em
        OR NEW.ip IS DISTINCT FROM OLD.ip
      THEN
        RAISE EXCEPTION 'IA_ANALISE_IMUTAVEL: o resultado bruto da análise não pode ser alterado'
          USING ERRCODE = '23514';
      END IF;

      IF OLD.confirmed_quantity IS NOT NULL
        AND (NEW.confirmed_quantity IS DISTINCT FROM OLD.confirmed_quantity
          OR NEW.confirmada_em IS DISTINCT FROM OLD.confirmada_em
          OR NEW.status IS DISTINCT FROM OLD.status)
      THEN
        RAISE EXCEPTION 'IA_ANALISE_IMUTAVEL: a confirmação já registrada não pode ser alterada'
          USING ERRCODE = '23514';
      END IF;

      IF OLD.scan_id IS NOT NULL
        AND (NEW.scan_id IS DISTINCT FROM OLD.scan_id
          OR NEW.evidencia_id IS DISTINCT FROM OLD.evidencia_id)
      THEN
        RAISE EXCEPTION 'IA_ANALISE_IMUTAVEL: o vínculo com o scan já não pode ser alterado'
          USING ERRCODE = '23514';
      END IF;

      RETURN NEW;
    END;
    $$;

    CREATE TRIGGER ia_analises_imutaveis
      BEFORE UPDATE OR DELETE ON auditoria_contagem_ia_analises
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_ia_analise();
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TRIGGER IF EXISTS ia_analises_imutaveis ON auditoria_contagem_ia_analises;
    DROP FUNCTION IF EXISTS impedir_alteracao_ia_analise();
    DROP TABLE IF EXISTS auditoria_contagem_ia_analises;

    DROP INDEX IF EXISTS evidencias_scan_idx;
    ALTER TABLE auditoria_evidencias DROP CONSTRAINT IF EXISTS evidencia_vinculo_coerente;
    ALTER TABLE auditoria_evidencias DROP CONSTRAINT IF EXISTS evidencia_escopo_valido;
    ALTER TABLE auditoria_evidencias
      ADD CONSTRAINT evidencia_escopo_valido CHECK (escopo IN ('AUDITORIA','ITEM','JUSTIFICATIVA'));
    ALTER TABLE auditoria_evidencias
      ADD CONSTRAINT evidencia_vinculo_coerente CHECK (
        (escopo = 'AUDITORIA'    AND item_resultado_id IS NULL     AND justificativa_id IS NULL) OR
        (escopo = 'ITEM'         AND item_resultado_id IS NOT NULL AND justificativa_id IS NULL) OR
        (escopo = 'JUSTIFICATIVA' AND item_resultado_id IS NOT NULL AND justificativa_id IS NOT NULL)
      );
    ALTER TABLE auditoria_evidencias DROP COLUMN IF EXISTS scan_id;
  `);
}
