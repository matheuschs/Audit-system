import env from '../../config/env.js';

/**
 * Cache em memória (POR PROCESSO) do resultado da revalidação do access token — ver
 * `sessaoService.js`. Sem dependências, para os repositórios que escrevem o estado do usuário
 * poderem invalidá-lo sem ciclo de import.
 */

export const TTL_MS = env.SESSAO_REVALIDACAO_TTL_SEGUNDOS * 1000;
const LIMITE_ENTRADAS = 5000;

/**
 * chave → { promessa, estado, ate, usuarioId }. Enquanto a carga está em voo, `ate` é Infinity e
 * `promessa` é compartilhada por quem pedir a mesma chave (singleflight); ao terminar, `ate`
 * passa a ser agora + TTL. `estado` é o que `sessaoService` decidiu (ou `null`: recusado).
 * A ordem de inserção do Map é a ordem de idade: o descarte por tamanho remove o primeiro.
 */
const entradas = new Map();
/** usuarioId → chaves vivas dele, para invalidar sem varrer tudo */
const chavesPorUsuario = new Map();

function remover(chave) {
  const e = entradas.get(chave);
  if (!e) return;
  entradas.delete(chave);
  const chaves = chavesPorUsuario.get(e.usuarioId);
  if (chaves) {
    chaves.delete(chave);
    if (chaves.size === 0) chavesPorUsuario.delete(e.usuarioId);
  }
}

/** Entrada pronta e dentro do TTL (carga em voo não conta). */
export function ler(chave) {
  const e = entradas.get(chave);
  return e && e.ate > Date.now() && e.ate !== Infinity ? e : null;
}

export function tamanho() {
  return entradas.size;
}

/**
 * Devolve o estado da chave: do cache, da carga já em voo ou de `carregar()`. N chamadas
 * simultâneas dividem uma só carga. Erro não é guardado. Se o usuário for invalidado enquanto a
 * carga está em voo, a entrada deixa de ser a atual e o resultado (lido antes do COMMIT) não é
 * gravado — quem já estava esperando recebe o que foi lido, o próximo pedido recarrega.
 */
export function obter(chave, usuarioId, carregar) {
  const existente = entradas.get(chave);
  if (existente) {
    if (existente.ate === Infinity) return existente.promessa;
    if (existente.ate > Date.now()) return Promise.resolve(existente.estado);
    remover(chave);
  }

  const entrada = { promessa: null, estado: null, ate: Infinity, usuarioId };
  entrada.promessa = (async () => carregar())().then(
    (estado) => {
      if (entradas.get(chave) === entrada) {
        entrada.estado = estado;
        entrada.ate = Date.now() + TTL_MS;
      }
      return estado;
    },
    (erro) => {
      if (entradas.get(chave) === entrada) remover(chave);
      throw erro;
    },
  );
  entradas.set(chave, entrada);
  if (!chavesPorUsuario.has(usuarioId)) chavesPorUsuario.set(usuarioId, new Set());
  chavesPorUsuario.get(usuarioId).add(chave);
  while (entradas.size > LIMITE_ENTRADAS) remover(entradas.keys().next().value);
  return entrada.promessa;
}

function descartar(usuarioId) {
  const id = String(usuarioId);
  for (const chave of chavesPorUsuario.get(id) ?? []) entradas.delete(chave);
  chavesPorUsuario.delete(id);
}

/**
 * Descarta o que se sabe do usuário. Com `client` de `withTransaction`, só depois do COMMIT:
 * descartar antes deixaria uma requisição concorrente reler o estado velho e recolocá-lo no cache.
 */
export function invalidarUsuario(usuarioId, client) {
  if (usuarioId === undefined || usuarioId === null) return;
  if (client?.aposCommit) {
    client.aposCommit(`sessao:${usuarioId}`, () => descartar(usuarioId));
    return;
  }
  descartar(usuarioId);
}

export function limparCache() {
  entradas.clear();
  chavesPorUsuario.clear();
}

export default { TTL_MS, ler, obter, tamanho, invalidarUsuario, limparCache };
