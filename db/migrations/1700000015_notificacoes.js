/**
 * Notificações de auditoria pendente (Fase 8+, backlog sem seção de origem).
 *
 * Mesmo papel que `auditoria_erp_sincronizacoes` cumpre para a integração ERP:
 * uma linha por ENVIO (não por condição detectada), sucesso ou falha. É essa
 * trilha que permite ao poller não reenviar o mesmo aviso a cada ciclo — antes
 * de enviar, ele pergunta "já mandei este tipo de aviso para este destinatário
 * nesta auditoria dentro da janela de repetição?" em vez de reagir só ao
 * estado atual, que não tem memória de quando foi avisado da última vez.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE auditoria_notificacoes (
      id                       BIGSERIAL PRIMARY KEY,
      auditoria_id             BIGINT      NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      tipo                     VARCHAR(30) NOT NULL,
      canal                    VARCHAR(10) NOT NULL DEFAULT 'EMAIL',
      destinatario_usuario_id  BIGINT      NOT NULL REFERENCES usuarios(id),
      destinatario_email       VARCHAR(255) NOT NULL,
      status                   VARCHAR(15) NOT NULL DEFAULT 'ENVIADA',
      mensagem_erro            TEXT,
      enviada_em               TIMESTAMPTZ NOT NULL DEFAULT now(),

      CONSTRAINT notificacao_tipo_valido CHECK (tipo IN (
        'AGENDADA_VENCIDA', 'CONTAGEM_PARADA', 'APROVACAO_PENDENTE', 'JUSTIFICATIVA_PENDENTE'
      )),
      CONSTRAINT notificacao_canal_valido CHECK (canal IN ('EMAIL')),
      CONSTRAINT notificacao_status_valido CHECK (status IN ('ENVIADA', 'FALHOU'))
    );

    -- O que o poller consulta a cada candidato: "qual foi o último envio deste
    -- tipo, para este destinatário, nesta auditoria?" — cobre tanto a listagem
    -- por auditoria (histórico) quanto o cálculo de cooldown.
    CREATE INDEX notificacoes_cooldown_idx
      ON auditoria_notificacoes (auditoria_id, tipo, destinatario_usuario_id, enviada_em DESC);
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS auditoria_notificacoes;
  `);
}
