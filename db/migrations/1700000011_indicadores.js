/**
 * Indicadores executivos, rankings e reincidência (Fase 6).
 *
 * A peça central é `mv_divergencias_confirmadas`: uma materialized view que
 * pré-junta e pré-filtra a parte cara de qualquer pergunta "entre auditorias"
 * — item de resultado × auditoria × loja, só os classificados como
 * divergência confirmada (FALTA/SOBRA/NAO_LOCALIZADO), só de auditorias
 * FINALIZADA. Ranking de produtos e reincidência (RN-26) leem daqui; ranking
 * de lojas e evolução de acuracidade leem direto de `auditoria_indicadores`
 * (uma linha por auditoria já é pequeno, não precisa de view própria).
 *
 * Não existe job de atualização periódico nesta fase — não há infraestrutura
 * de cron no projeto ainda (ver docs/09, decisões da Fase 6). A view é
 * atualizada (`REFRESH ... CONCURRENTLY`) ao final de todo encerramento de
 * auditoria, e por um endpoint manual para quem precisa forçar antes disso.
 * `CONCURRENTLY` exige o índice único abaixo — sem ele o refresh trava
 * leitura, o que não serve para um dashboard consultado o tempo todo.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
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

    -- Exigido por REFRESH ... CONCURRENTLY.
    CREATE UNIQUE INDEX mv_divergencias_confirmadas_item_uk
      ON mv_divergencias_confirmadas (item_resultado_id);

    -- RN-26: "produto reincidente na MESMA LOJA, dentro de uma janela de
    -- meses" — é exatamente (produto_id, loja_id, finalizada_em).
    CREATE INDEX mv_divergencias_produto_loja_idx
      ON mv_divergencias_confirmadas (produto_id, loja_id, finalizada_em DESC);
    -- Ranking de produtos em rede inteira (sem recorte de loja).
    CREATE INDEX mv_divergencias_produto_idx
      ON mv_divergencias_confirmadas (produto_id, finalizada_em DESC);
    -- Filtros do dashboard executivo (regional/marca/uf/período).
    CREATE INDEX mv_divergencias_regional_idx
      ON mv_divergencias_confirmadas (regional_id, finalizada_em DESC);
    CREATE INDEX mv_divergencias_marca_idx
      ON mv_divergencias_confirmadas (marca_id, finalizada_em DESC);
    CREATE INDEX mv_divergencias_estado_idx
      ON mv_divergencias_confirmadas (estado, finalizada_em DESC);
    CREATE INDEX mv_divergencias_classificacao_idx
      ON mv_divergencias_confirmadas (classificacao, finalizada_em DESC);

    -- Distribuição por criticidade (dashboard) olha TODO item apurado, não só
    -- divergência confirmada — um índice parcial direto na tabela-fonte,
    -- sem precisar da view.
    CREATE INDEX resultado_criticidade_idx
      ON auditoria_itens_resultado (criticidade_codigo)
      WHERE criticidade_codigo IS NOT NULL;

    -- Distribuição por motivo (dashboard) e o relatório final agregam
    -- justificativas aprovadas cruzando com o motivo — sem índice hoje.
    CREATE INDEX justificativas_motivo_aprovada_idx
      ON auditoria_justificativas (motivo_id) WHERE status = 'APROVADA';

    -- Ranking de lojas e evolução por loja leem auditoria_indicadores
    -- filtrando por período — sem índice na única coluna de data que a
    -- tabela tem hoje (calculado_em já cobre "mais recentes primeiro", mas
    -- não por loja). auditorias já tem loja_id + finalizada_em indexados
    -- (Fase 2), então o join por ali é suficiente; nada novo necessário em
    -- auditoria_indicadores além do que a Fase 5 já criou (PK = auditoria_id).
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP INDEX IF EXISTS justificativas_motivo_aprovada_idx;
    DROP INDEX IF EXISTS resultado_criticidade_idx;
    DROP MATERIALIZED VIEW IF EXISTS mv_divergencias_confirmadas;
  `);
}
