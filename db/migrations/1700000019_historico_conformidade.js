/**
 * Histórico de conformidade por loja — suporte de índice.
 *
 * A tela agrega a conformidade de uma loja POR ANO e POR CATEGORIA DE
 * PRODUTO. A agregação anual sai de `auditoria_indicadores` (uma linha por
 * auditoria — já é pequeno, o índice de `auditorias (loja_id, ...)` da Fase 2
 * basta). A por categoria é a cara: precisa varrer os ITENS de todas as
 * auditorias finalizadas da loja, e uma loja com anos de histórico pode somar
 * milhões de linhas em `auditoria_itens_resultado`.
 *
 * Os índices existentes não cobrem essa varredura:
 *   · `resultado_classificacao_idx (auditoria_id, classificacao)` acha as
 *     linhas, mas não tem `produto_id` — e sem ele não dá para chegar na
 *     categoria sem ir ao heap linha a linha.
 *   · `auditoria_itens_resultado_auditoria_id_produto_id_key (auditoria_id,
 *     produto_id)` tem os dois, mas não a classificação nem o valor, então a
 *     agregação também cairia no heap.
 *
 * Daí o índice de cobertura abaixo: com `produto_id`, `classificacao` e
 * `valor_divergencia_custo` no INCLUDE, o PostgreSQL resolve a agregação por
 * *index-only scan* e só toca `produtos` (95 mil linhas, hash join único)
 * para traduzir produto → categoria. É a diferença entre ler o índice e
 * buscar milhões de tuplas no heap.
 *
 * O custo é espaço: o índice repete três colunas por item apurado. É
 * deliberado — a alternativa seria materializar uma tabela de agregado por
 * loja/ano/categoria, que introduziria um segundo lugar onde a verdade mora
 * e precisaria ser invalidado a cada encerramento e a cada reabertura.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE INDEX resultado_historico_categoria_idx
      ON auditoria_itens_resultado (auditoria_id)
      INCLUDE (produto_id, classificacao, valor_divergencia_custo);
  `);
}

export async function down(pgm) {
  pgm.sql('DROP INDEX IF EXISTS resultado_historico_categoria_idx;');
}
