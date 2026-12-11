/**
 * Resolução do filtro de período (seção 4) — função pura.
 *
 * Devolve sempre `{ inicio, fim }` como `Date` de dia inteiro (00:00 a
 * 23:59:59.999 locais em UTC), porque é isso que uma coluna `date`
 * (`auditorias.data_prevista`) e um `timestamptz` (`finalizada_em`) aceitam
 * comparar sem ambiguidade de fuso.
 */

const DIA_MS = 24 * 60 * 60 * 1000;

function inicioDoDia(data) {
  const d = new Date(data);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

function fimDoDia(data) {
  const d = new Date(data);
  d.setUTCHours(23, 59, 59, 999);
  return d;
}

function diasAtras(referencia, dias) {
  return new Date(referencia.getTime() - dias * DIA_MS);
}

/**
 * `180d`/`365d` entraram com a Central de Auditoria (a janela de evolução da
 * conformidade pede 6 e 12 meses). Ficam na MESMA lista dos demais, e não numa
 * lista paralela da Central, porque quem valida o filtro é este enum — duas
 * listas divergiriam no primeiro período novo que alguém acrescentasse.
 */
export const PERIODOS_PADRAO = Object.freeze([
  'hoje', '7d', '30d', '90d', '180d', '365d', 'mes', 'mes_anterior', 'ano', 'personalizado',
]);

/**
 * @param {string} tipo um de `PERIODOS_PADRAO`
 * @param {{de?: string, ate?: string}} [personalizado] exigido quando tipo = 'personalizado'
 * @param {Date} [agora] injetável para teste
 */
export function resolverPeriodo(tipo, personalizado = {}, agora = new Date()) {
  switch (tipo) {
    case 'hoje':
      return { inicio: inicioDoDia(agora), fim: fimDoDia(agora) };
    case '7d':
      return { inicio: inicioDoDia(diasAtras(agora, 6)), fim: fimDoDia(agora) };
    case '30d':
      return { inicio: inicioDoDia(diasAtras(agora, 29)), fim: fimDoDia(agora) };
    case '90d':
      return { inicio: inicioDoDia(diasAtras(agora, 89)), fim: fimDoDia(agora) };
    case '180d':
      return { inicio: inicioDoDia(diasAtras(agora, 179)), fim: fimDoDia(agora) };
    case '365d':
      return { inicio: inicioDoDia(diasAtras(agora, 364)), fim: fimDoDia(agora) };
    case 'mes': {
      const inicio = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), 1));
      return { inicio, fim: fimDoDia(agora) };
    }
    case 'mes_anterior': {
      const inicio = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() - 1, 1));
      const fim = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), 0));
      return { inicio, fim: fimDoDia(fim) };
    }
    case 'ano': {
      const inicio = new Date(Date.UTC(agora.getUTCFullYear(), 0, 1));
      return { inicio, fim: fimDoDia(agora) };
    }
    case 'personalizado': {
      if (!personalizado.de || !personalizado.ate) {
        throw new RangeError('Período personalizado exige "de" e "ate".');
      }
      const inicio = inicioDoDia(personalizado.de);
      const fim = fimDoDia(personalizado.ate);
      if (fim < inicio) throw new RangeError('"ate" não pode ser anterior a "de".');
      return { inicio, fim };
    }
    default:
      throw new RangeError(`Período desconhecido: ${tipo}`);
  }
}

/**
 * O período imediatamente anterior, com a MESMA duração — para a comparação
 * "com o período anterior" (seção 3). Um mês anterior a fevereiro não tem 28
 * dias garantidos, então em vez de "mês civil anterior" usa-se o mesmo número
 * de dias deslocado, que é sempre comparável ponto a ponto.
 */
export function periodoAnterior({ inicio, fim }) {
  const duracaoMs = fim.getTime() - inicio.getTime();
  const novoFim = new Date(inicio.getTime() - 1);
  const novoInicio = new Date(novoFim.getTime() - duracaoMs);
  return { inicio: inicioDoDia(novoInicio), fim: fimDoDia(novoFim) };
}

export default { PERIODOS_PADRAO, resolverPeriodo, periodoAnterior };
