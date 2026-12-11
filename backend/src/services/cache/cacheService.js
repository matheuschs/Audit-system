import permissaoService from '../auth/permissaoService.js';
import cacheDriver from './cacheDriver.js';

/**
 * Cache genérico de leitura (Fase 8+, seção 52) — hoje só os dashboards de
 * rede usam (`services/indicadores/*`), mas o contrato não é específico a
 * eles.
 *
 * `obterOuCarregar` nunca deixa uma falha do driver quebrar quem chamou: os
 * dois drivers (`memoryDriver`, `redisDriver`) já engolem os próprios erros
 * e resolvem `null`/no-op, então "cache indisponível" e "cache miss" são
 * indistinguíveis por design — o pior caso é sempre "foi ao Postgres mesmo
 * assim", nunca um dashboard fora do ar por causa do cache.
 */
export async function obterOuCarregar(chave, ttlSegundos, carregar) {
  const guardado = await cacheDriver.get(chave);
  if (guardado !== null) return JSON.parse(guardado);

  const valor = await carregar();
  await cacheDriver.set(chave, JSON.stringify(valor), ttlSegundos);
  return valor;
}

export async function invalidarPrefixo(prefixo) {
  await cacheDriver.delPorPrefixo(prefixo);
}

/**
 * Prefixos de TODA chave de cache que lê o resultado das auditorias (status, apuração, divergências):
 * dashboards/rankings/evolução/histórico de conformidade (`dashboard:`), Central (`central:`) e
 * indicadores (`indicadores:`). Quem criar um cache novo desses usa um destes prefixos.
 */
export const PREFIXOS_DERIVADOS_DE_AUDITORIA = Object.freeze(['dashboard:', 'central:', 'indicadores:']);

/**
 * Ponto único de invalidação dos caches derivados do resultado de uma auditoria. Chamado pelo dono
 * da mudança (máquina de status, apuração, validação manual) — nunca pelos controllers.
 *
 * Com `client` de `withTransaction`, adia para depois do COMMIT: invalidar antes deixaria um leitor
 * recarregar o valor velho e recolocá-lo no cache. Sem transação, invalida na hora. Funciona nos
 * dois drivers: ambos apagam por prefixo (`startsWith` em memória, `SCAN MATCH prefixo*` no Redis).
 */
export async function invalidarDerivadosDeAuditoria(client) {
  const invalidar = () => Promise.allSettled(
    PREFIXOS_DERIVADOS_DE_AUDITORIA.map((p) => invalidarPrefixo(p)),
  );
  if (client?.aposCommit) {
    client.aposCommit('cache:derivados-de-auditoria', invalidar);
    return;
  }
  await invalidar();
}

/**
 * Assinatura estável do escopo de visibilidade (RN-35) de um principal, para
 * compor a chave de cache de qualquer endpoint cujo resultado dependa de
 * `permissaoService.filtroEscopoSql` — sem isso, o cache do dashboard de um
 * Gestor de Auditoria regional poderia devolver o total de outra regional
 * (ou da rede inteira) cacheado por um ADMIN um instante antes. Ordenado de
 * propósito: mesmo escopo sempre produz a mesma chave, independente da
 * ordem dos vínculos no token.
 */
export function chaveEscopo(principal) {
  const escopo = permissaoService.resolverEscopo(principal);
  if (escopo.global) return 'G';
  if (escopo.vazio) return 'V';
  return `L${[...escopo.lojaIds].sort().join(',')}|R${[...escopo.regionalIds].sort().join(',')}`;
}

export default { obterOuCarregar, invalidarPrefixo, invalidarDerivadosDeAuditoria, chaveEscopo };
