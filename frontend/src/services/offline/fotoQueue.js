import db, { LOJAS } from './db.js';
import { separarPorUsuario } from './politicaDeEnvio.js';

/**
 * Fila de fotos do produto sem SKU.
 *
 * Quando o auditor bipa um código que não está no cadastro da loja, a tela
 * exige a foto do produto antes de seguir. A foto é tirada no aparelho, muitas
 * vezes sem rede, e só sobe depois que a leitura dela chegou ao servidor —
 * por isso fica guardada aqui, ligada ao `client_uuid` da leitura.
 *
 * Depois de enviada, o registro fica, mas SEM a imagem (`enviada: true`): é o
 * que impede a tela de pedir a foto de novo quando o servidor reconfirma que
 * o código é desconhecido.
 *
 * A foto ficou opcional quando o auditor explica por texto ou sugere o produto:
 * o registro pode vir sem imagem, e `produto_sugerido_id` sobe junto.
 *
 * Mesmo comportamento da fila de leituras quando o IndexedDB falha: cai para
 * memória e segue funcionando na sessão.
 */

let emMemoria = null;   // Map<client_uuid, registro>

function memoria(erro) {
  if (!emMemoria) {
    emMemoria = new Map();
    console.warn('[fotos] IndexedDB indisponível; usando memória:', erro?.message);
  }
  return emMemoria;
}

export async function guardar({ clientUuid, auditoriaId, codigo, blob, observacao, produtoSugeridoId, usuarioId = null }) {
  const registro = {
    client_uuid: clientUuid,
    usuario_id: usuarioId === null || usuarioId === undefined || usuarioId === '' ? null : String(usuarioId),
    auditoria_id: String(auditoriaId),
    codigo_lido: codigo,
    blob,
    observacao: observacao || null,
    produto_sugerido_id: produtoSugeridoId || null,
    enviada: false,
    tentativas: 0,
    criado_em: Date.now(),
  };
  try {
    await db.guardar(LOJAS.FOTOS, registro);
  } catch (erro) {
    memoria(erro).set(clientUuid, registro);
  }
  return registro;
}

/** Já existe foto (enviada ou não) para esta leitura? */
export async function tem(clientUuid) {
  if (emMemoria?.has(clientUuid)) return true;
  try {
    return Boolean(await db.obter(LOJAS.FOTOS, clientUuid));
  } catch {
    return false;
  }
}

/** O registro guardado (com a imagem, se ainda não subiu), ou `null`. */
export async function obter(clientUuid) {
  if (emMemoria?.has(clientUuid)) return emMemoria.get(clientUuid);
  try {
    return (await db.obter(LOJAS.FOTOS, clientUuid)) ?? null;
  } catch {
    return null;
  }
}

/**
 * Fotos ainda não enviadas desta auditoria, mais antigas primeiro. Com
 * `usuarioId`, só as dele (a foto sobe com o token da sessão, como a leitura);
 * as recusadas pelo servidor (403) ficam guardadas e fora do envio.
 */
export async function pendentes(auditoriaId, { usuarioId } = {}) {
  const id = String(auditoriaId);
  let lista = [];
  try {
    const conexao = await db.abrir();
    const tx = conexao.transaction(LOJAS.FOTOS, 'readonly');
    lista = await db.pedido(tx.objectStore(LOJAS.FOTOS).index('por_auditoria').getAll(id));
  } catch {
    /* sem disco: só a memória */
  }
  if (emMemoria) lista = lista.concat([...emMemoria.values()].filter((r) => r.auditoria_id === id));
  const naoEnviadas = lista.filter((r) => !r.enviada && !r.recusada);
  const minhas = usuarioId === undefined ? naoEnviadas : separarPorUsuario(naoEnviadas, usuarioId).minhas;
  return minhas.sort((a, b) => a.criado_em - b.criado_em);
}

/** Marca como enviada e larga a imagem — o registro fica só como "já foi pedida". */
export async function marcarEnviada(clientUuid) {
  if (emMemoria?.has(clientUuid)) {
    emMemoria.set(clientUuid, { ...emMemoria.get(clientUuid), blob: null, enviada: true });
    return;
  }
  try {
    const atual = await db.obter(LOJAS.FOTOS, clientUuid);
    if (atual) await db.guardar(LOJAS.FOTOS, { ...atual, blob: null, enviada: true });
  } catch {
    /* nada a fazer: na pior hipótese, reenvia e o servidor responde "duplicada" */
  }
}

export async function registrarFalha(clientUuid, mensagem, { recusada = false } = {}) {
  try {
    const atual = emMemoria?.get(clientUuid) ?? await db.obter(LOJAS.FOTOS, clientUuid);
    if (!atual) return;
    const novo = { ...atual, tentativas: (atual.tentativas ?? 0) + 1, ultimo_erro: mensagem ?? null, ...(recusada ? { recusada: true } : {}) };
    if (emMemoria?.has(clientUuid)) emMemoria.set(clientUuid, novo);
    else await db.guardar(LOJAS.FOTOS, novo);
  } catch {
    /* idem */
  }
}

export default { guardar, obter, tem, pendentes, marcarEnviada, registrarFalha };
