/**
 * Complexidade de uma auditoria (Fase 9 — insight avançado que fecha uma
 * lacuna deixada em aberto desde a Fase 1, em `jornada.js:variacaoTempo`:
 * "a leitura de bom/ruim não é feita aqui — a comparação com a complexidade
 * é que dá sentido a ele" (seção 13, não punir quem demorou mais numa
 * auditoria simplesmente maior).
 *
 * "Complexidade" aqui é só o tamanho real da auditoria: quantos SKUs ela
 * avaliou (`total_skus`, congelado em `auditoria_indicadores` na apuração —
 * RN-06) e quantas áreas o auditor percorreu (`areas`, da sessão de
 * jornada). Nenhuma fórmula combinando os dois com peso — área só empurra o
 * nível de SKU um degrau acima, nunca soma numericamente com ele.
 *
 * O total de SKUs só vira nível BAIXA/MEDIA/ALTA COMPARADO À MEDIANA
 * HISTÓRICA DA MESMA LOJA (`medianasPorLoja`, de
 * `desempenho.repository.js:medianaSkusPorLoja`) — nunca a um número fixo
 * escrito aqui. Lojas da empresa têm portes muito diferentes: 500
 * SKUs é uma auditoria enorme numa loja pequena e comum numa loja grande, e
 * um limite absoluto (ex. "acima de 400 é ALTA") seria uma régua errada para
 * metade da rede. Com menos de `AMOSTRAS_MINIMAS` auditorias apuradas
 * naquela loja não há histórico suficiente para dizer se 500 é muito ou
 * pouco — a função devolve `null` (honestidade, seção 53), não um chute.
 */

export const NIVEIS_COMPLEXIDADE = Object.freeze(['BAIXA', 'MEDIA', 'ALTA']);

export const ROTULO_NIVEL_COMPLEXIDADE = Object.freeze({
  BAIXA: 'Baixa',
  MEDIA: 'Média',
  ALTA: 'Alta',
});

const AMOSTRAS_MINIMAS = 3;

function subirNivel(nivel) {
  const indice = NIVEIS_COMPLEXIDADE.indexOf(nivel);
  return NIVEIS_COMPLEXIDADE[Math.min(indice + 1, NIVEIS_COMPLEXIDADE.length - 1)];
}

/**
 * @param {{ totalSkus: number|null, areas: number|null, lojaId: number }} dados
 * @param {Map<number, { amostras: number, mediana: number }>} medianasPorLoja
 */
export function classificarComplexidade({ totalSkus, areas, lojaId }, medianasPorLoja) {
  if (!totalSkus || totalSkus <= 0) return null;

  const referencia = medianasPorLoja?.get(Number(lojaId));
  if (!referencia || referencia.amostras < AMOSTRAS_MINIMAS || !referencia.mediana) return null;

  const razao = totalSkus / referencia.mediana;
  let nivel = razao <= 0.7 ? 'BAIXA' : razao <= 1.3 ? 'MEDIA' : 'ALTA';
  if (areas > 1) nivel = subirNivel(nivel);

  return { nivel, total_skus: totalSkus, mediana_loja: referencia.mediana, areas: areas ?? null };
}

export default { classificarComplexidade, NIVEIS_COMPLEXIDADE, ROTULO_NIVEL_COMPLEXIDADE };
