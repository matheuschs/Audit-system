/**
 * Score de risco do produto (Fase 8+, seção 29) — a primeira peça da
 * evolução pós-piloto a entrar.
 *
 * `mv_divergencias_confirmadas` (Fase 6) precisa de mais uma coluna:
 * `divergencia_quantidade`, para o score ter uma dimensão de "quantidade
 * divergente" separada de "valor financeiro" — um item de custo baixo que
 * falta aos montes é um problema operacional diferente de um item caro que
 * falta pouco, mesmo quando o valor em R$ dá parecido.
 *
 * Não existe `CREATE OR REPLACE MATERIALIZED VIEW` no PostgreSQL — a view
 * precisa ser recriada inteira, e os índices junto com ela. O `up()` abaixo
 * repete a definição completa da Fase 6 (docs/09) mais a coluna nova, em vez
 * de só um `ALTER`, porque não existe atalho menor para isto.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    DROP MATERIALIZED VIEW mv_divergencias_confirmadas;

    CREATE MATERIALIZED VIEW mv_divergencias_confirmadas AS
    SELECT
      r.id                     AS item_resultado_id,
      a.id                     AS auditoria_id,
      a.loja_id,
      l.regional_id,
      l.marca_id,
      l.estado,
      r.produto_id,
      r.classificacao,
      r.criticidade_codigo,
      r.valor_divergencia_custo,
      r.valor_divergencia_venda,
      r.divergencia_quantidade,
      a.finalizada_em
    FROM auditoria_itens_resultado r
    JOIN auditorias a ON a.id = r.auditoria_id
    JOIN lojas l ON l.id = a.loja_id
    WHERE a.status = 'FINALIZADA'
      AND r.classificacao IN ('FALTA', 'SOBRA', 'NAO_LOCALIZADO');

    CREATE UNIQUE INDEX mv_divergencias_confirmadas_item_uk
      ON mv_divergencias_confirmadas (item_resultado_id);
    CREATE INDEX mv_divergencias_produto_loja_idx
      ON mv_divergencias_confirmadas (produto_id, loja_id, finalizada_em DESC);
    CREATE INDEX mv_divergencias_produto_idx
      ON mv_divergencias_confirmadas (produto_id, finalizada_em DESC);
    CREATE INDEX mv_divergencias_regional_idx
      ON mv_divergencias_confirmadas (regional_id, finalizada_em DESC);
    CREATE INDEX mv_divergencias_marca_idx
      ON mv_divergencias_confirmadas (marca_id, finalizada_em DESC);
    CREATE INDEX mv_divergencias_estado_idx
      ON mv_divergencias_confirmadas (estado, finalizada_em DESC);
    CREATE INDEX mv_divergencias_classificacao_idx
      ON mv_divergencias_confirmadas (classificacao, finalizada_em DESC);
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP MATERIALIZED VIEW mv_divergencias_confirmadas;

    CREATE MATERIALIZED VIEW mv_divergencias_confirmadas AS
    SELECT
      r.id                     AS item_resultado_id,
      a.id                     AS auditoria_id,
      a.loja_id,
      l.regional_id,
      l.marca_id,
      l.estado,
      r.produto_id,
      r.classificacao,
      r.criticidade_codigo,
      r.valor_divergencia_custo,
      r.valor_divergencia_venda,
      a.finalizada_em
    FROM auditoria_itens_resultado r
    JOIN auditorias a ON a.id = r.auditoria_id
    JOIN lojas l ON l.id = a.loja_id
    WHERE a.status = 'FINALIZADA'
      AND r.classificacao IN ('FALTA', 'SOBRA', 'NAO_LOCALIZADO');

    CREATE UNIQUE INDEX mv_divergencias_confirmadas_item_uk
      ON mv_divergencias_confirmadas (item_resultado_id);
    CREATE INDEX mv_divergencias_produto_loja_idx
      ON mv_divergencias_confirmadas (produto_id, loja_id, finalizada_em DESC);
    CREATE INDEX mv_divergencias_produto_idx
      ON mv_divergencias_confirmadas (produto_id, finalizada_em DESC);
    CREATE INDEX mv_divergencias_regional_idx
      ON mv_divergencias_confirmadas (regional_id, finalizada_em DESC);
    CREATE INDEX mv_divergencias_marca_idx
      ON mv_divergencias_confirmadas (marca_id, finalizada_em DESC);
    CREATE INDEX mv_divergencias_estado_idx
      ON mv_divergencias_confirmadas (estado, finalizada_em DESC);
    CREATE INDEX mv_divergencias_classificacao_idx
      ON mv_divergencias_confirmadas (classificacao, finalizada_em DESC);
  `);
}
