/**
 * Pausa pessoal do auditor (decisão do usuário, 29/10/2026).
 *
 * "Pausar" na contagem passou a pausar SÓ quem tocou (antes pausava a
 * auditoria inteira e travava o envio dos outros aparelhos). Pausar a
 * auditoria toda ficou com o Gestor. A pausa pessoal fica gravada no servidor
 * — vale em qualquer aparelho e depois de recarregar — e o tempo pausado é
 * descontado do tempo do auditor em "Meu Desempenho" (a jornada lê o mesmo
 * par de eventos CONTAGEM_PAUSADA/RETOMADA da trilha; ver `pausaPessoalService`).
 *
 * Só uma pausa ABERTA por auditor em cada auditoria.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE auditoria_pausas_pessoais (
      id            BIGSERIAL PRIMARY KEY,
      auditoria_id  BIGINT      NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      usuario_id    BIGINT      NOT NULL REFERENCES usuarios(id),
      iniciada_em   TIMESTAMPTZ NOT NULL DEFAULT now(),
      encerrada_em  TIMESTAMPTZ,
      CONSTRAINT pausa_pessoal_intervalo_valido
        CHECK (encerrada_em IS NULL OR encerrada_em >= iniciada_em)
    );

    CREATE UNIQUE INDEX pausa_pessoal_aberta_uk
      ON auditoria_pausas_pessoais (auditoria_id, usuario_id) WHERE encerrada_em IS NULL;
    CREATE INDEX pausa_pessoal_usuario_idx
      ON auditoria_pausas_pessoais (usuario_id, iniciada_em);
  `);
}

export async function down(pgm) {
  pgm.sql('DROP TABLE IF EXISTS auditoria_pausas_pessoais;');
}
