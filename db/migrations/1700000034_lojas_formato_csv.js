/**
 * Marcador de uma migration que JÁ FOI EXECUTADA no banco de desenvolvimento
 * (19/10/2026) sem que o arquivo entrasse no repositório: ela adicionou colunas
 * soltas em `lojas` (cod_cp, canal, classificacao, grvo, supervisor, lider_responsavel,
 * telefone, email, ...), que nenhum código usa e que estão vazias.
 *
 * O node-pg-migrate exige que a sequência de arquivos bata com a de migrations
 * já executadas; sem este arquivo, nenhuma migration posterior consegue rodar
 * ("Not run migration ... is preceding already run migration ...").
 *
 * Por isso este arquivo existe e não faz nada: em bancos onde ela nunca rodou
 * (produção) é um no-op, e onde rodou as colunas continuam como estão. Se quem
 * criou a migration original trouxer o arquivo verdadeiro, ele substitui este.
 */

export const shorthands = undefined;

export async function up() {
  // intencionalmente vazio
}

export async function down() {
  // intencionalmente vazio
}
