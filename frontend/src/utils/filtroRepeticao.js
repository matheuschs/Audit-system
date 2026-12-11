/**
 * Filtro de repetição da leitura por câmera.
 *
 * A câmera lê o mesmo código várias vezes por segundo enquanto o produto está
 * no quadro. Regra (decisão de 29/10/2026): o mesmo código só conta de novo
 * depois de ficar FORA do quadro por `ausenciaMs`. Cada detecção — contada ou
 * não — renova o "visto por último"; é isso que impede o produto parado na
 * frente da câmera de contar a cada intervalo (o defeito anterior: o horário
 * só era gravado quando a leitura contava, então ele "expirava" com o
 * produto ainda no quadro e contava de novo a cada 1,5 s).
 *
 * Para várias unidades iguais seguidas, o auditor tira o produto do quadro
 * entre uma e outra, ou usa o campo de quantidade.
 */
export function criarFiltroRepeticao({ ausenciaMs = 1000, limite = 50 } = {}) {
  const vistoPorUltimo = new Map(); // código -> timestamp da última DETECÇÃO

  return {
    /** true quando a detecção deve contar como leitura nova. */
    deveContar(codigo, agora) {
      const limpo = codigo?.trim();
      if (!limpo) return false;
      const anterior = vistoPorUltimo.get(limpo);
      vistoPorUltimo.set(limpo, agora);
      return anterior === undefined || agora - anterior >= ausenciaMs;
    },

    /** Esquece códigos que saíram do quadro há muito tempo (memória limitada). */
    limpar(agora) {
      if (vistoPorUltimo.size <= limite) return;
      for (const [codigo, ts] of vistoPorUltimo) {
        if (agora - ts > ausenciaMs * 4) vistoPorUltimo.delete(codigo);
      }
    },
  };
}

export default criarFiltroRepeticao;
