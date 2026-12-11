import db, { LOJAS } from './db.js';
import {
  ehLegada, estaRecusada, ESTADO_RECUSADA, separarPorUsuario, recuoRecuperavelMs, esgotouRecuperavel, ultimoUsuario,
} from './politicaDeEnvio.js';
import { aEnviar } from './politicaRecusadas.js';

/**
 * Fila de bipagens.
 *
 * A regra que organiza este módulo: **a leitura entra na fila antes de
 * qualquer rede**. O `client_uuid` é gerado aqui, no aparelho, e é ele que
 * torna o reenvio inofensivo do outro lado (RN-09). Se a bipagem dependesse
 * de a requisição sair, um segundo sem sinal viraria contagem perdida — e o
 * auditor não tem como saber que perdeu.
 *
 * Quando o IndexedDB não está disponível (aba anônima, cota esgotada,
 * política do navegador), a fila cai para memória. Continua funcionando na
 * mesma sessão, mas não sobrevive a um reload — e a tela avisa, porque isso
 * muda o que o auditor pode fazer com segurança.
 */

let emMemoria = null;   // Map<client_uuid, leitura> — só quando o disco falha

export function usandoMemoria() {
  return emMemoria !== null;
}

function ativarMemoria(erro) {
  if (!emMemoria) {
    emMemoria = new Map();
    console.warn('[fila] IndexedDB indisponível; usando memória:', erro?.message);
  }
  return emMemoria;
}

function novoUuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // Navegadores antigos em contexto não seguro não expõem randomUUID.
  // O v4 manual serve: o que importa é a unicidade, não a origem.
  return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
    (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16),
  );
}

/**
 * Coloca uma leitura na fila. Devolve o registro já com `client_uuid`.
 *
 * `usuarioId` é quem bipou, gravado AGORA a partir da sessão. É o que impede
 * a leitura de um auditor de subir no nome de outra pessoa que logue depois no
 * mesmo aparelho. Só serve para decidir quem envia: o servidor ignora o
 * campo e grava no usuário do token.
 *
 * `produto_local` é só para a tela: o servidor resolve o código por conta
 * própria e não confia no que o aparelho achou (o cadastro pode ter mudado
 * desde o download do catálogo).
 */
export async function enfileirar({
  auditoriaId, contagemId, areaId, areaNome = null, codigoLido, quantidade = 1,
  tipoEntrada = 'SCANNER', produtoLocal = null, usuarioId = null,
}) {
  const leitura = {
    client_uuid: novoUuid(),
    usuario_id: usuarioId === null || usuarioId === undefined || usuarioId === '' ? null : String(usuarioId),
    auditoria_id: String(auditoriaId),
    contagem_id: String(contagemId),
    area_id: areaId ? String(areaId) : null,
    // Só para o gestor saber de qual setor a leitura veio se ele for apagado (RN-70).
    area_nome: areaNome ? String(areaNome) : null,
    codigo_lido: String(codigoLido).trim(),
    quantidade: Number(quantidade),
    tipo_entrada: tipoEntrada,
    lido_em: new Date().toISOString(),
    criado_em: Date.now(),
    tentativas: 0,
    produto_local: produtoLocal,
  };

  try {
    await db.guardar(LOJAS.FILA, leitura);
  } catch (erro) {
    ativarMemoria(erro).set(leitura.client_uuid, leitura);
  }

  return leitura;
}

/** Tudo o que a fila guarda desta contagem (inclusive recusadas), mais antigo primeiro. */
async function todas(auditoriaId, contagemId) {
  if (usandoMemoria()) {
    return [...emMemoria.values()]
      .filter((l) => l.auditoria_id === String(auditoriaId)
        && l.contagem_id === String(contagemId))
      .sort((a, b) => a.criado_em - b.criado_em);
  }

  try {
    const database = await db.abrir();
    const tx = database.transaction(LOJAS.FILA, 'readonly');
    const indice = tx.objectStore(LOJAS.FILA).index('por_contagem');
    const chave = [String(auditoriaId), String(contagemId)];
    const linhas = await db.pedido(indice.getAll(IDBKeyRange.only(chave)));
    return linhas.sort((a, b) => a.criado_em - b.criado_em);
  } catch (erro) {
    ativarMemoria(erro);
    return [];
  }
}

/**
 * Leituras a enviar desta contagem, mais antigas primeiro. Recusadas em
 * definitivo não entram (ficam guardadas, ver `recusar`). Com `usuarioId`,
 * só as dele (e as antigas sem dono); sem ele, as de todos.
 */
export async function pendentes(auditoriaId, contagemId, { limite = 500, usuarioId, prontas = false } = {}) {
  const agora = Date.now();
  // `prontas`: só o que já pode ser (re)enviado — exclui as que estão em recuo
  // depois de uma recusa recuperável. Para CONTAR (bloqueio do encerramento)
  // elas entram: continuam pendentes, nunca perdidas.
  const lista = (await todas(auditoriaId, contagemId))
    .filter((l) => !estaRecusada(l) && !(prontas && (l.proxima_tentativa_em ?? 0) > agora));
  const filtradas = usuarioId === undefined ? lista : separarPorUsuario(lista, usuarioId).minhas;
  return filtradas.slice(0, limite);
}

/**
 * Quantas leituras ainda não subiram — o número que bloqueia o encerramento.
 * Conta as de todos os usuários do aparelho, salvo `usuarioId`.
 */
export async function total(auditoriaId, contagemId, { usuarioId } = {}) {
  return (await pendentes(auditoriaId, contagemId, { limite: Infinity, usuarioId })).length;
}

/**
 * Leituras que o servidor recusou em definitivo, preservadas para conferência.
 * Com `usuarioId`, só as dele (e as antigas sem dono, se ele for o último usuário).
 */
export async function recusadas(auditoriaId, contagemId, { usuarioId } = {}) {
  const lista = (await todas(auditoriaId, contagemId)).filter(estaRecusada);
  return usuarioId === undefined ? lista : separarPorUsuario(lista, usuarioId).minhas;
}

/** Recusadas do usuário que ainda não subiram como pendência do gestor (RN-70). */
export async function recusadasNaoEnviadas(auditoriaId, contagemId, { usuarioId, areaId } = {}) {
  const lista = aEnviar(await recusadas(auditoriaId, contagemId, { usuarioId }));
  return areaId === undefined ? lista : lista.filter((l) => String(l.area_id) === String(areaId));
}

/**
 * O servidor guardou a recusada (201: aceita ou duplicada). Fica marcada, não
 * apagada: o auditor ainda vê o estado "enviada ao gestor". Só deixa de
 * bloquear localmente.
 */
export async function marcarRecusadasEnviadas(uuids) {
  const agora = Date.now();
  await atualizarLeituras(uuids, (l) => ({ ...l, enviada_ao_gestor_em: agora }));
}

async function atualizarLeituras(uuids, atualizar) {
  if (!uuids.length) return;

  if (usandoMemoria()) {
    for (const uuid of uuids) {
      const leitura = emMemoria.get(uuid);
      if (leitura) emMemoria.set(uuid, atualizar(leitura));
    }
    return;
  }

  try {
    await db.transacao(LOJAS.FILA, 'readwrite', (store) => {
      for (const uuid of uuids) {
        const req = store.get(uuid);
        req.onsuccess = () => {
          if (req.result) store.put(atualizar(req.result));
        };
      }
    });
  } catch (erro) {
    ativarMemoria(erro);
  }
}

/**
 * Marca como recusadas as leituras que o servidor rejeitou de modo permanente
 * (setor apagado, auditoria encerrada...). Não são apagadas — o dado é do
 * auditor — mas deixam de travar o envio das seguintes.
 */
export async function recusar(uuids, mensagem, codigo) {
  await atualizarLeituras(uuids, (l) => ({
    ...l,
    estado: ESTADO_RECUSADA,
    motivo_recusa: codigo ?? l.motivo_recusa ?? null,
    tentativas: (l.tentativas ?? 0) + 1,
    ultimo_erro: mensagem ?? null,
    ultima_tentativa_em: Date.now(),
  }));
}

/**
 * Falha recuperável (403/404: equipe ainda sem o auditor, setor não atribuído,
 * contagem temporariamente inexistente): a leitura continua PENDENTE, com recuo
 * crescente, e só vira RECUSADA depois de várias tentativas ao longo de horas.
 * Devolve quantas viraram recusadas.
 */
export async function adiarRecuperavel(uuids, mensagem) {
  const agora = Date.now();
  let recusadas = 0;
  await atualizarLeituras(uuids, (l) => {
    const tentativas = (l.tentativas_recuperaveis ?? 0) + 1;
    if (esgotouRecuperavel(l, agora)) {
      recusadas += 1;
      return {
        ...l, estado: ESTADO_RECUSADA, motivo_recusa: l.motivo_recusa ?? 'RECUSADA', tentativas: (l.tentativas ?? 0) + 1,
        tentativas_recuperaveis: tentativas, ultimo_erro: mensagem ?? null, ultima_tentativa_em: agora,
      };
    }
    return {
      ...l,
      tentativas: (l.tentativas ?? 0) + 1,
      tentativas_recuperaveis: tentativas,
      primeira_falha_recuperavel_em: l.primeira_falha_recuperavel_em ?? agora,
      proxima_tentativa_em: agora + recuoRecuperavelMs(tentativas),
      ultimo_erro: mensagem ?? null,
      ultima_tentativa_em: agora,
    };
  });
  return recusadas;
}

/** Devolve as recusadas desta contagem à fila de envio (por exemplo, depois de o Gestor corrigir o setor). */
export async function reabrirRecusadas(auditoriaId, contagemId) {
  const lista = await recusadas(auditoriaId, contagemId);
  await atualizarLeituras(lista.map((l) => l.client_uuid), (l) => {
    const {
      estado, proxima_tentativa_em, primeira_falha_recuperavel_em, tentativas_recuperaveis, ...resto
    } = l;
    return resto;
  });
  return lista.length;
}

/**
 * Leituras de antes de a fila guardar o dono (`politicaDeEnvio.ehLegada`).
 * Só são adotadas se a sessão atual for a do ÚLTIMO usuário ativo neste
 * aparelho (`ultimoUsuario`); com outra pessoa logada elas ficam paradas até
 * o dono entrar — nunca sobem no nome de quem não as bipou.
 */
export async function atribuirLegadas(auditoriaId, contagemId, usuarioId, { ultimoUsuario: ultimo = ultimoUsuario() } = {}) {
  if (usuarioId === null || usuarioId === undefined || usuarioId === '') return 0;
  if (ultimo === undefined || ultimo === null || String(ultimo) !== String(usuarioId)) return 0;
  const legadas = (await todas(auditoriaId, contagemId)).filter(ehLegada);
  await atualizarLeituras(legadas.map((l) => l.client_uuid), (l) => ({ ...l, usuario_id: String(usuarioId) }));
  return legadas.length;
}

/**
 * Quantas leituras de UM SETOR ainda não subiram — o que bloqueia finalizar
 * aquele setor (S05). Sem índice próprio no IndexedDB: filtra em memória o
 * mesmo resultado de `pendentes()`, que já grava `area_id` por leitura desde
 * sempre — nenhuma mudança de schema foi necessária para isto.
 */
/**
 * Leituras guardadas neste aparelho que pertencem a OUTRO usuário (não
 * recusadas): bloqueiam o encerramento, mas a tela só pode dizer isso, sem
 * expor o que são.
 */
export async function totalDeOutros(auditoriaId, contagemId, usuarioId) {
  const lista = (await todas(auditoriaId, contagemId)).filter((l) => !estaRecusada(l));
  return separarPorUsuario(lista, usuarioId).deOutros.length;
}

export async function totalPorArea(auditoriaId, contagemId, areaId, { usuarioId } = {}) {
  const lista = await pendentes(auditoriaId, contagemId, { limite: Infinity, usuarioId });
  return lista.filter((l) => String(l.area_id) === String(areaId)).length;
}

/**
 * Remove da fila o que o servidor confirmou.
 *
 * Só sai daqui o que veio em `aceitos` ou `duplicados`. Leitura rejeitada
 * permanece (marcada como recusada se for em definitivo): nada some sem
 * alguém ver.
 */
export async function confirmar(uuids) {
  if (!uuids.length) return 0;

  if (usandoMemoria()) {
    for (const uuid of uuids) emMemoria.delete(uuid);
    return uuids.length;
  }

  try {
    return await db.remover(LOJAS.FILA, uuids);
  } catch (erro) {
    ativarMemoria(erro);
    return 0;
  }
}

/** Marca uma tentativa fracassada, para a tela poder mostrar o que está preso. */
export async function registrarFalha(uuids, mensagem) {
  const atualizar = (leitura) => ({
    ...leitura,
    tentativas: (leitura.tentativas ?? 0) + 1,
    ultimo_erro: mensagem ?? null,
    ultima_tentativa_em: Date.now(),
  });

  if (usandoMemoria()) {
    for (const uuid of uuids) {
      const leitura = emMemoria.get(uuid);
      if (leitura) emMemoria.set(uuid, atualizar(leitura));
    }
    return;
  }

  try {
    await db.transacao(LOJAS.FILA, 'readwrite', (store) => {
      for (const uuid of uuids) {
        const req = store.get(uuid);
        req.onsuccess = () => {
          if (req.result) store.put(atualizar(req.result));
        };
      }
    });
  } catch (erro) {
    ativarMemoria(erro);
  }
}

/** Descarta a fila de uma contagem encerrada — só o usuário pede isso. */
export async function descartar(auditoriaId, contagemId) {
  const lista = await pendentes(auditoriaId, contagemId, { limite: Infinity });
  return confirmar(lista.map((l) => l.client_uuid));
}

export default {
  usandoMemoria,
  enfileirar,
  pendentes,
  total,
  recusadas,
  recusadasNaoEnviadas,
  marcarRecusadasEnviadas,
  recusar,
  adiarRecuperavel,
  totalDeOutros,
  reabrirRecusadas,
  atribuirLegadas,
  totalPorArea,
  confirmar,
  registrarFalha,
  descartar,
};
