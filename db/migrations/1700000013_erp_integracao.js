/**
 * Integração ERP (Fase 8+, seções 7 e 38) — saldo por API e movimentações em
 * tempo real.
 *
 * `auditoria_erp_sincronizacoes` é o mesmo papel que `auditoria_importacoes`
 * cumpre para o arquivo: uma linha por tentativa, com o que entrou e o que
 * falhou. Sem ela, uma sincronização automática que falhasse silenciosamente
 * não deixaria rastro nenhum — e é exatamente o tipo de falha que só aparece
 * quando alguém já precisa da prova.
 *
 * `cursor_externo` é o que permite ao poller de movimentações pedir só o que
 * é novo (RN de "tempo real" não é sondar tudo de novo a cada ciclo) — guarda
 * o `ocorrido_em` mais recente já processado, não um ID de página específico
 * de um ERP, porque o driver é plugável e não se pode assumir paginação igual
 * para todos.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE auditoria_erp_sincronizacoes (
      id                BIGSERIAL PRIMARY KEY,
      auditoria_id      BIGINT NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      tipo              VARCHAR(15) NOT NULL,
      status            VARCHAR(15) NOT NULL DEFAULT 'EXECUTANDO',
      iniciada_em       TIMESTAMPTZ NOT NULL DEFAULT now(),
      finalizada_em     TIMESTAMPTZ,
      itens_recebidos   INTEGER,
      itens_processados INTEGER,
      itens_ignorados   INTEGER,
      cursor_externo    VARCHAR(60),
      mensagem_erro     TEXT,
      snapshot_id       BIGINT REFERENCES auditoria_snapshots(id) ON DELETE SET NULL,
      iniciada_por      BIGINT REFERENCES usuarios(id),
      CONSTRAINT erp_sinc_tipo_valido CHECK (tipo IN ('SALDO','MOVIMENTACAO')),
      CONSTRAINT erp_sinc_status_valido CHECK (status IN ('EXECUTANDO','CONCLUIDA','FALHOU'))
    );

    CREATE INDEX erp_sincronizacoes_auditoria_idx
      ON auditoria_erp_sincronizacoes (auditoria_id, tipo, iniciada_em DESC);

    -- Idempotência do poller: o mesmo evento do ERP entregue duas vezes
    -- (reconexão, reentrega de fila) não pode virar duas movimentações.
    ALTER TABLE auditoria_movimentacoes ADD COLUMN id_externo VARCHAR(80);

    CREATE UNIQUE INDEX movimentacoes_erp_id_externo_uk
      ON auditoria_movimentacoes (auditoria_id, id_externo) WHERE id_externo IS NOT NULL;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP INDEX IF EXISTS movimentacoes_erp_id_externo_uk;
    ALTER TABLE auditoria_movimentacoes DROP COLUMN IF EXISTS id_externo;
    DROP TABLE IF EXISTS auditoria_erp_sincronizacoes;
  `);
}
