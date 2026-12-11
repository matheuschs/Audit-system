import ncRepo from '../../repositories/naoConformidade.repository.js';
import configService from '../config/configService.js';
import { CHAVES } from '../../config/parametros.js';
import { normalizarLimite } from '../../repositories/base/paginacao.js';
import { comparar } from '../central/comparacao.js';
import {
  montarEscopoDaView, montarEscopoDeAuditoria, montarEscopoDeLoja, recorteCompleto,
} from '../calculo/recorte.js';

/**
 * Não conformidades em rede — a tela de INVESTIGAÇÃO.
 *
 * Divisão de responsabilidade:
 *
 *   · **Central** mostra "12 não conformidades, 3 críticas" e leva para cá.
 *   · **Esta página** mostra a lista completa, por gravidade, com
 *     reincidência — é onde se investiga.
 *   · **`/auditorias/:id/divergencias`** continua sendo onde se AGE sobre um
 *     item (recontar, editar a quantidade). Cada linha daqui leva
 *     para lá; nada disso é reimplementado.
 *
 * O recorte padrão é o APURADO E CONGELADO (auditoria FINALIZADA, RN-31) —
 * o mesmo da Central, para o total do cartão bater com o total da lista. O
 * filtro `status_auditoria` alarga isso para quem quiser ver o que ainda
 * está em andamento.
 */

function filtrosDaLista(filtros) {
  return {
    ...recorteCompleto(filtros),
    statusAuditoria: filtros.status_auditoria ?? null,
    classificacao: filtros.classificacao ?? null,
    statusTratativa: filtros.status_tratativa ?? null,
    q: filtros.q ?? null,
    ordenar: filtros.ordenar ?? null,
    cursor: filtros.cursor ?? null,
  };
}

/** Contadores por gravidade e classificação — Central e topo da página leem o mesmo. */
export async function resumo(filtros, principal) {
  const linha = await ncRepo.resumo(filtrosDaLista(filtros), montarEscopoDeAuditoria(principal));
  return montarResumo(linha);
}

export function montarResumo(linha) {
  const inteiro = (v) => Number(v ?? 0);
  return {
    total: inteiro(linha.total),
    tendencia: comparar(linha.total, linha.total_anterior, { sentido: 'menor_melhor' }),
    criticas: inteiro(linha.criticas),
    altas: inteiro(linha.altas),
    medias: inteiro(linha.medias),
    baixas: inteiro(linha.baixas),
    recentes: inteiro(linha.recentes),
    por_classificacao: {
      falta: inteiro(linha.faltas),
      sobra: inteiro(linha.sobras),
      nao_localizado: inteiro(linha.nao_localizados),
      inesperado: inteiro(linha.inesperados),
    },
    valor_absoluto_custo: linha.valor_absoluto_custo,
    // Lidos pela Central executiva (KPI de críticas e bloco de impacto
    // financeiro); a página de Não Conformidades os recebe sem usar.
    criticas_anterior: inteiro(linha.criticas_anterior),
    valor_absoluto_custo_anterior: linha.valor_absoluto_custo_anterior,
    faltas_custo: linha.faltas_custo,
    sobras_custo: linha.sobras_custo,
  };
}

/**
 * Resumo + reincidência: o cabeçalho analítico da página.
 *
 * Vem junto da mesma chamada porque são consultas pequenas sobre o mesmo
 * recorte. "Causas" (motivos das justificativas aprovadas) saiu em 18/11/2026,
 * com a justificativa.
 */
export async function panorama(filtros, principal) {
  const recorte = filtrosDaLista(filtros);
  const [minOcorrencias, janelaMeses] = await Promise.all([
    configService.resolverNumero(CHAVES.REINCIDENCIA_MIN_OCORRENCIAS, {}, 2),
    configService.resolverNumero(CHAVES.REINCIDENCIA_JANELA_MESES, {}, 12),
  ]);

  const [linhaResumo, reincidencias] = await Promise.all([
    ncRepo.resumo(recorte, montarEscopoDeAuditoria(principal)),
    ncRepo.reincidencias(montarEscopoDaView(principal), recorte, {
      minOcorrencias, janelaMeses, limite: 20,
    }),
  ]);

  return {
    periodo: { tipo: recorte.periodo, inicio: recorte.periodoInicio, fim: recorte.periodoFim },
    parametros: { reincidencia_min_ocorrencias: minOcorrencias, reincidencia_janela_meses: janelaMeses },
    resumo: montarResumo(linhaResumo),
    reincidencias: reincidencias.map(serializarReincidencia),
  };
}

/**
 * Uma entrada por loja do escopo, com os números da ÚLTIMA auditoria finalizada (congelados, RN-31),
 * a variação da acuracidade financeira desde a anterior e quantas auditorias a loja já tem. Loja sem
 * auditoria finalizada vem sem `ultima_auditoria`.
 */
export async function lojas(filtros, principal) {
  const linhas = await ncRepo.lojasComUltimaAuditoria(
    {
      regionalId: filtros.regional_id ?? null, uf: filtros.uf ?? null, q: filtros.q ?? null,
    },
    montarEscopoDeLoja(principal),
  );
  const num = (v) => (v === null || v === undefined ? null : Number(v));
  return {
    data: linhas.map((l) => {
      const fin = num(l.acuracidade_financeira_custo);
      const anterior = num(l.financeira_anterior);
      return {
        loja: {
          id: String(l.loja_id), codigo_loja: l.codigo_loja, nome_loja: l.nome_loja,
          uf: l.estado, cidade: l.cidade, canal: l.canal ?? null, regional: l.regional_nome ?? null,
        },
        total_auditorias: Number(l.total_auditorias),
        ultima_auditoria: l.ultima_auditoria_id === null ? null : {
          id: String(l.ultima_auditoria_id), numero: l.numero, tipo: l.tipo, finalizada_em: l.finalizada_em,
          acuracidade_sku: num(l.acuracidade_sku), acuracidade_financeira: fin,
          divergencias: Number(l.skus_divergentes), criticas: Number(l.criticas),
          impacto_absoluto_custo: num(l.divergencia_absoluta_custo),
          variacao_financeira: fin !== null && anterior !== null ? fin - anterior : null,
        },
      };
    }),
  };
}

export async function listar(filtros, principal) {
  const pagina = await ncRepo.listar(
    filtrosDaLista(filtros),
    montarEscopoDeAuditoria(principal),
    { limite: normalizarLimite(filtros.limit) },
  );
  return { ...pagina, data: pagina.data.map(serializar) };
}

/** Reincidência de rede, também usada pela Central para os alertas nomeados. */
export async function reincidencias(filtros, principal, { limite = 20 } = {}) {
  const [minOcorrencias, janelaMeses] = await Promise.all([
    configService.resolverNumero(CHAVES.REINCIDENCIA_MIN_OCORRENCIAS, {}, 2),
    configService.resolverNumero(CHAVES.REINCIDENCIA_JANELA_MESES, {}, 12),
  ]);
  const linhas = await ncRepo.reincidencias(montarEscopoDaView(principal), filtrosDaLista(filtros), {
    minOcorrencias, janelaMeses, limite,
  });
  return { parametros: { minOcorrencias, janelaMeses }, itens: linhas.map(serializarReincidencia) };
}

function serializar(linha) {
  return {
    item_resultado_id: Number(linha.item_resultado_id),
    classificacao: linha.classificacao,
    status_tratativa: linha.status_tratativa,
    criticidade: linha.criticidade_codigo
      ? {
        codigo: linha.criticidade_codigo,
        nome: linha.criticidade_nome,
        cor_hex: linha.criticidade_cor_hex,
      }
      : null,
    divergencia_quantidade: linha.divergencia_quantidade,
    valor_divergencia_custo: linha.valor_divergencia_custo,
    custo_estimado: linha.custo_estimado,
    setores_bipados: (linha.setores_bipados ?? []).map((x) => ({
      id: String(x.id), codigo: x.codigo, nome: x.nome,
    })),
    produto: {
      id: Number(linha.produto_id),
      codigo_produto: linha.codigo_produto,
      descricao: linha.produto_descricao,
    },
    auditoria: {
      id: Number(linha.auditoria_id),
      numero: linha.auditoria_numero,
      status: linha.auditoria_status,
    },
    loja: {
      id: Number(linha.loja_id),
      codigo_loja: linha.codigo_loja,
      nome_loja: linha.nome_loja,
      regional: linha.regional_id ? { id: Number(linha.regional_id), nome: linha.regional_nome } : null,
    },
    ocorrido_em: linha.ocorrido_em,
    // Quantas auditorias DIFERENTES desta loja já tiveram este produto
    // divergindo (RN-26). É o que transforma uma linha isolada em "de novo".
    ocorrencias_na_loja: Number(linha.ocorrencias_na_loja ?? 0),
  };
}

function serializarReincidencia(linha) {
  return {
    produto_id: Number(linha.produto_id),
    codigo_produto: linha.codigo_produto,
    produto_descricao: linha.produto_descricao,
    loja_id: Number(linha.loja_id),
    codigo_loja: linha.codigo_loja,
    nome_loja: linha.nome_loja,
    ocorrencias: Number(linha.ocorrencias),
    ultima_ocorrencia: linha.ultima_ocorrencia,
    valor_absoluto_custo: linha.valor_absoluto_custo,
  };
}

export default { resumo, panorama, listar, reincidencias, montarResumo, lojas };