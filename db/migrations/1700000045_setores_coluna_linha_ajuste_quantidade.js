/**
 * Setores livres e recontagem por edição (decisões do usuário em 03/11/2026).
 *
 * - `auditoria_areas.linha`: o setor é a COLUNA (o nome é o número dela) e a
 *   linha é opcional. As duas saem no mapeamento Excel gerado ao finalizar.
 * - `auditoria_ajustes_quantidade`: a recontagem deixa de ser uma nova rodada
 *   de bipagem e vira a edição da quantidade de um SKU na tela de
 *   divergências. Cada edição é uma linha nova (a anterior fica de prova); a
 *   que vale é a mais recente. As leituras originais nunca mudam.
 * - `auditoria_itens_resultado.quantidade_ajustada`: o valor editado que o
 *   cálculo usou, para a tela marcar a linha como "editada". `quantidade_final`
 *   continua sendo o número que vale.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE auditoria_areas
      ADD COLUMN IF NOT EXISTS linha VARCHAR(20);

    CREATE TABLE IF NOT EXISTS auditoria_ajustes_quantidade (
      id                  BIGSERIAL PRIMARY KEY,
      auditoria_id        BIGINT        NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      produto_id          BIGINT        NOT NULL REFERENCES produtos(id),
      quantidade_anterior NUMERIC(18,4),
      quantidade_nova     NUMERIC(18,4) NOT NULL,
      motivo              TEXT,
      usuario_id          BIGINT        NOT NULL REFERENCES usuarios(id),
      created_at          TIMESTAMPTZ   NOT NULL DEFAULT now(),
      CONSTRAINT ajuste_quantidade_nao_negativa CHECK (quantidade_nova >= 0)
    );
    CREATE INDEX IF NOT EXISTS ajustes_quantidade_produto_idx
      ON auditoria_ajustes_quantidade (auditoria_id, produto_id, id DESC);

    ALTER TABLE auditoria_itens_resultado
      ADD COLUMN IF NOT EXISTS quantidade_ajustada NUMERIC(18,4);
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE auditoria_itens_resultado DROP COLUMN IF EXISTS quantidade_ajustada;
    DROP TABLE IF EXISTS auditoria_ajustes_quantidade;
    ALTER TABLE auditoria_areas DROP COLUMN IF EXISTS linha;
  `);
}
