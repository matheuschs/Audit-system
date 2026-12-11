import relatorioService from '../services/relatorios/relatorioAuditoriaService.js';
import auditLogService from '../services/log/auditLogService.js';
import { montarCsv } from '../services/relatorios/exportadores/csv.js';
import { divergenciasXlsx, relatorioAuditoriaXlsx } from '../services/relatorios/exportadores/xlsx.js';
import { divergenciasPdf, relatorioAuditoriaPdf } from '../services/relatorios/exportadores/pdf.js';
import { dadosValidados } from '../middlewares/validate.js';

/**
 * Relatório final de uma auditoria e a exportação de divergências em rede
 * (Fase 6: xlsx/csv; Fase 8+: pdf com identidade visual, seção 39).
 */

const CONTENT_TYPE = Object.freeze({
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
  pdf: 'application/pdf',
});

function nomeArquivo(base, formato) {
  return `${base}.${formato}`;
}

/** Dados do autor da ação, para a trilha de auditoria. */
function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export async function relatorioAuditoria(req, res) {
  const { id } = dadosValidados(req, 'params');
  const relatorio = await relatorioService.montar(id, req.principal);
  res.json(relatorio);
}

export async function exportarRelatorioAuditoria(req, res) {
  const { id } = dadosValidados(req, 'params');
  const { formato } = dadosValidados(req, 'query');
  const relatorio = await relatorioService.montar(id, req.principal);

  // Exportar tira o dado da tela e o transforma num arquivo que circula por
  // e-mail — a trilha precisa registrar isso tanto quanto registra uma
  // alteração de cadastro (seção 15).
  await auditLogService.registrarExportacao({
    recurso: `relatório da auditoria ${relatorio.auditoria.numero}`,
    formato,
    autor: autorDe(req),
    auditoriaId: id,
    total: relatorio.itens.length,
  });

  const arquivo = nomeArquivo(`relatorio-${relatorio.auditoria.numero}`, formato);
  res.set('Content-Disposition', `attachment; filename="${encodeURIComponent(arquivo)}"`);
  res.set('Content-Type', CONTENT_TYPE[formato]);

  if (formato === 'xlsx') {
    res.send(Buffer.from(await relatorioAuditoriaXlsx(relatorio)));
    return;
  }
  if (formato === 'pdf') {
    res.send(await relatorioAuditoriaPdf(relatorio));
    return;
  }

  // BOM: sem ele, o Excel no Windows lê acento errado num CSV UTF-8 — e a
  // audiência deste export é exatamente essa planilha, não um parser CSV.
  res.send(`﻿${montarCsv(
    ['Código', 'Descrição', 'Teórico ajustado', 'Contado', 'Diferença', 'Impacto (custo)', 'Classificação', 'Criticidade', 'Tratativa'],
    relatorio.itens.map((i) => [
      i.produto.codigo_produto, i.produto.descricao,
      i.teorico.quantidade_teorica_ajustada, i.contagens.final, i.divergencia.quantidade,
      i.divergencia.valor_custo, i.classificacao, i.criticidade?.nome ?? '', i.status_tratativa,
    ]),
  )}`);
}

export async function exportarDivergencias(req, res) {
  const filtros = dadosValidados(req, 'query');
  const linhas = await relatorioService.exportarDivergencias(filtros, req.principal);

  await auditLogService.registrarExportacao({
    recurso: 'divergências da rede',
    formato: filtros.formato,
    autor: autorDe(req),
    total: linhas.length,
    filtros: {
      regional_id: filtros.regional_id ?? null,
      marca_id: filtros.marca_id ?? null,
      uf: filtros.uf ?? null,
      periodo_inicio: filtros.periodo_inicio ?? null,
      periodo_fim: filtros.periodo_fim ?? null,
    },
  });

  const arquivo = nomeArquivo('divergencias', filtros.formato);
  res.set('Content-Disposition', `attachment; filename="${encodeURIComponent(arquivo)}"`);
  res.set('Content-Type', CONTENT_TYPE[filtros.formato]);

  if (filtros.formato === 'xlsx') {
    res.send(Buffer.from(await divergenciasXlsx(linhas.map((l) => ({
      loja: `${l.codigo_loja} — ${l.nome_loja}`,
      auditoria: l.auditoria_numero,
      produto: `${l.codigo_produto} — ${l.produto_descricao}`,
      classificacao: l.classificacao,
      criticidade: l.criticidade_codigo ?? '',
      valor_custo: l.valor_divergencia_custo,
      valor_venda: l.valor_divergencia_venda,
      finalizada_em: l.finalizada_em,
    })))));
    return;
  }
  if (filtros.formato === 'pdf') {
    const descricaoFiltro = [
      filtros.regional_id ? `regional ${filtros.regional_id}` : null,
      filtros.marca_id ? `marca ${filtros.marca_id}` : null,
      filtros.uf ? `UF ${filtros.uf}` : null,
      filtros.periodo_inicio || filtros.periodo_fim
        ? `${filtros.periodo_inicio ?? '…'} a ${filtros.periodo_fim ?? '…'}` : null,
    ].filter(Boolean).join(' · ') || null;
    res.send(await divergenciasPdf(linhas, { filtroDescricao: descricaoFiltro }));
    return;
  }

  res.send(`﻿${montarCsv(
    ['Loja', 'Auditoria', 'Produto', 'Descrição', 'Classificação', 'Criticidade', 'Valor (custo)', 'Valor (venda)', 'Finalizada em'],
    linhas.map((l) => [
      l.codigo_loja, l.auditoria_numero, l.codigo_produto, l.produto_descricao,
      l.classificacao, l.criticidade_codigo ?? '', l.valor_divergencia_custo, l.valor_divergencia_venda,
      l.finalizada_em,
    ]),
  )}`);
}

export default {
  relatorioAuditoria,
  exportarRelatorioAuditoria,
  exportarDivergencias,
};
