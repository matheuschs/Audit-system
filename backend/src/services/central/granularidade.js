/**
 * Granularidade do eixo do tempo — derivada da JANELA, nunca pedida ao cliente.
 *
 * Pedir "dia" numa janela de 12 meses devolveria 365 pontos ilegíveis, e
 * deixar o cliente escolher criaria dois gráficos com a mesma legenda e
 * contagens diferentes. A tabela abaixo é a MESMA de
 * `services/indicadores/dashboardService.js` (a evolução da conformidade),
 * extraída para cá quando a Central passou a ter a própria série de operação:
 * duas cópias divergiriam no primeiro período novo que alguém acrescentasse a
 * `PERIODOS_PADRAO`, e o usuário compararia lado a lado dois eixos que dizem
 * "semana" para janelas diferentes.
 *
 * O valor é interpolado em `date_trunc` no SQL, então ele NUNCA pode vir de
 * texto do cliente: as chaves aqui são o enum de período já validado, e o
 * padrão é 'month' para qualquer coisa fora da tabela.
 */
export const GRANULARIDADE_POR_PERIODO = Object.freeze({
  // 30 dias: SEMANAL (redesign da Central, 16/10/2026) — por dia, a janela
  // virava uma linha de zeros com picos isolados, ilegível para leitura
  // executiva; por semana a tendência aparece em 4–5 barras.
  hoje: 'day', '7d': 'day', '30d': 'week', mes: 'week', mes_anterior: 'week',
  '90d': 'week', '180d': 'month', '365d': 'month', ano: 'month',
});

const DIA_MS = 86_400_000;

/**
 * `personalizado` não tem tamanho fixo: sem `inicio`/`fim` caía sempre em
 * 'month', e uma janela de 10 dias virava UM ponto ("histórico insuficiente").
 * Com os limites, segue a mesma régua dos atalhos: até 2 semanas por dia, até
 * ~4 meses por semana, acima disso por mês.
 */
export function granularidadeDe(periodo, { inicio, fim } = {}) {
  if (periodo === 'personalizado' && inicio && fim) {
    const dias = (new Date(fim) - new Date(inicio)) / DIA_MS;
    if (Number.isFinite(dias)) {
      if (dias <= 14) return 'day';
      if (dias <= 120) return 'week';
      return 'month';
    }
  }
  return GRANULARIDADE_POR_PERIODO[periodo] ?? 'month';
}

export default { GRANULARIDADE_POR_PERIODO, granularidadeDe };
