/**
 * IndexedDB — a camada que faz a contagem funcionar em modo avião.
 *
 * Por que IndexedDB e não localStorage: o catálogo de uma loja grande passa
 * de dezenas de milhares de produtos, e localStorage é síncrono, limitado a
 * poucos megabytes e travaria a interface a cada gravação. Aqui a fila de
 * bipagens precisa aguentar um turno inteiro sem rede.
 *
 * A API nativa é baseada em eventos; este módulo a envolve em promessas para
 * que o resto do código não precise pensar em `onsuccess`/`onerror`.
 */

const NOME = 'stocklens';
// v2: store `fotos` (foto obrigatória do produto sem SKU, até subir).
const VERSAO = 2;

export const LOJAS = Object.freeze({
  FILA: 'fila',           // leituras aguardando sincronização
  CATALOGO: 'catalogo',   // produtos, por id
  CODIGOS: 'codigos',     // código de barras → produto, para resolver offline
  META: 'meta',           // etag do catálogo, cursores, preferências
  FOTOS: 'fotos',         // foto do produto sem SKU, por client_uuid da leitura
});

let conexao = null;

/**
 * Abre (e migra) o banco local.
 *
 * Falha aqui não é fatal: navegador em modo privado, cota esgotada ou
 * política corporativa podem bloquear o IndexedDB. Nesse caso a contagem
 * segue funcionando **online**, e quem chama recebe `null` para decidir o que
 * exibir. Derrubar a tela de contagem por causa do cache seria trocar um
 * problema por outro maior.
 */
export function abrir() {
  if (conexao) return conexao;

  conexao = new Promise((resolver, rejeitar) => {
    if (!('indexedDB' in window)) {
      rejeitar(new Error('IndexedDB indisponível neste navegador.'));
      return;
    }

    const pedido = indexedDB.open(NOME, VERSAO);

    pedido.onupgradeneeded = () => {
      const db = pedido.result;

      if (!db.objectStoreNames.contains(LOJAS.FILA)) {
        const fila = db.createObjectStore(LOJAS.FILA, { keyPath: 'client_uuid' });
        // A fila é consultada sempre por auditoria+contagem: o auditor pode
        // ter leituras pendentes de duas auditorias no mesmo aparelho.
        fila.createIndex('por_contagem', ['auditoria_id', 'contagem_id']);
        fila.createIndex('por_criacao', 'criado_em');
      }

      if (!db.objectStoreNames.contains(LOJAS.CATALOGO)) {
        db.createObjectStore(LOJAS.CATALOGO, { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains(LOJAS.CODIGOS)) {
        db.createObjectStore(LOJAS.CODIGOS, { keyPath: 'codigo' });
      }

      if (!db.objectStoreNames.contains(LOJAS.META)) {
        db.createObjectStore(LOJAS.META, { keyPath: 'chave' });
      }

      if (!db.objectStoreNames.contains(LOJAS.FOTOS)) {
        const fotos = db.createObjectStore(LOJAS.FOTOS, { keyPath: 'client_uuid' });
        fotos.createIndex('por_auditoria', 'auditoria_id');
      }
    };

    pedido.onsuccess = () => resolver(pedido.result);
    pedido.onerror = () => rejeitar(pedido.error ?? new Error('Falha ao abrir o banco local.'));
    pedido.onblocked = () => rejeitar(new Error('Outra aba está atualizando o banco local.'));
  }).catch((erro) => {
    conexao = null;
    throw erro;
  });

  return conexao;
}

/** Executa `fn(store)` numa transação e devolve o resultado. */
export async function transacao(nomeLoja, modo, fn) {
  const db = await abrir();

  return new Promise((resolver, rejeitar) => {
    const tx = db.transaction(nomeLoja, modo);
    const store = tx.objectStore(nomeLoja);
    let resultado;

    try {
      resultado = fn(store, tx);
    } catch (erro) {
      tx.abort();
      rejeitar(erro);
      return;
    }

    // Resolver em `oncomplete`, e não no sucesso do pedido: só aí a gravação
    // está de fato durável. Uma fila que "salvou" e sumiu no fechamento do
    // aplicativo é pior que uma fila que avisou que falhou.
    tx.oncomplete = () => resolver(resultado instanceof IDBRequest ? resultado.result : resultado);
    tx.onerror = () => rejeitar(tx.error);
    tx.onabort = () => rejeitar(tx.error ?? new Error('Transação cancelada.'));
  });
}

/** Envolve um IDBRequest em promessa (para leituras avulsas). */
export function pedido(req) {
  return new Promise((resolver, rejeitar) => {
    req.onsuccess = () => resolver(req.result);
    req.onerror = () => rejeitar(req.error);
  });
}

export async function obter(nomeLoja, chave) {
  const db = await abrir();
  const tx = db.transaction(nomeLoja, 'readonly');
  return pedido(tx.objectStore(nomeLoja).get(chave));
}

export async function guardar(nomeLoja, valor) {
  return transacao(nomeLoja, 'readwrite', (store) => store.put(valor));
}

export async function guardarVarios(nomeLoja, valores) {
  return transacao(nomeLoja, 'readwrite', (store) => {
    for (const valor of valores) store.put(valor);
    return valores.length;
  });
}

export async function remover(nomeLoja, chaves) {
  const lista = Array.isArray(chaves) ? chaves : [chaves];
  return transacao(nomeLoja, 'readwrite', (store) => {
    for (const chave of lista) store.delete(chave);
    return lista.length;
  });
}

export async function contar(nomeLoja, consulta) {
  const db = await abrir();
  const tx = db.transaction(nomeLoja, 'readonly');
  return pedido(tx.objectStore(nomeLoja).count(consulta));
}

export async function limpar(nomeLoja) {
  return transacao(nomeLoja, 'readwrite', (store) => store.clear());
}

/** Leitura de metadados com valor padrão — usada para etag e cursores. */
export async function meta(chave, padrao = null) {
  const linha = await obter(LOJAS.META, chave);
  return linha?.valor ?? padrao;
}

export async function definirMeta(chave, valor) {
  return guardar(LOJAS.META, { chave, valor });
}

export default {
  LOJAS,
  abrir,
  transacao,
  pedido,
  obter,
  guardar,
  guardarVarios,
  remover,
  contar,
  limpar,
  meta,
  definirMeta,
};
