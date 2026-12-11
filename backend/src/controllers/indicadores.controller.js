import dashboardService from '../services/indicadores/dashboardService.js';
import rankingService from '../services/indicadores/rankingService.js';
import historicoService from '../services/indicadores/historicoConformidadeService.js';
import auditLogService from '../services/log/auditLogService.js';
import painelRepo from '../repositories/painelIndicadores.repository.js';
import cacheService from '../services/cache/cacheService.js';
import { montarCsv } from '../services/relatorios/exportadores/csv.js';
import { historicoConformidadeXlsx } from '../services/relatorios/exportadores/xlsx.js';
import { historicoConformidadePdf } from '../services/relatorios/exportadores/pdf.js';
import { dadosValidados } from '../middlewares/validate.js';

/** Dashboard executivo, rankings e evolução por loja (Fase 6). */

const CONTENT_TYPE = Object.freeze({
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
  pdf: 'application/pdf',
});

/** Dados do autor da ação, para a trilha de auditoria. */
function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export async function dashboardExecutivo(req, res) {
  const filtros = dadosValidados(req, 'query');
  res.json(await dashboardService.executivo(filtros, req.principal));
}

export async function evolucaoConformidade(req, res) {
  const filtros = dadosValidados(req, 'query');
  res.json(await dashboardService.evolucaoConformidade(filtros, req.principal));
}

export async function rankingLojas(req, res) {
  const filtros = dadosValidados(req, 'query');
  const data = await rankingService.lojas(filtros, req.principal);
  res.json({ data });
}

export async function rankingProdutos(req, res) {
  const filtros = dadosValidados(req, 'query');
  const data = await rankingService.produtos(filtros, req.principal);
  res.json({ data });
}

export async function evolucaoLoja(req, res) {
  const { lojaId } = dadosValidados(req, 'params');
  const filtros = dadosValidados(req, 'query');
  const dados = await rankingService.evolucaoLoja(lojaId, filtros, req.principal);
  res.json(dados);
}

/**
 * Histórico de conformidade da loja, por ano (seção 32-B).
 *
 * A consulta entra na trilha de auditoria: num sistema de auditoria, quem
 * leu o histórico de desempenho de qual loja é informação de negócio. Os
 * filtros aplicados viajam no contexto da MESMA linha — cada troca de select
 * virando um evento próprio inundaria uma tabela que nunca expira.
 */
export async function historicoConformidade(req, res) {
  const { lojaId } = dadosValidados(req, 'params');
  const filtros = dadosValidados(req, 'query');
  const dados = await historicoService.montar(lojaId, filtros, req.principal);

  // Aguardado, não disparado e esquecido: a trilha precisa estar gravada
  // ANTES de o dado sair para quem pediu, senão existe uma janela em que a
  // consulta aconteceu e o registro dela não — e uma trilha com janelas não
  // é trilha. O custo é um INSERT (~1ms) sobre três consultas agregadas que
  // já rodaram. Erro ao gravar continua não derrubando a leitura.
  await historicoService.registrarConsulta({ loja: dados.loja, autor: autorDe(req), filtros });

  res.json(dados);
}

/** Anos e tipos de auditoria que ESTA loja possui — alimenta os selects. */
export async function filtrosHistorico(req, res) {
  const { lojaId } = dadosValidados(req, 'params');
  res.json(await historicoService.filtrosDisponiveis(lojaId, req.principal));
}

export async function exportarHistorico(req, res) {
  const { lojaId } = dadosValidados(req, 'params');
  const filtros = dadosValidados(req, 'query');
  const dados = await historicoService.montar(lojaId, filtros, req.principal);

  const anos = dados.serie.map((p) => ({
    ano: p.ano,
    conformidade: p.pontuacao,
    financeira: p.acuracidade_financeira,
    auditorias: p.total_auditorias,
    total_skus: p.total_skus,
    divergentes: p.skus_divergentes,
    divergencia: p.divergencia_absoluta_custo,
  }));

  // Uma linha por categoria×ano COM DADO. Ano sem auditoria não vira linha
  // com zeros: numa planilha, célula vazia e zero são lidos como coisas
  // diferentes por quem soma a coluna depois.
  const categorias = dados.categorias.flatMap((c) => c.historico
    .filter((h) => h.pontuacao !== null)
    .map((h) => ({
      categoria: c.categoria,
      ano: h.ano,
      conformidade: h.pontuacao,
      total_itens: h.total_itens,
    })));

  await auditLogService.registrarExportacao({
    recurso: `histórico de conformidade da loja ${dados.loja.codigo_loja}`,
    formato: filtros.formato,
    autor: autorDe(req),
    total: anos.length,
    filtros: {
      ano_inicio: filtros.ano_inicio ?? null,
      ano_fim: filtros.ano_fim ?? null,
      categoria: filtros.categoria ?? null,
      tipo: filtros.tipo ?? null,
    },
  });

  const arquivo = `historico-conformidade-${dados.loja.codigo_loja}.${filtros.formato}`;
  res.set('Content-Disposition', `attachment; filename="${encodeURIComponent(arquivo)}"`);
  res.set('Content-Type', CONTENT_TYPE[filtros.formato]);

  if (filtros.formato === 'xlsx') {
    res.send(Buffer.from(await historicoConformidadeXlsx({ loja: dados.loja, anos, categorias })));
    return;
  }

  if (filtros.formato === 'pdf') {
    res.send(await historicoConformidadePdf({ loja: dados.loja, anos, categorias }));
    return;
  }

  // BOM: sem ele o Excel no Windows lê acento errado num CSV UTF-8 — mesmo
  // motivo dos demais exports do sistema.
  res.send(`﻿${montarCsv(
    ['Ano', 'Conformidade (unidades, %)', 'Acuracidade financeira (%)', 'Auditorias',
      'SKUs auditados', 'SKUs divergentes', 'Divergência absoluta (custo)'],
    anos.map((a) => [
      a.ano, a.conformidade, a.financeira, a.auditorias,
      a.total_skus, a.divergentes, a.divergencia,
    ]),
  )}`);
}

/**
 * Força a atualização da view de divergências confirmadas fora do fluxo
 * normal (que já atualiza sozinho a cada encerramento) — útil depois de uma
 * carga de dados manual, ou se um refresh anterior falhou silenciosamente.
 */
export async function atualizarReincidencia(req, res) {
  await painelRepo.atualizarDivergenciasConfirmadas();
  // Quem pediu o refresh manual quer ver o resultado agora, não esperar o
  // TTL do cache de dashboard vencer sozinho.
  await cacheService.invalidarDerivadosDeAuditoria();
  res.status(204).end();
}

export default {
  dashboardExecutivo,
  evolucaoConformidade,
  rankingLojas,
  rankingProdutos,
  evolucaoLoja,
  historicoConformidade,
  filtrosHistorico,
  exportarHistorico,
  atualizarReincidencia,
};
