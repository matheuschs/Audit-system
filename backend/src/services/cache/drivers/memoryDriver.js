/**
 * Driver padrão (`CACHE_DRIVER=memory`) — um `Map` por processo, com TTL por
 * entrada. Mesmo padrão já usado em `configService.js` (Map + `expiraEm`),
 * generalizado com prefixo para permitir invalidar um grupo de chaves de
 * uma vez (`dashboard:*` inteiro, por exemplo), que `configService` não
 * precisa porque só tem uma "gaveta" de cache.
 *
 * Não é compartilhado entre réplicas do backend nem sobrevive a um restart
 * — para isso existe o driver `redis`. Mas já entrega o ganho real (menos
 * carga no Postgres a cada reload do dashboard) sem exigir infraestrutura
 * nenhuma, e é o que os testes deste projeto exercitam de verdade.
 */

const armazenamento = new Map();

async function get(chave) {
  const item = armazenamento.get(chave);
  if (!item) return null;
  if (item.expiraEm <= Date.now()) {
    armazenamento.delete(chave);
    return null;
  }
  return item.valor;
}

async function set(chave, valor, ttlSegundos) {
  armazenamento.set(chave, { valor, expiraEm: Date.now() + ttlSegundos * 1000 });
}

async function del(chave) {
  armazenamento.delete(chave);
}

async function delPorPrefixo(prefixo) {
  for (const chave of armazenamento.keys()) {
    if (chave.startsWith(prefixo)) armazenamento.delete(chave);
  }
}

export default { nome: 'memory', get, set, del, delPorPrefixo };
