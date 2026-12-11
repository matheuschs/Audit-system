/**
 * Conformidade por UNIDADES (01/12/2026, RN-23).
 *
 * A acuracidade deixa de contar SKUs (cada produto = 1) e passa a pesar pela quantidade:
 *
 *   acuracidade_sku = Σ min(contado, saldo) ÷ Σ max(contado, saldo) × 100
 *
 * A coluna mantém o nome `acuracidade_sku` (todo o sistema a lê); muda o que ela mede. Duas
 * colunas novas guardam a conta: `unidades_corretas` (Σ min) e `unidades_base` (Σ max). A base é
 * também o PESO das médias entre auditorias (antes, `total_skus`).
 *
 * As auditorias já finalizadas são recalculadas aqui, a partir dos itens congelados
 * (`auditoria_itens_resultado`). A tabela de indicadores é imutável depois do encerramento, então
 * o gatilho é desligado só durante esta atualização e religado em seguida.
 *
 * Sem unidade nenhuma dos dois lados (tudo 0 contra 0) a auditoria é 100%; sem itens, fica como
 * estava. Não reversível: o valor antigo (por SKU) pode ser refeito com skus_conformes / total_skus.
 */
export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE auditoria_indicadores
      ADD COLUMN IF NOT EXISTS unidades_corretas NUMERIC(18,4),
      ADD COLUMN IF NOT EXISTS unidades_base NUMERIC(18,4);

    ALTER TABLE auditoria_indicadores DISABLE TRIGGER indicadores_imutaveis_pos_encerramento;

    UPDATE auditoria_indicadores i
       SET unidades_corretas = s.corretas,
           unidades_base = s.base,
           acuracidade_sku = CASE
             WHEN s.base > 0 THEN round(s.corretas / s.base * 100, 4)
             WHEN i.total_skus > 0 THEN 100
             ELSE i.acuracidade_sku
           END
      FROM (
        SELECT auditoria_id,
               sum(LEAST(COALESCE(quantidade_final, 0), COALESCE(quantidade_teorica_ajustada, 0))) AS corretas,
               sum(GREATEST(COALESCE(quantidade_final, 0), COALESCE(quantidade_teorica_ajustada, 0))) AS base
          FROM auditoria_itens_resultado
         GROUP BY auditoria_id
      ) s
     WHERE s.auditoria_id = i.auditoria_id;

    ALTER TABLE auditoria_indicadores ENABLE TRIGGER indicadores_imutaveis_pos_encerramento;
  `);
}

export async function down() {
  // Sem volta: o valor antigo se refaz com skus_conformes / total_skus.
}
