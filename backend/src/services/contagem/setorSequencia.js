/**
 * Regra de sequência da Contagem por Setores — réplica de
 * `frontend/src/utils/setores.js`, mesma assinatura, mesmo comportamento.
 *
 * O frontend usa isto para desabilitar o botão "Iniciar" de um setor fora de
 * ordem; o backend usa a MESMA função para recusar a requisição se alguém
 * contornar o frontend (curl direto, DevTools). Duplicar a função em vez de
 * compartilhar um pacote é deliberado — frontend/backend deste projeto não
 * compartilham módulos, e a regra é pequena o bastante para não valer o
 * acoplamento de build que isso criaria.
 *
 * `setores`: [{ id, ordem, status }] já ordenados por `ordem`.
 */
export function podeIniciarSetor(setores, index, { exigirSequencia = true } = {}) {
  if (!exigirSequencia || index === 0) return true;
  return setores[index - 1]?.status === 'CONCLUIDA';
}

export default { podeIniciarSetor };
