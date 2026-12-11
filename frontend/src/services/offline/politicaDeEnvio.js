/**
 * Quem pode enviar o quê, e o que fazer com o que o servidor recusa.
 *
 * A fila offline é do APARELHO, mas cada leitura é de uma PESSOA: o servidor
 * grava a leitura no usuário do token (nunca num campo do corpo, e é assim que
 * deve continuar). Se o ajudante loga no mesmo navegador depois do auditor, o
 * motor de envio só pode mandar o que o ajudante bipou — o resto fica
 * guardado, intacto, até o dono voltar a entrar neste aparelho.
 */

/** Estado de uma leitura que o servidor recusou em definitivo (fica guardada). */
export const ESTADO_RECUSADA = 'RECUSADA';

export function estaRecusada(leitura) {
  return leitura?.estado === ESTADO_RECUSADA;
}

/**
 * Leituras de antes de a fila guardar o dono não têm `usuario_id` e não há como
 * saber de quem são. Só o ÚLTIMO usuário ativo neste aparelho (`ultimoUsuario`)
 * pode adotá-las (`scanQueue.atribuirLegadas`); para qualquer outra sessão
 * elas são "de outro" e ficam paradas até o dono voltar.
 */
export function ehLegada(leitura) {
  return leitura?.usuario_id === undefined || leitura?.usuario_id === null || leitura?.usuario_id === '';
}

/**
 * Divide a fila entre o que a sessão atual pode enviar e o que pertence a
 * outro usuário. Sem sessão (`usuarioId` vazio) NADA é enviável.
 */
export function separarPorUsuario(leituras, usuarioId, { ultimoUsuario: ultimo = ultimoUsuario() } = {}) {
  const meu = usuarioId === undefined || usuarioId === null || usuarioId === '' ? null : String(usuarioId);
  const souOUltimo = meu !== null && ultimo !== null && ultimo !== undefined && String(ultimo) === meu;
  const minhas = [];
  const deOutros = [];
  for (const leitura of leituras) {
    if (meu !== null && (ehLegada(leitura) ? souOUltimo : String(leitura.usuario_id) === meu)) minhas.push(leitura);
    else deOutros.push(leitura);
  }
  return { minhas, deOutros };
}

/**
 * Último usuário com sessão neste aparelho. Só ele pode adotar as leituras
 * antigas, sem dono: se outra pessoa entrou depois, a fila antiga continua
 * parada até o dono voltar (ver `scanQueue.atribuirLegadas`).
 */
const CHAVE_ULTIMO_USUARIO = 'sl.ultimo_usuario';

export function registrarUltimoUsuario(usuarioId) {
  if (usuarioId === undefined || usuarioId === null || usuarioId === '') return;
  try { localStorage.setItem(CHAVE_ULTIMO_USUARIO, String(usuarioId)); } catch { /* sem storage */ }
}

export function ultimoUsuario() {
  try { return localStorage.getItem(CHAVE_ULTIMO_USUARIO); } catch { return null; }
}

/**
 * Tentativas e janela antes de uma recusa recuperável (403/404) virar RECUSADA: cerca de 5 minutos.
 * Curto de propósito: a leitura recusada sobe ao Gestor como pendência (RN-70), então esperar mais
 * só atrasaria o aviso (um setor apagado ficava horas sem ninguém saber).
 */
export const MAX_TENTATIVAS_RECUPERAVEIS = 5;
export const JANELA_RECUPERAVEL_MS = 5 * 60 * 1000;
const RECUO_BASE_MS = 30_000;
const RECUO_TETO_MS = 60 * 1000;

/** Espera (ms) antes de reenviar uma leitura que acaba de falhar `tentativas` vezes de modo recuperável. */
export function recuoRecuperavelMs(tentativas) {
  const n = Math.max(1, Math.floor(tentativas));
  return Math.min(RECUO_TETO_MS, RECUO_BASE_MS * 2 ** (n - 1));
}

/** Passou do limite de tentativas E da janela? Só então a recusa recuperável vira definitiva. */
export function esgotouRecuperavel(leitura, agora = Date.now()) {
  const n = (leitura.tentativas_recuperaveis ?? 0) + 1;
  const desde = leitura.primeira_falha_recuperavel_em ?? agora;
  return n >= MAX_TENTATIVAS_RECUPERAVEIS && agora - desde >= JANELA_RECUPERAVEL_MS;
}

/**
 * O que fazer com o erro de envio de um lote:
 *   · 'transitoria'  — rede, 5xx, 401/408/429 ou falha do refresh: tenta no próximo ciclo
 *   · 'validacao'    — 400/422: pode ser UMA leitura; isolar por bisseção, sem recusar o lote
 *   · 'recuperavel'  — 403/404: equipe/setor/contagem ainda não visíveis; recuo e tentativas limitadas
 *   · 'definitiva'   — demais 4xx de negócio (ex.: 409)
 * Erro vindo do refresh nunca é sobre as leituras (`origem: 'refresh'`).
 */
export function classificarErroDeEnvio(erro) {
  if (erro?.origem === 'refresh') return 'transitoria';
  const status = erro?.status;
  if (!Number.isInteger(status) || status < 400 || status >= 500) return 'transitoria';
  if (status === 401 || status === 408 || status === 429) return 'transitoria';
  if (status === 400 || status === 422) return 'validacao';
  if (status === 403 || status === 404) return 'recuperavel';
  return 'definitiva';
}

/**
 * A resposta de erro HTTP não vai mudar com nova tentativa? Aceita o status ou
 * o erro inteiro; erro do refresh nunca é recusa de leitura.
 */
export function ehRecusaDefinitiva(erroOuStatus) {
  const erro = typeof erroOuStatus === 'object' && erroOuStatus !== null
    ? erroOuStatus : { status: erroOuStatus };
  if (erro.origem === 'refresh') return false;
  const { status } = erro;
  return Number.isInteger(status) && status >= 400 && status < 500
    && status !== 401 && status !== 408 && status !== 429;
}

/**
 * Texto do bloqueio de "Finalizar" por leituras ainda no aparelho. Distingue as
 * do próprio usuário (basta sincronizar) das de OUTRA pessoa (só ela as envia,
 * entrando neste aparelho) — sem dizer de quem nem o que são.
 */
export function mensagemFilaPendente({ minhas = 0, deOutros = 0 }) {
  if (deOutros > 0 && minhas === 0) {
    return `Há ${deOutros} leitura(s) de outro usuário guardadas neste aparelho. `
      + 'Só quem as registrou consegue enviá-las: peça que entre neste aparelho antes de finalizar.';
  }
  if (deOutros > 0) {
    return `Ainda há ${minhas} leitura(s) suas para enviar e ${deOutros} de outro usuário guardadas neste aparelho. `
      + 'Conecte-se à rede, aguarde a sincronização e peça que o outro usuário entre aqui para enviar as dele.';
  }
  return `Ainda há ${minhas} leitura(s) para enviar. Conecte-se à rede e aguarde a sincronização.`;
}

export default {
  mensagemFilaPendente,
  ESTADO_RECUSADA, estaRecusada, ehLegada, separarPorUsuario, ehRecusaDefinitiva, classificarErroDeEnvio,
  registrarUltimoUsuario, ultimoUsuario, recuoRecuperavelMs, esgotouRecuperavel,
};
