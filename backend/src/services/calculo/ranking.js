/**
 * Ranking da equipe — função pura (Fase 9, seção 31).
 *
 * A seção pede explicitamente para não ordenar só por velocidade. A resposta
 * aqui é um índice ponderado com QUALIDADE valendo mais que PRODUTIVIDADE —
 * os pesos abaixo são a materialização direta dessa exigência, não um número
 * arbitrário:
 *
 *   Qualidade ............. 40%  (acuracidade de SKU + aprovação de primeira)
 *   Pontualidade .......... 25%  (fração de auditorias do período sem atraso)
 *   Aprovação de evidências 15%  (quando a pessoa envia evidência — GESTOR/GESTOR_LOJA)
 *   Produtividade ......... 20%  ("eficiência" normalizada contra a própria equipe)
 *
 * Isso soma os pedidos de "Qualidade + Cumprimento de prazo + Qualidade das
 * evidências + Eficiência" da seção 31 num só número, deixando precisão de
 * fora por não ter, ainda, uma métrica real no sistema (não inventada para
 * preencher a fórmula). Complexidade da auditoria passou a existir na Fase 9
 * (`calculo/complexidade.js`), mas deliberadamente NÃO entrou aqui: os pesos
 * acima já foram calibrados e testados como um conjunto, e normalizar
 * "produtividade" por complexidade mudaria o que cada peso realmente mede —
 * candidato a uma revisão própria do ranking, não um acréscimo de linha.
 *
 * Componente ausente (`null`, sem dado no período) NÃO vira zero — os pesos
 * dos componentes presentes são renormalizados para somar 100%, para que
 * "sem dado" não puna quem simplesmente não teve a chance de gerar aquele
 * número no período (ex.: um auditor sem nenhuma evidência avaliada ainda).
 */

export const PESOS_RANKING = Object.freeze({
  qualidade: 0.40,
  pontualidade: 0.25,
  evidencias: 0.15,
  produtividade: 0.20,
});

/**
 * Produtividade não tem um teto natural (itens/hora pode ser qualquer
 * número) — por isso é normalizada contra o MAIOR valor observado na própria
 * equipe no mesmo período, virando 0-100 como os outros três componentes.
 * Consequência assumida: é uma régua relativa ao grupo, não absoluta — muda
 * se a composição da equipe mudar. Documentado aqui para quem for comparar
 * o número entre períodos com equipes diferentes.
 */
function normalizarProdutividade(linhas) {
  const valores = linhas
    .map((l) => l.resumo.produtividade.itens_por_hora)
    .filter((v) => v !== null && v !== undefined && v > 0);
  const maximo = valores.length ? Math.max(...valores) : null;

  return linhas.map((l) => {
    const v = l.resumo.produtividade.itens_por_hora;
    if (!maximo || v === null || v === undefined) return null;
    return (v / maximo) * 100;
  });
}

function pontualidade(resumo) {
  if (!resumo.auditorias.total) return null;
  return ((resumo.auditorias.total - resumo.auditorias.atrasadas) / resumo.auditorias.total) * 100;
}

/**
 * Calcula o índice de cada linha e devolve a lista ordenada (maior primeiro),
 * com `indice_ranking` (0-100 ou `null` sem nenhum componente disponível) e
 * `posicao` (1-based; empates e ausências ficam no fim, sem posição).
 */
export function calcularRanking(linhas) {
  const produtividadeNormalizada = normalizarProdutividade(linhas);

  const comIndice = linhas.map((linha, i) => {
    const componentes = [
      { peso: PESOS_RANKING.qualidade, valor: linha.resumo.qualidade },
      { peso: PESOS_RANKING.pontualidade, valor: pontualidade(linha.resumo) },
      { peso: PESOS_RANKING.evidencias, valor: linha.resumo.evidencias.taxa_aprovacao === null
        ? null : linha.resumo.evidencias.taxa_aprovacao * 100 },
      { peso: PESOS_RANKING.produtividade, valor: produtividadeNormalizada[i] },
    ].filter((c) => c.valor !== null && c.valor !== undefined);

    if (!componentes.length) return { ...linha, indice_ranking: null };

    const pesoTotal = componentes.reduce((s, c) => s + c.peso, 0);
    const indice = componentes.reduce((s, c) => s + (c.valor * c.peso), 0) / pesoTotal;

    return { ...linha, indice_ranking: indice };
  });

  const ordenado = [...comIndice].sort((a, b) => {
    if (a.indice_ranking === null) return 1;
    if (b.indice_ranking === null) return -1;
    return b.indice_ranking - a.indice_ranking;
  });

  let posicao = 0;
  return ordenado.map((linha) => {
    if (linha.indice_ranking === null) return { ...linha, posicao: null };
    posicao += 1;
    return { ...linha, posicao };
  });
}

export default { PESOS_RANKING, calcularRanking };
