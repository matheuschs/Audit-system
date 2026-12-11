/**
 * Regionais que aparecem no filtro da Conformidade, tiradas das próprias
 * lojas que a tela já recebeu (`GET /nao-conformidades/lojas`, que respeita o
 * escopo de quem pede). Não depende de `GET /regionais`, que exige
 * `regional.listar` — permissão que a Diretoria não tem (403).
 *
 * @param {Array<{loja?: {regional?: string|null}}>} lojas
 * @returns {Array<{nome: string}>} nomes únicos, em ordem alfabética
 */
export function regionaisDasLojas(lojas) {
  const nomes = new Set();
  for (const x of lojas ?? []) {
    const nome = x?.loja?.regional;
    if (nome) nomes.add(nome);
  }
  return [...nomes]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'))
    .map((nome) => ({ nome }));
}
