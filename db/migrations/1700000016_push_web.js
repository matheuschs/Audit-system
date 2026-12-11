/**
 * Notificação push web (VAPID) — segundo canal de "auditoria pendente", ao
 * lado do e-mail (migration 1700000015). `push_subscricoes` é o que o
 * navegador devolve de `PushManager.subscribe()`: um endpoint por
 * navegador/dispositivo inscrito, nunca por usuário — a mesma pessoa pode
 * ter uma inscrição no celular e outra no desktop, e as duas recebem.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE push_subscricoes (
      id           BIGSERIAL PRIMARY KEY,
      usuario_id   BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      endpoint     TEXT   NOT NULL UNIQUE,
      chave_p256dh TEXT   NOT NULL,
      chave_auth   TEXT   NOT NULL,
      user_agent   VARCHAR(255),
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE INDEX push_subscricoes_usuario_idx ON push_subscricoes (usuario_id);

    -- 'destinatario_email' de auditoria_notificacoes vira identificador de
    -- QUEM foi avisado, não mais garantia de COMO — uma linha canal=PUSH não
    -- envia e-mail nenhum, mas continua guardando o e-mail do destinatário
    -- porque é o identificador humano que já existe em todo o resto do
    -- sistema (não vale criar uma segunda forma de nomear a mesma pessoa).
    ALTER TABLE auditoria_notificacoes DROP CONSTRAINT notificacao_canal_valido;
    ALTER TABLE auditoria_notificacoes
      ADD CONSTRAINT notificacao_canal_valido CHECK (canal IN ('EMAIL', 'PUSH'));
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE auditoria_notificacoes DROP CONSTRAINT notificacao_canal_valido;
    ALTER TABLE auditoria_notificacoes
      ADD CONSTRAINT notificacao_canal_valido CHECK (canal IN ('EMAIL'));
    DROP TABLE IF EXISTS push_subscricoes;
  `);
}
