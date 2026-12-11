/**
 * Captura e fila das leituras de código de barras.
 *
 * O leitor físico "digita" o código e manda Enter, sem pausa entre uma leitura e a
 * seguinte. Se o campo só for limpo depois de um `await`, as teclas da leitura seguinte
 * entram nele antes da limpeza e saem coladas (`78904040000197890404000026`) ou cortadas.
 * Por isso a captura é síncrona: lê o valor e limpa o campo no mesmo tick, antes de
 * qualquer `await`. O processamento (resolver no catálogo, gravar na fila local) corre
 * depois, em série e na ordem de chegada, sem bloquear a digitação.
 */

/**
 * Lê o campo e o limpa no mesmo tick. Devolve o valor capturado, ou `null` se vazio.
 * `limpar` é chamada só quando havia algo no campo.
 */
export function capturarLeitura(campo, limpar) {
  const valor = String(campo?.value ?? '').trim();
  if (!valor) return null;
  limpar();
  return valor;
}

/**
 * Fila em série: cada item é processado só depois que o anterior terminou, na ordem em
 * que chegou. Uma falha num item não trava os seguintes (a promessa devolvida a quem
 * enfileirou ainda rejeita).
 */
export function criarFilaDeLeituras(processar) {
  let cauda = Promise.resolve();
  return function enfileirar(item) {
    const execucao = cauda.then(() => processar(item));
    cauda = execucao.catch(() => {});
    return execucao;
  };
}

export default { capturarLeitura, criarFilaDeLeituras };
