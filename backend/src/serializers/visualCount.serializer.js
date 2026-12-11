/**
 * Whitelist das rotas de contagem visual por IA — mesmo princípio de
 * `contagem.serializer.js` (RN-07): nada de saldo/custo/preço/divergência.
 *
 * Regra própria deste módulo (38 do briefing): nunca expor JSON bruto do
 * modelo, prompt, tokens, nome interno do modelo ou status HTTP da OpenAI.
 * `modelo` fica de fora de propósito — é detalhe técnico, não informação
 * que o Auditor precisa para decidir se confirma ou corrige.
 */

export function serializarAnaliseVisual(a) {
  if (!a) return null;
  return {
    id: String(a.id),
    status: a.status,
    tentativa: a.tentativa,
    count: a.ai_detected_quantity,
    confirmed_quantity: a.confirmed_quantity,
    quality: a.ai_quality,
    confidence: a.ai_confidence,
    estimated: a.ai_estimated,
    retry_recommended: a.retry_recommended,
    // Motivo em linguagem simples (regra 37) — nunca o retorno bruto do
    // modelo, já garantido porque `reason` já nasce assim no provider.
    retry_reason: a.retry_reason,
  };
}

export function serializarAcumuladoSku(a) {
  return {
    produto: a.produto,
    fotos: a.fotos.map((f) => ({
      id: f.id,
      confirmed_quantity: f.confirmed_quantity,
      estimated: f.ai_estimated,
    })),
    total_confirmado: a.total_confirmado,
  };
}

export default { serializarAnaliseVisual, serializarAcumuladoSku };
