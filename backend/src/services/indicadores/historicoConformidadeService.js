import env from '../../config/env.js';
import { ACAO_LOG } from '../../config/constants.js';
import { NaoEncontradoError } from '../../errors/AppError.js';
import { getLogger } from '../../config/logger.js';
import lojaRepo from '../../repositories/loja.repository.js';
import painelRepo from '../../repositories/painelIndicadores.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import permissaoService from '../auth/permissaoService.js';
import cacheService from '../cache/cacheService.js';
import {
  analisarCategorias,
  analisarTendencia,
  compararPeriodos,
  mediaPonderada,
  separarPorDirecao,
} from '../calculo/conformidade.js';
import { gerarInsights } from '../calculo/insightsConformidade.js';

/**
 * Histórico de conformidade de uma loja (seção 32-B).
 *
 * Responde "essa loja está melhorando ou piorando ao longo dos anos?" com o
 * dado que o sistema já congela no encerramento (RN-31) — não recalcula
 * auditoria nenhuma, não inventa período, não preenche buraco com zero.
 *
 * Complementa, sem substituir, `rankingService.evolucaoLoja`: aquela responde
 * a mesma pergunta POR AUDITORIA (granularidade operacional, para quem
 * conduz), esta responde POR ANO com recorte por categoria (granularidade
 * gerencial, para quem decide onde agir). São perguntas diferentes sobre a
 * mesma base, e por isso convivem em vez de uma reescrever a outra.
 *
 * O controle de acesso acontece ANTES do cache, sempre — o cache guarda o
 * resultado da consulta, nunca substitui a decisão de quem pode ver o quê.
 */

/** `null` quando o agregado não tem base gravada; número caso contrário (nunca 0 por omissão). */
function numeroOuNulo(valor) {
  return valor === null || valor === undefined ? null : Number(valor);
}

/**
 * Anos sem auditoria continuam aparecendo, com pontuação `null`.
 *
 * É o requisito de "2023 — sem dados disponíveis": o gráfico precisa mostrar
 * o buraco, porque um eixo que pula de 2022 para 2026 sugere continuidade que
 * não houve. O buraco não entra no cálculo da tendência (ver `conformidade.js`).
 */
function preencherAnos(anos) {
  if (!anos.length) return [];
  const min = Math.min(...anos);
  const max = Math.max(...anos);
  const saida = [];
  for (let ano = min; ano <= max; ano += 1) saida.push(ano);
  return saida;
}

function normalizarFiltros(filtros = {}) {
  return {
    anoInicio: filtros.ano_inicio ?? null,
    anoFim: filtros.ano_fim ?? null,
    categoria: filtros.categoria ?? null,
    tipo: filtros.tipo ?? null,
  };
}

/** Garante que o usuário alcança a loja; 404 (não 403) fora do escopo. */
async function lojaVisivel(lojaId, principal) {
  const loja = await lojaRepo.buscarPorId(lojaId);
  if (!loja) throw new NaoEncontradoError('Loja');

  // 404 em vez de 403: confirmar que uma loja existe já é informação que
  // alguém fora do escopo não deveria obter — mesmo critério de
  // `lojaService.obter` e de `rankingService.evolucaoLoja`.
  if (!permissaoService.podeAcessarLoja(principal, {
    lojaId: loja.id,
    regionalId: loja.regional_id,
  })) {
    throw new NaoEncontradoError('Loja');
  }

  return loja;
}

/**
 * Monta o histórico completo.
 *
 * Três consultas agregadas, nunca uma por período — a alternativa ingênua
 * (uma query por ano, ou carregar as auditorias e agregar em JavaScript)
 * seria N+1 sobre a tabela que mais cresce no sistema.
 */
export async function montar(lojaId, filtros, principal) {
  const loja = await lojaVisivel(lojaId, principal);
  const f = normalizarFiltros(filtros);

  const chave = [
    'dashboard:historico-conformidade', lojaId, f.anoInicio, f.anoFim, f.categoria, f.tipo,
  ].join(':');

  return cacheService.obterOuCarregar(chave, env.CACHE_TTL_DASHBOARD_SEGUNDOS, async () => {
    const [linhasAno, linhasCategoria, auditorias] = await Promise.all([
      painelRepo.historicoAnual(lojaId, f),
      painelRepo.historicoCategorias(lojaId, f),
      painelRepo.auditoriasDoHistorico(lojaId, f),
    ]);

    const anos = preencherAnos(linhasAno.map((l) => l.ano));
    const porAno = new Map(linhasAno.map((l) => [l.ano, l]));

    const serie = anos.map((ano) => {
      const linha = porAno.get(ano);
      if (!linha) {
        // Ano dentro do intervalo, sem auditoria finalizada. Tudo `null`,
        // nada zerado — a tela mostra "sem dados", não "0%".
        return {
          ano,
          pontuacao: null,
          acuracidade_financeira: null,
          total_auditorias: 0,
          unidades_corretas: null,
          unidades_base: null,
          total_skus: null,
          skus_divergentes: null,
          divergencia_absoluta_custo: null,
        };
      }
      return {
        ano,
        // RN-23: conformidade em UNIDADES, ponderada pela base — o número da Central.
        pontuacao: mediaPonderada(linha.soma_conformidade, linha.unidades_base),
        // `null` (nunca 0) quando nenhuma auditoria do ano tem a base gravada (docs/05-api.md).
        unidades_corretas: numeroOuNulo(linha.unidades_corretas),
        unidades_base: numeroOuNulo(linha.unidades_base),
        acuracidade_financeira: mediaPonderada(linha.soma_ponderada, linha.peso_financeiro),
        total_auditorias: Number(linha.total_auditorias),
        total_skus: Number(linha.total_skus),
        skus_divergentes: Number(linha.skus_divergentes),
        skus_falta: Number(linha.skus_falta),
        skus_sobra: Number(linha.skus_sobra),
        skus_nao_localizados: Number(linha.skus_nao_localizados),
        divergencia_absoluta_custo: linha.divergencia_absoluta_custo,
      };
    });

    const analise = analisarTendencia(serie);
    const comparacoes = compararPeriodos(serie);

    // Cobertura de categoria: a fração dos itens auditados que tem categoria
    // cadastrada. Sem ela, o bloco de categorias poderia representar 0,02% do
    // estoque e parecer a loja inteira.
    const comCategoria = linhasCategoria.filter((l) => l.categoria !== null);
    const totalItens = linhasCategoria.reduce((acc, l) => acc + Number(l.total_itens), 0);
    const totalComCategoria = comCategoria.reduce((acc, l) => acc + Number(l.total_itens), 0);
    const cobertura = totalItens > 0 ? totalComCategoria / totalItens : null;

    const categorias = analisarCategorias(
      comCategoria.map((l) => ({
        categoria: l.categoria,
        ano: l.ano,
        unidadesCorretas: l.unidades_corretas,
        unidadesBase: l.unidades_base,
        totalItens: Number(l.total_itens),
        divergenciaAbsolutaCusto: l.divergencia_absoluta_custo,
      })),
      anos,
    );

    const direcoes = separarPorDirecao(categorias);
    const temAnomalia = linhasAno.some((l) => l.tem_anomalia === true);

    return {
      loja: {
        id: String(loja.id),
        codigo_loja: loja.codigo_loja,
        nome_loja: loja.nome_loja,
      },
      serie,
      tendencia: {
        classificacao: analise.tendencia,
        inclinacao_pp_ano: analise.inclinacao,
        delta_total: analise.delta_total,
        periodos_com_dado: analise.periodos_considerados,
        ano_inicial: analise.primeiro?.ano ?? null,
        ano_final: analise.ultimo?.ano ?? null,
        pontos_reta: analise.pontos_reta,
      },
      resumo: {
        conformidade_atual: analise.ultimo?.pontuacao ?? null,
        conformidade_inicial: analise.primeiro?.pontuacao ?? null,
        evolucao: analise.delta_total,
        melhor_evolucao: direcoes.melhorias[0]
          ? { categoria: direcoes.melhorias[0].categoria, delta: direcoes.melhorias[0].delta }
          : null,
        maior_atencao: direcoes.deterioracoes[0]
          ? {
            categoria: direcoes.deterioracoes[0].categoria,
            delta: direcoes.deterioracoes[0].delta,
          }
          // Sem deterioração, "maior atenção" é a categoria de menor
          // conformidade hoje — a pergunta "onde agir" tem resposta mesmo
          // quando nada está piorando.
          : (categorias.find((c) => c.pontuacao_atual !== null)
            ? {
              categoria: categorias.find((c) => c.pontuacao_atual !== null).categoria,
              delta: null,
            }
            : null),
        total_auditorias: auditorias.length,
      },
      comparacoes,
      categorias,
      variacoes: {
        melhorias: direcoes.melhorias.map(resumirCategoria),
        deterioracoes: direcoes.deterioracoes.map(resumirCategoria),
        estaveis: direcoes.estaveis.map(resumirCategoria),
        sem_comparacao: direcoes.sem_comparacao.map(resumirCategoria),
      },
      cobertura_categorias: cobertura,
      insights: gerarInsights({
        serie,
        analise,
        categorias,
        direcoes,
        coberturaCategorias: cobertura,
        temAnomalia,
      }),
      auditorias: auditorias.map((a) => ({
        ano: a.ano,
        id: String(a.auditoria_id),
        numero: a.numero,
        tipo: a.tipo,
        finalizada_em: a.finalizada_em,
        total_skus: Number(a.total_skus),
        skus_divergentes: Number(a.skus_divergentes),
        unidades_corretas: a.unidades_corretas === null ? null : Number(a.unidades_corretas),
        unidades_base: a.unidades_base === null ? null : Number(a.unidades_base),
        acuracidade_sku: a.acuracidade_sku === null ? null : Number(a.acuracidade_sku),
        acuracidade_financeira_custo: a.acuracidade_financeira_custo === null
          ? null : Number(a.acuracidade_financeira_custo),
        divergencia_absoluta_custo: a.divergencia_absoluta_custo,
      })),
    };
  });
}

function resumirCategoria(c) {
  return { categoria: c.categoria, delta: c.delta, pontuacao_atual: c.pontuacao_atual };
}

/** Anos e tipos de auditoria que a loja de fato tem — para montar os filtros. */
export async function filtrosDisponiveis(lojaId, principal) {
  await lojaVisivel(lojaId, principal);
  const linhas = await painelRepo.periodosDisponiveis(lojaId);
  return {
    anos: [...new Set(linhas.map((l) => l.ano))].sort((a, b) => b - a),
    tipos: [...new Set(linhas.map((l) => l.tipo))].sort(),
  };
}

/**
 * Registra a consulta na trilha de auditoria.
 *
 * Num sistema de auditoria, "quem olhou o histórico de desempenho desta loja"
 * é informação de negócio — a mesma lógica que já faz `authorize` gravar todo
 * acesso negado. Os filtros aplicados viajam no `contexto` da MESMA linha, em
 * vez de virarem eventos próprios: cada troca de select geraria uma linha
 * numa tabela que nunca expira, e o custo não se pagaria.
 *
 * Falhar aqui não pode derrubar a consulta — mesmo compromisso (e mesmo
 * motivo) de `registrarNegacao` em `middlewares/authorize.js`.
 */
export function registrarConsulta({ loja, autor, filtros }) {
  return auditLogRepo
    .registrar({
      usuarioId: autor.id,
      usuarioNome: autor.nome,
      acao: ACAO_LOG.CONSULTAR,
      entidade: 'lojas',
      entidadeId: loja.id,
      contexto: {
        recurso: 'histórico de conformidade',
        filtros: {
          ano_inicio: filtros.ano_inicio ?? null,
          ano_fim: filtros.ano_fim ?? null,
          categoria: filtros.categoria ?? null,
          tipo: filtros.tipo ?? null,
        },
      },
      ip: autor.ip,
      userAgent: autor.userAgent,
    })
    .catch((erro) => getLogger().error({ erro }, 'falha ao registrar consulta de histórico'));
}

export default { montar, filtrosDisponiveis, registrarConsulta };
