import painelRepo from '../../repositories/painelIndicadores.repository.js';
import permissaoService from '../auth/permissaoService.js';
import lojaRepo from '../../repositories/loja.repository.js';
import configService from '../config/configService.js';
import cacheService from '../cache/cacheService.js';
import env from '../../config/env.js';
import { CHAVES } from '../../config/parametros.js';
import { NaoEncontradoError } from '../../errors/AppError.js';
import { regressaoLinear } from '../calculo/tendencia.js';

/**
 * Ranking de lojas, ranking de produtos e evolução de uma loja (seções 30-32).
 *
 * Cacheado (Fase 8+, seção 52) do mesmo jeito que `dashboardService`: chave
 * inclui `cacheService.chaveEscopo(principal)` em `lojas`/`produtos`, porque
 * o escopo (RN-35) filtra a própria query. `evolucaoLoja` é diferente — o
 * escopo só decide SE a loja pode ser vista (checado antes de tocar no
 * cache), não filtra os pontos retornados; por isso a chave não leva escopo,
 * só `lojaId` + período.
 */

function normalizarFiltros(filtros = {}) {
  return {
    periodoInicio: filtros.periodo_inicio ?? null,
    periodoFim: filtros.periodo_fim ?? null,
    regionalId: filtros.regional_id ?? null,
    marcaId: filtros.marca_id ?? null,
    uf: filtros.uf ?? null,
    lojaId: filtros.loja_id ?? null,
    auditoriaInicialId: filtros.auditoria_inicial_id ?? null,
  };
}

export async function lojas(filtros, principal) {
  const f = normalizarFiltros(filtros);
  const ordenar = filtros.ordenar ?? 'acuracidade';
  const limit = filtros.limit ?? 20;
  const chave = [
    'dashboard:ranking-lojas', cacheService.chaveEscopo(principal),
    f.periodoInicio, f.periodoFim, f.regionalId, f.marcaId, f.uf, f.lojaId, ordenar, limit,
  ].join(':');

  return cacheService.obterOuCarregar(chave, env.CACHE_TTL_DASHBOARD_SEGUNDOS, async () => {
    const escopo = permissaoService.filtroEscopoSql(principal, {
      colunaLoja: 'a.loja_id',
      colunaRegional: 'l.regional_id',
      proximoIndice: 1,
    });

    const linhas = await painelRepo.rankingLojas(f, escopo, { ordenar, limit });

    return linhas.map((l) => ({
      loja: { id: String(l.loja_id), codigo_loja: l.codigo_loja, nome_loja: l.nome_loja, estado: l.estado, cidade: l.cidade },
      total_auditorias: Number(l.total_auditorias),
      acuracidade_sku_media: l.acuracidade_sku_media === null ? null : Number(l.acuracidade_sku_media),
      acuracidade_financeira_media: l.acuracidade_financeira_media === null
        ? null : Number(l.acuracidade_financeira_media),
      divergencia_absoluta_custo: l.divergencia_absoluta_custo,
    }));
  });
}

/**
 * `mv_divergencias_confirmadas` é escopada por `loja_id`/`regional_id`/`estado`
 * direto na própria linha — sem JOIN até `lojas`, então o filtro de escopo usa
 * essas colunas sem prefixo de tabela (diferente do ranking de lojas, que
 * junta `auditorias a` a `lojas l`).
 */
function escopoProdutos(principal) {
  return permissaoService.filtroEscopoSql(principal, {
    colunaLoja: 'loja_id',
    colunaRegional: 'regional_id',
    proximoIndice: 1,
  });
}

export async function produtos(filtros, principal) {
  const tipo = filtros.tipo ?? 'perda';
  const f = normalizarFiltros(filtros);
  const limit = filtros.limit ?? 20;
  // Não entram na chave: `minOcorrencias`/`pesosRisco` vêm de `configuracoes`
  // (já com o próprio cache de 30s do `configService`) e mudam raramente —
  // até `CACHE_TTL_DASHBOARD_SEGUNDOS` de defasagem depois de alguém ajustar
  // esses parâmetros específicos é uma simplificação aceitável, não um bug.
  const chave = [
    'dashboard:ranking-produtos', cacheService.chaveEscopo(principal),
    f.periodoInicio, f.periodoFim, f.regionalId, f.marcaId, f.uf, f.lojaId, tipo, limit,
  ].join(':');

  return cacheService.obterOuCarregar(chave, env.CACHE_TTL_DASHBOARD_SEGUNDOS, async () => {
    const escopo = escopoProdutos(principal);
    const minOcorrencias = await configService.resolverNumero(CHAVES.REINCIDENCIA_MIN_OCORRENCIAS, {}, 2);
    // Só resolve o parâmetro quando precisa — nas outras lentes seria uma
    // leitura de configuração sem uso nenhum.
    const pesosRisco = tipo === 'risco'
      ? await configService.resolver(CHAVES.SCORE_RISCO_PESOS, {})
      : undefined;

    const linhas = await painelRepo.rankingProdutos(
      f, escopo,
      { tipo, limit, minOcorrenciasReincidencia: minOcorrencias, pesosRisco },
    );

    return linhas.map((l) => ({
      produto: { id: String(l.produto_id), codigo_produto: l.codigo_produto, descricao: l.descricao },
      valor: tipo === 'reincidencia' ? Number(l.total_lojas_reincidentes) : (tipo === 'falta' ? Number(l.valor) : l.valor),
    }));
  });
}

export async function evolucaoLoja(lojaId, filtros, principal) {
  const loja = await lojaRepo.buscarPorId(lojaId);
  if (!loja) throw new NaoEncontradoError('Loja');

  // Controle de acesso acontece ANTES do cache, sempre — o cache só guarda o
  // resultado da consulta, nunca substitui a checagem de quem pode ver o quê.
  if (!permissaoService.podeAcessarLoja(principal, { lojaId: loja.id, regionalId: loja.regional_id })) {
    throw new NaoEncontradoError('Loja');
  }

  const f = normalizarFiltros(filtros);
  const chave = ['dashboard:evolucao-loja', lojaId, f.periodoInicio, f.periodoFim, f.auditoriaInicialId].join(':');

  return cacheService.obterOuCarregar(chave, env.CACHE_TTL_DASHBOARD_SEGUNDOS, async () => {
    const [pontos, auditorias] = await Promise.all([
      painelRepo.evolucaoLoja(lojaId, f),
      painelRepo.auditoriasFinalizadasDaLoja(lojaId),
    ]);

    const serieAcuracidade = pontos.map((p) => p.acuracidade_financeira_custo);
    const tendencia = regressaoLinear(serieAcuracidade);

    return {
      loja: { id: String(loja.id), codigo_loja: loja.codigo_loja, nome_loja: loja.nome_loja },
      pontos: pontos.map((p, indice) => ({
        auditoria_id: String(p.auditoria_id),
        numero: p.numero,
        finalizada_em: p.finalizada_em,
        acuracidade_sku: p.acuracidade_sku === null ? null : Number(p.acuracidade_sku),
        acuracidade_financeira_custo: p.acuracidade_financeira_custo === null
          ? null : Number(p.acuracidade_financeira_custo),
        divergencia_absoluta_custo: p.divergencia_absoluta_custo,
        tendencia: tendencia ? tendencia.pontos[indice] : null,
      })),
      tendencia_inclinacao: tendencia?.inclinacao ?? null,
      // Todas as finalizadas da loja, para o seletor "a partir de" (não muda com o filtro).
      auditorias_disponiveis: auditorias.map((a) => ({
        auditoria_id: String(a.auditoria_id), numero: a.numero, finalizada_em: a.finalizada_em,
      })),
      auditoria_inicial_id: f.auditoriaInicialId ? String(f.auditoriaInicialId) : null,
    };
  });
}

export default { lojas, produtos, evolucaoLoja };
