import painelRepo from '../../repositories/painelIndicadores.repository.js';
import permissaoService from '../auth/permissaoService.js';
import cacheService from '../cache/cacheService.js';
import env from '../../config/env.js';
import { regressaoLinear } from '../calculo/tendencia.js';
import { assinaturaDoRecorte, escopoDeAuditoria, recorteCompleto } from '../calculo/recorte.js';
import { comparar } from '../central/comparacao.js';
import { granularidadeDe } from '../central/granularidade.js';

const DIA_MS = 24 * 60 * 60 * 1000;

/**
 * Dashboard executivo (seção 33) e as distribuições que o alimentam.
 *
 * Tudo aqui é rede inteira, nunca uma auditoria isolada — por isso todo
 * filtro de visibilidade (RN-35) é aplicado na própria query, através de
 * `permissaoService.filtroEscopoSql`, exatamente como `auditoriaService.listar`.
 * Um Gestor de Auditoria regional nunca vê o total de outra regional somado
 * ao dele, mesmo que o número pareça inofensivo isolado — a soma revela o
 * que a linha por linha não revelaria.
 *
 * Cacheado (Fase 8+, seção 52): a mesma soma cara não precisa ser refeita a
 * cada reload da tela. `cacheService.chaveEscopo` entra na chave por causa
 * do parágrafo acima — dois principals com escopo diferente NUNCA podem
 * compartilhar uma entrada, ou um vazaria dado do outro.
 */

function chaveCache(filtros, principal) {
  const f = normalizarFiltros(filtros);
  return [
    'dashboard:executivo', cacheService.chaveEscopo(principal),
    f.periodoInicio, f.periodoFim, f.regionalId, f.marcaId, f.uf, f.lojaId,
  ].join(':');
}

function escopoPadrao(principal) {
  return permissaoService.filtroEscopoSql(principal, {
    colunaLoja: 'a.loja_id',
    colunaRegional: 'l.regional_id',
    proximoIndice: 1,
  });
}

function normalizarFiltros(filtros = {}) {
  return {
    periodoInicio: filtros.periodo_inicio ?? null,
    periodoFim: filtros.periodo_fim ?? null,
    regionalId: filtros.regional_id ?? null,
    marcaId: filtros.marca_id ?? null,
    uf: filtros.uf ?? null,
    lojaId: filtros.loja_id ?? null,
  };
}

/**
 * O período imediatamente anterior, com a MESMA duração — para "vs. período
 * anterior" (seção 12 do pedido de Indicadores). Mesma matemática de
 * `periodoAnterior()` em `calculo/periodo.js`, reimplementada sobre `Date`
 * puro porque aqui a entrada já é uma data resolvida (`periodo_inicio`/
 * `periodo_fim` da query string), não um token de período ('30d', 'mes'...)
 * — esta tela nunca migrou para o sistema de `recorte`/`periodo` que a
 * Central usa (ver nota em `executivo` sobre o motivo de não unificar).
 *
 * Sem as duas datas, não há janela anterior — `null` em vez de inventar um
 * intervalo, porque comparar com um recorte que a pessoa não pediu seria
 * mostrar uma tendência que ninguém perguntou.
 */
function janelaAnterior({ periodoInicio, periodoFim }) {
  if (!periodoInicio || !periodoFim) return { anteriorInicio: null, anteriorFim: null };

  const inicio = new Date(periodoInicio);
  const fim = new Date(periodoFim);
  if (Number.isNaN(inicio.getTime()) || Number.isNaN(fim.getTime())) {
    return { anteriorInicio: null, anteriorFim: null };
  }

  // As duas pontas são dias INCLUSIVOS (o fim é um dia inteiro, ver
  // `periodo_fim` em docs/05-api.md): a janela de N dias é seguida pela
  // anterior de N dias, que termina na véspera do início.
  const duracaoMs = fim.getTime() - inicio.getTime();
  const anteriorFimData = new Date(inicio.getTime() - DIA_MS);
  const anteriorInicioData = new Date(anteriorFimData.getTime() - duracaoMs);

  return {
    anteriorInicio: anteriorInicioData.toISOString().slice(0, 10),
    anteriorFim: anteriorFimData.toISOString().slice(0, 10),
  };
}

/**
 * Granularidade do eixo do tempo para a evolução da divergência financeira —
 * derivada da DURAÇÃO do intervalo escolhido, e não de um token de período
 * (esta tela usa datas soltas, `evolucaoConformidade` abaixo usa `recorte`
 * porque já nasceu nesse sistema — ver nota em `executivo`). Mesmos limiares
 * de `central/granularidade.js`, só que lidos a partir de dias corridos em
 * vez de um enum: evita 365 pontos diários ilegíveis num filtro de 12 meses.
 */
function granularidadePorDuracao(periodoInicio, periodoFim) {
  if (!periodoInicio || !periodoFim) return 'month';
  const dias = (new Date(periodoFim) - new Date(periodoInicio)) / DIA_MS + 1; // fim inclusivo
  if (dias <= 31) return 'day';
  if (dias <= 120) return 'week';
  return 'month';
}

export async function executivo(filtros, principal) {
  return cacheService.obterOuCarregar(
    chaveCache(filtros, principal),
    env.CACHE_TTL_DASHBOARD_SEGUNDOS,
    async () => {
      const f = { ...normalizarFiltros(filtros), ...janelaAnterior(normalizarFiltros(filtros)) };
      const escopo = escopoPadrao(principal);
      const granularidade = granularidadePorDuracao(f.periodoInicio, f.periodoFim);

      // Dez consultas, todas em paralelo (`pool.query`, conexões
      // independentes, não um client de transação compartilhado).
      const [
        totais, classificacao, criticidade, motivos,
        conformidadeRegional, conformidadeMarca, conformidadeUf, evolucaoFinanceira,
        statusAuditorias, tipoAuditoria, categorias,
      ] = await Promise.all([
        painelRepo.dashboardExecutivo(f, escopo),
        painelRepo.distribuicaoClassificacao(f, escopo),
        painelRepo.distribuicaoCriticidade(f, escopo),
        painelRepo.distribuicaoMotivos(f, escopo),
        painelRepo.conformidadePorRegional(f, escopo),
        painelRepo.conformidadePorMarca(f, escopo),
        painelRepo.conformidadePorUf(f, escopo),
        painelRepo.evolucaoDivergenciaFinanceira(f, escopo, { granularidade }),
        painelRepo.distribuicaoStatusAuditorias(f, escopo),
        painelRepo.distribuicaoTipoAuditoria(f, escopo),
        painelRepo.distribuicaoCategoria(f, escopo),
      ]);

      const numOuNulo = (v) => (v === null || v === undefined ? null : Number(v));

      return {
        totais: {
          total_auditorias: Number(totais.total_auditorias),
          total_lojas: Number(totais.total_lojas),
          // "Acuracidade de SKU" e "Conformidade geral" são o MESMO número
          // (média ponderada por total_skus) — não duas contas diferentes
          // para a mesma pergunta na mesma tela (seção 30 do pedido).
          acuracidade_sku_media: numOuNulo(totais.acuracidade_sku_media),
          acuracidade_financeira_media: numOuNulo(totais.acuracidade_financeira_media),
          valor_falta_custo: totais.valor_falta_custo,
          valor_sobra_custo: totais.valor_sobra_custo,
          divergencia_absoluta_custo: totais.divergencia_absoluta_custo,
          total_skus: Number(totais.total_skus),
          total_skus_divergentes: Number(totais.total_skus_divergentes),
        },
        tendencias: {
          conformidade: comparar(
            numOuNulo(totais.acuracidade_sku_media), numOuNulo(totais.acuracidade_sku_media_anterior),
            { sentido: 'maior_melhor' },
          ),
          acuracidade_financeira: comparar(
            numOuNulo(totais.acuracidade_financeira_media), numOuNulo(totais.acuracidade_financeira_media_anterior),
            { sentido: 'maior_melhor' },
          ),
          valor_falta: comparar(
            numOuNulo(totais.valor_falta_custo), numOuNulo(totais.valor_falta_custo_anterior),
            { sentido: 'menor_melhor' },
          ),
          valor_sobra: comparar(
            numOuNulo(totais.valor_sobra_custo), numOuNulo(totais.valor_sobra_custo_anterior),
            { sentido: 'menor_melhor' },
          ),
          divergencia_absoluta: comparar(
            numOuNulo(totais.divergencia_absoluta_custo), numOuNulo(totais.divergencia_absoluta_custo_anterior),
            { sentido: 'menor_melhor' },
          ),
        },
        distribuicao_classificacao: classificacao.map((l) => ({
          classificacao: l.classificacao, total: Number(l.total),
        })),
        distribuicao_categoria: categorias.map((l) => ({
          categoria: l.categoria, total: Number(l.total), valor_absoluto: numOuNulo(l.valor_absoluto),
        })),
        distribuicao_criticidade: criticidade.map((l) => ({
          codigo: l.criticidade_codigo, nome: l.criticidade_nome, cor_hex: l.criticidade_cor_hex,
          total: Number(l.total),
        })),
        distribuicao_motivos: motivos.map((l) => ({
          codigo: l.codigo, nome: l.nome, categoria: l.categoria, total: Number(l.total),
        })),
        conformidade_por_regional: conformidadeRegional.map((r) => ({
          regional_id: r.regional_id, regional_nome: r.regional_nome ?? 'Sem regional',
          conformidade: numOuNulo(r.conformidade), total_auditorias: Number(r.total_auditorias),
        })),
        // Mesmo formato do recorte por regional, para a tela alternar entre
        // os três (Regional / Marca / UF) com um único gráfico.
        conformidade_por_marca: conformidadeMarca.map((r) => ({
          marca_id: r.marca_id, marca_nome: r.marca_nome ?? 'Sem marca',
          conformidade: numOuNulo(r.conformidade), total_auditorias: Number(r.total_auditorias),
        })),
        conformidade_por_uf: conformidadeUf.map((r) => ({
          uf: r.uf ?? 'Sem UF',
          conformidade: numOuNulo(r.conformidade), total_auditorias: Number(r.total_auditorias),
        })),
        evolucao_divergencia_financeira: {
          granularidade,
          pontos: evolucaoFinanceira.map((p) => ({
            instante: p.instante,
            valor_falta_custo: p.valor_falta_custo,
            valor_sobra_custo: p.valor_sobra_custo,
            auditorias: Number(p.auditorias),
          })),
        },
        distribuicao_status_auditoria: statusAuditorias.map((l) => ({
          status: l.status, total: Number(l.total),
        })),
        distribuicao_tipo_auditoria: tipoAuditoria.map((l) => ({
          tipo: l.tipo, total: Number(l.total),
        })),
      };
    },
  );
}

/**
 * Evolução da conformidade da rede ao longo do tempo.
 *
 * Vive nos Indicadores, e não na Central, por decisão de responsabilidade: a
 * Central diz "conformidade 82%, ↑4,2%" e manda para cá; a ANÁLISE — série
 * histórica, granularidade, tendência — é desta tela. Era o único gráfico
 * detalhado que tinha ficado na Central.
 *
 * A granularidade é derivada da janela, não pedida ao cliente: 365 pontos
 * diários num gráfico de 12 meses seriam ilegíveis, e deixar isso na mão de
 * quem chama abriria espaço para duas telas desenharem a mesma série de
 * formas diferentes. A tabela mora em `services/central/granularidade.js`
 * desde que a Central ganhou a própria série de operação — duas cópias
 * fariam esta tela e a Central rotularem de "semana" janelas diferentes.
 */
export async function evolucaoConformidade(filtros, principal) {
  const recorte = recorteCompleto(filtros);
  const granularidade = granularidadeDe(recorte.periodo);

  return cacheService.obterOuCarregar(
    ['indicadores:evolucao', cacheService.chaveEscopo(principal),
      assinaturaDoRecorte(recorte), granularidade].join(':'),
    env.CACHE_TTL_DASHBOARD_SEGUNDOS,
    async () => {
      const pontos = await painelRepo.evolucaoConformidadeRede(
        recorte, escopoDeAuditoria(principal), { granularidade },
      );

      // A reta de tendência sai de `calculo/tendencia.js` — a MESMA regressão
      // que a evolução por loja já usa desde a Fase 6. Calculá-la no cliente
      // seria uma segunda implementação da mesma reta. Só a série de SKU
      // ganha reta — o mockup não pede uma segunda tendência para a linha
      // financeira, e duas retas no mesmo gráfico competiriam por atenção.
      const tendencia = regressaoLinear(pontos.map((p) => p.conformidade));

      return {
        periodo: { tipo: recorte.periodo, inicio: recorte.periodoInicio, fim: recorte.periodoFim },
        granularidade,
        pontos: pontos.map((p, indice) => ({
          instante: p.instante,
          conformidade: p.conformidade === null ? null : Number(p.conformidade),
          conformidade_financeira: p.conformidade_financeira === null ? null : Number(p.conformidade_financeira),
          auditorias: Number(p.auditorias),
          skus_divergentes: Number(p.skus_divergentes),
          tendencia: tendencia ? tendencia.pontos[indice] : null,
        })),
        inclinacao: tendencia?.inclinacao ?? null,
      };
    },
  );
}

export default { executivo, evolucaoConformidade };
