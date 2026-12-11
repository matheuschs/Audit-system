import { comparar } from './comparacao.js';
import { inteiro } from './comuns.js';

/**
 * Blocos da Central EXECUTIVA (redesign de 29/10/2026): execução do plano,
 * impacto financeiro e reincidência do período ("Tratativas concluídas" saiu em
 * 18/11/2026, com a justificativa).
 *
 * Funções puras sobre linhas de repositório — nada aqui toca banco. Moram
 * fora de `centralService.js` só para o serviço continuar legível; a regra de
 * cada número está no comentário da própria função.
 */

/**
 * Execução do plano: as auditorias PREVISTAS para o período pela situação de
 * agora. Os cinco grupos somam `planejadas` (o mesmo "de N" do cumprimento do
 * plano em `auditorias`) — o donut e o cartão nunca mostram totais diferentes.
 */
export function montarPlano(linha) {
  return {
    planejadas: inteiro(linha.planejadas),
    concluidas: inteiro(linha.plano_concluidas),
    em_andamento: inteiro(linha.plano_em_andamento),
    atrasadas: inteiro(linha.plano_atrasadas),
    a_iniciar: inteiro(linha.plano_a_iniciar),
    canceladas: inteiro(linha.plano_canceladas),
  };
}

/**
 * Impacto financeiro — o MESMO valor absoluto de `nao_conformidades`
 * (`ncRepo.resumo`), separado em faltas e sobras pelo sinal da divergência.
 * A base é a mesma da conformidade: sem auditoria FINALIZADA no período, o
 * total é `null` ("não houve o que medir"); com auditorias e nenhuma
 * divergência, é R$ 0 de verdade. O anterior segue a mesma regra.
 */
export function montarImpacto(nc, conformidade) {
  const temAtual = inteiro(conformidade.auditorias) > 0;
  const temAnterior = conformidade.conformidade_anterior !== null
    && conformidade.conformidade_anterior !== undefined;
  if (!temAtual) {
    return { total: null, anterior: null, faltas: null, sobras: null, tendencia: comparar(null, null) };
  }
  const total = Number(nc.valor_absoluto_custo);
  const anterior = temAnterior ? Number(nc.valor_absoluto_custo_anterior) : null;
  return {
    total,
    anterior,
    faltas: Number(nc.faltas_custo),
    sobras: Number(nc.sobras_custo),
    tendencia: comparar(total, anterior, { sentido: 'menor_melhor' }),
  };
}

/** Percentual sobre os itens do período; `null` sem item nenhum. */
export function montarReincidenciaDoPeriodo(linha) {
  const itens = inteiro(linha.itens);
  const ocorrencias = inteiro(linha.reincidentes);
  return { ocorrencias, percentual: itens > 0 ? (ocorrencias / itens) * 100 : null };
}

export default { montarPlano, montarImpacto, montarReincidenciaDoPeriodo };
