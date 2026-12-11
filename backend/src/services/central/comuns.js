import permissaoService from '../auth/permissaoService.js';
import configService from '../config/configService.js';
import { CHAVES } from '../../config/parametros.js';
import { comparar } from './comparacao.js';
import { calcularSaudeLoja, PESOS_PADRAO } from './saudeLoja.js';

/**
 * O que a Central e a aba "Prioridades de hoje" têm em comum.
 *
 * As duas telas partem do MESMO recorte, dos MESMOS parâmetros e dos MESMOS
 * agregados — só respondem perguntas diferentes com eles (uma em gráfico, a
 * outra em fila). Este arquivo existe para que continuem partindo: uma
 * segunda cópia de `montarAuditorias` faria a contagem do cartão "atrasadas"
 * divergir do tamanho da fila de atrasadas na aba ao lado, que é exatamente o
 * tipo de contradição que um cockpit não pode ter.
 *
 * Nada aqui toca banco: recebe linha de repositório e devolve o objeto da API.
 */

export const inteiro = (v) => Number(v ?? 0);
const numeroOuNulo = (v) => (v === null || v === undefined ? null : Number(v));

/**
 * Os parâmetros de negócio das duas telas, resolvidos de uma vez.
 *
 * Todos vêm de `configuracoes` (parametrizáveis por loja/regional), nenhum é
 * constante no código: quanto tempo antes um vencimento vira "vencendo", quantas ocorrências fazem uma
 * reincidência e quantos dias de contagem aberta viram prioridade.
 */
export async function parametros() {
  const [
    diasAlerta, minOcorrencias, janelaMeses, pesos, diasParado,
  ] = await Promise.all([
    configService.resolverNumero(CHAVES.CENTRAL_SLA_DIAS_ALERTA, {}, 3),
    configService.resolverNumero(CHAVES.REINCIDENCIA_MIN_OCORRENCIAS, {}, 2),
    configService.resolverNumero(CHAVES.REINCIDENCIA_JANELA_MESES, {}, 12),
    configService.resolver(CHAVES.CENTRAL_SAUDE_LOJA_PESOS, {}),
    configService.resolverNumero(CHAVES.CENTRAL_DIAS_AUDITORIA_PARADA, {}, 7),
  ]);

  return {
    diasAlerta,
    minOcorrencias,
    janelaMeses,
    diasParado,
    pesosSaude: pesos && typeof pesos === 'object' ? pesos : PESOS_PADRAO,
  };
}


/** Escopo no formato de função, exigido pelos repositórios baseados em `Filtros`. */
export function montarEscopo(principal) {
  return (proximoIndice) => permissaoService.filtroEscopoSql(principal, {
    colunaLoja: 'a.loja_id', colunaRegional: 'l.regional_id', proximoIndice,
  });
}

/**
 * Escopo sobre a tabela LOJAS sozinha (`l.id`), sem passar por auditorias.
 *
 * Existe para uma única consulta — o denominador da cobertura ("3 de 16
 * lojas") — e por isso não mora em `calculo/recorte.js` junto dos outros
 * dois: é o único ponto do sistema que pergunta "quantas lojas este usuário
 * alcança", independentemente de ter havido auditoria nelas.
 */
export function montarEscopoDeLoja(principal) {
  return (proximoIndice) => permissaoService.filtroEscopoSql(principal, {
    colunaLoja: 'l.id', colunaRegional: 'l.regional_id', proximoIndice,
  });
}

// ---------------------------------------------------------------------------
// Blocos agregados
// ---------------------------------------------------------------------------

export function montarAuditorias(linha, diasAlerta) {
  const comInicio = inteiro(linha.concluidas_com_inicio);
  const planejadas = inteiro(linha.planejadas);

  return {
    em_andamento: inteiro(linha.em_andamento),
    rascunhos: inteiro(linha.rascunhos),
    pendentes: inteiro(linha.pendentes),
    em_contagem: inteiro(linha.em_contagem),
    em_tratativa: inteiro(linha.em_tratativa),
    canceladas: inteiro(linha.canceladas),
    total_periodo: inteiro(linha.criadas),
    total_escopo: inteiro(linha.total_escopo),
    tendencia_total: comparar(linha.criadas, linha.criadas_anterior),
    planejadas,
    realizadas: inteiro(linha.realizadas),
    // Sem nenhuma auditoria PREVISTA para a janela, "0 de 0" não é 0% nem
    // 100% — é "não há o que comparar". `null` deixa a tela dizer isso, em vez
    // de desenhar uma barra vazia que se lê como desempenho ruim.
    aderencia_plano_percentual: planejadas > 0
      ? (inteiro(linha.realizadas) / planejadas) * 100
      : null,
    concluidas: inteiro(linha.concluidas),
    com_divergencia: inteiro(linha.com_divergencia),
    // Fração das concluídas que teve ao menos uma divergência. `null` sem
    // nenhuma concluída: "0% com divergência" leria como excelência quando o
    // fato é que não houve auditoria nenhuma no recorte.
    divergencia_percentual: inteiro(linha.concluidas) > 0
      ? (inteiro(linha.com_divergencia) / inteiro(linha.concluidas)) * 100
      : null,
    atrasadas: inteiro(linha.atrasadas),
    proximas_do_prazo: inteiro(linha.proximas_do_prazo),
    criticas: inteiro(linha.criticas),
    tendencia_concluidas: comparar(linha.concluidas, linha.concluidas_anterior),
    // A fila de um mês atrás não é reconstruível; "venceram DENTRO da janela"
    // é a única medida de atraso comparável entre períodos (RN-38).
    tendencia_atraso: comparar(linha.venceram_no_periodo, linha.venceram_anterior, {
      sentido: 'menor_melhor',
    }),
    // Cumprimento de prazo fica aqui como NÚMERO, não como seção: o
    // detalhamento de SLA por auditoria é da tela de Auditorias.
    cumprimento_prazo_percentual: comInicio > 0
      ? (inteiro(linha.concluidas_no_prazo) / comInicio) * 100
      : null,
    // O numerador e o denominador do percentual acima, para a tela dizer
    // "18 de 22" ao lado do 81,8% em vez de um percentual solto.
    concluidas_no_prazo: inteiro(linha.concluidas_no_prazo),
    concluidas_com_inicio: comInicio,
    // Tempo médio de TRABALHO por auditoria finalizada no período — soma do
    // tempo ativo dos auditores (jornada), não o calendário entre abrir e
    // fechar. Ver `panoramaAuditorias`.
    //
    // `null` (não zero) sem nenhuma auditoria com tempo medido: "0s"
    // afirmaria que a auditoria foi instantânea, quando o fato é que não
    // houve o que medir.
    tempo_ativo_medio_seg: numeroOuNulo(linha.segundos_ativo_medio),
    tempo_ativo_medio_anterior_seg: numeroOuNulo(linha.segundos_ativo_medio_anterior),
    // Quantas finalizadas entraram na média — pode ser menos que `concluidas`
    // (auditoria sem leitura registrada não tem jornada).
    concluidas_com_tempo: inteiro(linha.concluidas_com_tempo),
    dias_alerta: diasAlerta,
  };
}

/** Retrato por loja com o índice de saúde já calculado (RN-40). */
export function montarLojas(linhas, reincidencias, pesos) {
  const porLoja = new Map();
  for (const r of reincidencias) {
    const id = Number(r.loja_id);
    porLoja.set(id, (porLoja.get(id) ?? 0) + 1);
  }

  return linhas.map((l) => {
    const produtosReincidentes = porLoja.get(Number(l.loja_id)) ?? 0;
    return {
      loja_id: Number(l.loja_id),
      codigo_loja: l.codigo_loja,
      nome_loja: l.nome_loja,
      regional: l.regional_id ? { id: Number(l.regional_id), nome: l.regional_nome } : null,
      conformidade: l.conformidade === null ? null : Number(l.conformidade),
      conformidade_anterior: l.conformidade_anterior === null ? null : Number(l.conformidade_anterior),
      tendencia: comparar(l.conformidade, l.conformidade_anterior),
      nao_conformidades: inteiro(l.nao_conformidades),
      auditorias_atrasadas: inteiro(l.auditorias_atrasadas),
      saude: calcularSaudeLoja(l, { pesos, produtosReincidentes }),
    };
  });
}

/** Reincidências no formato que `derivarPrioridades`/`derivarAlertas` consomem. */
export function montarReincidencias(linhas) {
  return linhas.map((r) => ({
    loja_id: Number(r.loja_id),
    nome_loja: r.nome_loja,
    codigo_produto: r.codigo_produto,
    produto_descricao: r.produto_descricao,
    ocorrencias: Number(r.ocorrencias),
  }));
}

/**
 * Contador por severidade — o que o Dashboard mostra no lugar da lista.
 *
 * Deriva das MESMAS prioridades que `/central/prioridades` devolve (a função
 * pura `derivarPrioridades`), nunca de uma segunda contagem: o "3 críticas"
 * do Dashboard e as três linhas vermelhas da aba de ação são o mesmo cálculo.
 */
export function resumirAtencao(prioridades) {
  const porSeveridade = { critico: 0, alto: 0, medio: 0 };
  for (const p of prioridades) porSeveridade[p.severidade] += 1;

  return {
    total: prioridades.length,
    criticas: porSeveridade.critico,
    altas: porSeveridade.alto,
    medias: porSeveridade.medio,
    principal: prioridades[0]
      ? {
        codigo: prioridades[0].codigo,
        titulo: prioridades[0].titulo,
        severidade: prioridades[0].severidade,
      }
      : null,
  };
}

export default {
  inteiro, parametros, montarEscopo, montarEscopoDeLoja, montarAuditorias,
  montarLojas, montarReincidencias, resumirAtencao,
};
