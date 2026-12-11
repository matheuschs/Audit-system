/**
 * Quando existe contagem aberta para consultar.
 *
 * `GET .../contagem/progresso` e `.../contagem/auditores` só respondem com a
 * contagem ATIVA da auditoria; com a contagem encerrada (CONTAGEM_FINALIZADA
 * em diante) devolvem 422 SEM_CONTAGEM_ATIVA. Mesmo critério de
 * `STATUS_CONTAVEIS` no backend (contagemService).
 */
export const STATUS_COM_CONTAGEM_ATIVA = ['EM_CONTAGEM', 'EM_RECONTAGEM'];

export function temContagemAtiva(status) {
  return STATUS_COM_CONTAGEM_ATIVA.includes(status);
}
