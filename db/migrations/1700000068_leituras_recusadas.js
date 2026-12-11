/**
 * Leituras recusadas pelo aparelho (08/12/2026, RN-70).
 *
 * Quando o servidor recusa em definitivo uma leitura da fila do aparelho (setor apagado enquanto
 * estava sem rede, contagem fechada, setor concluído), ela não pode morrer só no aparelho. O
 * aparelho a sobe para esta tabela e o Gestor da auditoria resolve: vincula a um setor existente
 * (vira leitura normal) ou descarta com motivo. Enquanto houver ABERTA, a auditoria não finaliza.
 *
 * `auditoria_scans` continua imutável: nada aqui a altera. `area_id` é SET NULL porque o setor
 * pode ter sido apagado (RN-64); `area_nome` guarda o que o aparelho sabia dele.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS auditoria_leituras_recusadas (
      id                 BIGSERIAL PRIMARY KEY,
      auditoria_id       BIGINT NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      client_uuid        UUID   NOT NULL,
      area_id            BIGINT REFERENCES auditoria_areas(id) ON DELETE SET NULL,
      area_nome          VARCHAR(160),
      codigo_lido        VARCHAR(60) NOT NULL,
      quantidade         NUMERIC(18,4) NOT NULL DEFAULT 1,
      tipo_entrada       VARCHAR(12) NOT NULL DEFAULT 'SCANNER',
      lido_em            TIMESTAMPTZ NOT NULL,
      usuario_id         BIGINT NOT NULL REFERENCES usuarios(id),
      dispositivo_id     VARCHAR(64),
      motivo_recusa      VARCHAR(40) NOT NULL,
      mensagem_recusa    TEXT,
      estado             VARCHAR(12) NOT NULL DEFAULT 'ABERTA',
      resolvido_por      BIGINT REFERENCES usuarios(id),
      resolvido_em       TIMESTAMPTZ,
      resolucao_area_id  BIGINT REFERENCES auditoria_areas(id) ON DELETE SET NULL,
      scan_id            BIGINT REFERENCES auditoria_scans(id) ON DELETE SET NULL,
      resolucao_motivo   TEXT,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT leitura_recusada_uuid_unico UNIQUE (auditoria_id, client_uuid),
      CONSTRAINT leitura_recusada_estado_valido
        CHECK (estado IN ('ABERTA','RESOLVIDA','DESCARTADA')),
      CONSTRAINT leitura_recusada_qtd_positiva CHECK (quantidade > 0),
      CONSTRAINT leitura_recusada_resolucao_coerente CHECK (
        (estado = 'ABERTA') = (resolvido_em IS NULL)
        AND (estado = 'ABERTA') = (resolvido_por IS NULL)
      ),
      CONSTRAINT leitura_recusada_descarte_com_motivo CHECK (
        estado <> 'DESCARTADA' OR char_length(btrim(COALESCE(resolucao_motivo, ''))) >= 10
      )
    );
    CREATE INDEX IF NOT EXISTS leituras_recusadas_auditoria_estado_idx
      ON auditoria_leituras_recusadas (auditoria_id, estado);
  `);
}

export async function down(pgm) {
  pgm.sql('DROP TABLE IF EXISTS auditoria_leituras_recusadas;');
}
