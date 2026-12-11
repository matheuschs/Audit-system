/**
 * Quando a tela de contagem pode abrir com o painel guardado no aparelho em vez do servidor.
 *
 * Função pura, sem IndexedDB nem rede, para a regra ser testável. O painel guardado é a MESMA
 * resposta de `GET /auditorias/:id/contagem` que o auditor já recebeu (sem saldo, custo ou preço
 * — RN-07): nada além disso é gravado.
 */

/** Um turno de contagem; passado disso o painel guardado deixa de ser confiável. */
export const VALIDADE_PAINEL_MS = 24 * 60 * 60 * 1000;

// 0 = sem rede; 502/503/504 = servidor ou proxy fora do ar. Qualquer outra resposta do
// servidor (401, 403, 404, 409...) é uma decisão dele e não pode ser mascarada por cache.
const FALHAS_DE_ACESSO = new Set([0, 502, 503, 504]);

export function chaveDoPainel({ usuarioId, auditoriaId, areaId }) {
  return `painel.${usuarioId}.${auditoriaId}.${areaId ?? 'geral'}`;
}

export const PREFIXO_PAINEL = 'painel.';

export function registroDoPainel({ usuarioId, painel, agora = Date.now() }) {
  return { usuario_id: String(usuarioId), guardado_em: agora, painel };
}

/** Só falha de acesso ao servidor autoriza o cache; o erro nunca é engolido por outro motivo. */
export function erroPermiteCache(erro) {
  return FALHAS_DE_ACESSO.has(Number(erro?.status));
}

/** O registro serve a ESTE usuário e ainda está dentro da validade. */
export function registroServe(registro, { usuarioId, agora = Date.now(), validadeMs = VALIDADE_PAINEL_MS }) {
  if (!registro?.painel || !usuarioId) return false;
  if (String(registro.usuario_id) !== String(usuarioId)) return false;
  const idade = agora - Number(registro.guardado_em);
  return Number.isFinite(idade) && idade >= 0 && idade <= validadeMs;
}

/** Espera máxima pelo servidor quando há painel guardado: passou disso, a rede conta como morta (status 0). */
export const ESPERA_MAXIMA_MS = 8000;

/** O registro não serve mais a ninguém: venceu, é de outro usuário ou está malformado. */
export function registroDescartavel(registro, { usuarioId, agora = Date.now(), validadeMs = VALIDADE_PAINEL_MS }) {
  return !registroServe(registro, { usuarioId, agora, validadeMs });
}
