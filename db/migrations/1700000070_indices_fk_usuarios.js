/**
 * Índices nas FKs de auditoria (created_by, updated_by, deleted_by) para `usuarios` das duas tabelas
 * grandes do catálogo: `produtos` (~756 mil linhas) e `produtos_codigos_barras` (~650 mil).
 *
 * Por quê: excluir um usuário faz o Postgres checar, em cada FK que aponta para ele, se ainda há
 * linha referenciando (`SELECT 1 FROM ONLY t WHERE col = $1 FOR KEY SHARE`). Sem índice na coluna
 * referenciadora isso é uma varredura sequencial por FK: 5 varreduras (100 a 190 ms cada, ~760 ms por
 * usuário) e, no teardown dos testes, que apaga dezenas de usuários numa transação só, estourava o
 * statement timeout de 30 s.
 *
 * Índices parciais (`WHERE col IS NOT NULL`): a checagem de FK só pergunta por um id (nunca NULL), o
 * planner usa o parcial e ele fica minúsculo onde a coluna quase sempre é NULL (`deleted_by`,
 * `updated_by`). Mesma coluna como primeira chave, como a regra do teste exige.
 *
 * Deploy: `CREATE INDEX CONCURRENTLY` não bloqueia INSERT/UPDATE/DELETE (só espera transações
 * antigas terminarem), mas não roda dentro de transação: por isso `noTransaction()`. Se uma criação
 * falhar no meio, sobra um índice INVÁLIDO com o nome final; o `up` apaga antes de recriar, então
 * rodar de novo é seguro. Aditiva e sem reescrita de dado; `down` apaga os índices (IF EXISTS).
 */

export const shorthands = undefined;

const INDICES = [
  ['produtos', 'created_by'],
  ['produtos', 'updated_by'],
  ['produtos', 'deleted_by'],
  ['produtos_codigos_barras', 'created_by'],
  ['produtos_codigos_barras', 'updated_by'],
].map(([tabela, coluna]) => ({ tabela, coluna, nome: `idx_${tabela}_${coluna}` }));

export async function up(pgm) {
  pgm.noTransaction();
  for (const { tabela, coluna, nome } of INDICES) {
    pgm.dropIndex(tabela, coluna, { name: nome, ifExists: true, concurrently: true });
    pgm.createIndex(tabela, coluna, {
      name: nome,
      ifNotExists: true,
      concurrently: true,
      where: `${coluna} IS NOT NULL`,
    });
  }
}

export async function down(pgm) {
  pgm.noTransaction();
  for (const { tabela, coluna, nome } of [...INDICES].reverse()) {
    pgm.dropIndex(tabela, coluna, { name: nome, ifExists: true, concurrently: true });
  }
}
