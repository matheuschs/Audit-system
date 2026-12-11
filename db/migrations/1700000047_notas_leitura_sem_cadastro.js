/**
 * Produto sem cadastro (decisão do usuário em 04/11/2026): além da foto, o
 * auditor pode escrever uma observação e sugerir o produto certo. A sugestão
 * só vale quando o gestor confirma o vínculo na fila de pendências.
 *
 * Uma nota por leitura: o aparelho reenvia enquanto não tiver a resposta, e o
 * reenvio precisa atualizar a mesma linha.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS auditoria_leitura_notas (
      id                  BIGSERIAL PRIMARY KEY,
      auditoria_id        BIGINT NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      scan_id             BIGINT NOT NULL UNIQUE REFERENCES auditoria_scans(id) ON DELETE CASCADE,
      observacao          TEXT,
      produto_sugerido_id BIGINT REFERENCES produtos(id) ON DELETE SET NULL,
      usuario_id          BIGINT REFERENCES usuarios(id) ON DELETE SET NULL,
      created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS auditoria_leitura_notas_auditoria_idx
      ON auditoria_leitura_notas (auditoria_id);
  `);
}

export async function down(pgm) {
  pgm.sql('DROP TABLE IF EXISTS auditoria_leitura_notas;');
}
