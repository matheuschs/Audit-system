import ExcelJS from 'exceljs';

/**
 * Planilhas de exportação — `exceljs`, sem estilo além do essencial (cabeçalho
 * em negrito, largura de coluna). O consumidor típico é quem vai levar isto
 * para uma reunião ou anexar num e-mail, não uma peça de identidade visual —
 * PDF com identidade visual é item da Fase 8 (docs/09), não desta.
 */

function planilha(workbook, titulo, colunas, linhas) {
  const aba = workbook.addWorksheet(titulo);
  aba.columns = colunas;
  aba.getRow(1).font = { bold: true };
  aba.addRows(linhas);
  return aba;
}

/** Relatório final de UMA auditoria — várias abas. */
export async function relatorioAuditoriaXlsx(relatorio) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'StockLens';
  workbook.created = new Date();

  const a = relatorio.auditoria;
  planilha(workbook, 'Resumo', [
    { header: 'Campo', key: 'campo', width: 32 },
    { header: 'Valor', key: 'valor', width: 40 },
  ], [
    { campo: 'Auditoria', valor: a.numero },
    { campo: 'Loja', valor: `${a.loja.codigo_loja} — ${a.loja.nome_loja}` },
    { campo: 'Status', valor: a.status },
    { campo: 'Provisório', valor: relatorio.provisorio ? 'Sim — auditoria ainda não finalizada' : 'Não' },
    { campo: 'Total de SKUs', valor: relatorio.indicadores.total_skus ?? null },
    { campo: 'SKUs divergentes', valor: relatorio.indicadores.skus_divergentes ?? null },
    { campo: 'Acuracidade (unidades, %)', valor: relatorio.indicadores.acuracidade_sku ?? null },
    { campo: 'Acuracidade financeira (%)', valor: relatorio.indicadores.acuracidade_financeira_custo ?? null },
    { campo: 'Divergência líquida (custo)', valor: relatorio.indicadores.divergencia_liquida_custo ?? null },
    { campo: 'Divergência absoluta (custo)', valor: relatorio.indicadores.divergencia_absoluta_custo ?? null },
  ]);

  planilha(workbook, 'Itens', [
    { header: 'Código', key: 'codigo', width: 16 },
    { header: 'Descrição', key: 'descricao', width: 40 },
    { header: 'Teórico ajustado', key: 'teorico', width: 16 },
    { header: 'Contado', key: 'contado', width: 12 },
    { header: 'Diferença', key: 'diferenca', width: 12 },
    { header: 'Impacto (custo)', key: 'impacto', width: 16 },
    { header: 'Classificação', key: 'classificacao', width: 22 },
    { header: 'Criticidade', key: 'criticidade', width: 14 },
    { header: 'Tratativa', key: 'tratativa', width: 16 },
  ], relatorio.itens.map((i) => ({
    codigo: i.produto.codigo_produto,
    descricao: i.produto.descricao,
    teorico: i.teorico.quantidade_teorica_ajustada,
    contado: i.contagens.final,
    diferenca: i.divergencia.quantidade,
    impacto: i.divergencia.valor_custo,
    classificacao: i.classificacao,
    criticidade: i.criticidade?.nome ?? '—',
    tratativa: i.status_tratativa,
  })));

  // `serializarJustificativa` não carrega o produto (não precisa — nas rotas
  // normais ele já vem do :produtoId da URL). Aqui cruzamos pelo
  // item_resultado_id com a aba "Itens", que tem a lista completa.
  const produtoPorItem = new Map(relatorio.itens.map((i) => [i.id, i.produto]));

  planilha(workbook, 'Justificativas', [
    { header: 'Produto', key: 'produto', width: 40 },
    { header: 'Motivo', key: 'motivo', width: 24 },
    { header: 'Observação', key: 'observacao', width: 50 },
    { header: 'Autor', key: 'autor', width: 22 },
    { header: 'Status', key: 'status', width: 14 },
    { header: 'Parecer', key: 'parecer', width: 40 },
  ], relatorio.justificativas.map((j) => ({
    produto: produtoPorItem.get(j.item_resultado_id)?.descricao ?? '',
    motivo: j.motivo?.nome ?? '',
    observacao: j.observacao ?? '',
    autor: j.usuario?.nome ?? '',
    status: j.status,
    parecer: j.avaliacao?.parecer ?? '',
  })));

  planilha(workbook, 'Aprovações', [
    { header: 'Etapa', key: 'etapa', width: 16 },
    { header: 'Decisão', key: 'decisao', width: 14 },
    { header: 'Responsável', key: 'responsavel', width: 22 },
    { header: 'Decidida em', key: 'decidida_em', width: 22 },
    { header: 'Observação', key: 'observacao', width: 50 },
  ], relatorio.aprovacoes.map((ap) => ({
    etapa: ap.etapa,
    decisao: ap.decisao,
    responsavel: ap.usuario?.nome ?? '',
    decidida_em: ap.decidida_em,
    observacao: ap.observacao ?? '',
  })));

  return workbook.xlsx.writeBuffer();
}

/** Exportação em rede — divergências confirmadas de várias auditorias/lojas. */
export async function divergenciasXlsx(linhas) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'StockLens';
  workbook.created = new Date();

  planilha(workbook, 'Divergências', [
    { header: 'Loja', key: 'loja', width: 30 },
    { header: 'Auditoria', key: 'auditoria', width: 16 },
    { header: 'Produto', key: 'produto', width: 40 },
    { header: 'Classificação', key: 'classificacao', width: 18 },
    { header: 'Criticidade', key: 'criticidade', width: 14 },
    { header: 'Valor (custo)', key: 'valor_custo', width: 16 },
    { header: 'Valor (venda)', key: 'valor_venda', width: 16 },
    { header: 'Finalizada em', key: 'finalizada_em', width: 22 },
  ], linhas);

  return workbook.xlsx.writeBuffer();
}

/**
 * Trilha de auditoria do sistema (seção 42).
 *
 * Uma coluna por pergunta que a trilha existe para responder — quem, o quê,
 * onde, quando, antes, depois — mais IP e user agent, que não cabem na tela
 * mas são o que uma investigação de verdade acaba precisando.
 */
export async function trilhaAuditoriaXlsx(linhas) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'StockLens';
  workbook.created = new Date();

  planilha(workbook, 'Trilha de auditoria', [
    { header: 'ID', key: 'id', width: 10 },
    { header: 'Data/hora', key: 'data_hora', width: 22 },
    { header: 'Usuário', key: 'usuario', width: 28 },
    { header: 'Módulo', key: 'modulo', width: 16 },
    { header: 'Ação', key: 'acao', width: 18 },
    { header: 'Registro', key: 'registro', width: 34 },
    { header: 'Resumo', key: 'resumo', width: 36 },
    { header: 'Auditoria', key: 'auditoria', width: 18 },
    { header: 'Valor anterior', key: 'anterior', width: 40 },
    { header: 'Novo valor', key: 'novo', width: 40 },
    { header: 'IP', key: 'ip', width: 16 },
    { header: 'User agent', key: 'user_agent', width: 40 },
  ], linhas);

  return workbook.xlsx.writeBuffer();
}

/**
 * Histórico de conformidade de uma loja (seção 32-B).
 *
 * Duas abas porque são duas granularidades: a evolução anual da loja e o
 * recorte por categoria. Espremer as duas numa planilha só obrigaria a
 * repetir o ano em cada linha de categoria e a inventar uma coluna "tipo de
 * linha" para separá-las — que é exatamente o formato que ninguém consegue
 * usar numa tabela dinâmica depois.
 */
export async function historicoConformidadeXlsx({ loja, anos, categorias }) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'StockLens';
  workbook.created = new Date();

  planilha(workbook, `Evolução ${loja.codigo_loja}`.slice(0, 31), [
    { header: 'Ano', key: 'ano', width: 10 },
    { header: 'Conformidade (unidades, %)', key: 'conformidade', width: 18 },
    { header: 'Acuracidade financeira (%)', key: 'financeira', width: 26 },
    { header: 'Auditorias', key: 'auditorias', width: 12 },
    { header: 'SKUs auditados', key: 'total_skus', width: 16 },
    { header: 'SKUs divergentes', key: 'divergentes', width: 18 },
    { header: 'Divergência absoluta (custo)', key: 'divergencia', width: 28 },
  ], anos);

  planilha(workbook, 'Categorias', [
    { header: 'Categoria', key: 'categoria', width: 28 },
    { header: 'Ano', key: 'ano', width: 10 },
    { header: 'Conformidade (unidades, %)', key: 'conformidade', width: 18 },
    { header: 'Itens auditados', key: 'total_itens', width: 16 },
  ], categorias);

  return workbook.xlsx.writeBuffer();
}

export default {
  relatorioAuditoriaXlsx,
  divergenciasXlsx,
  trilhaAuditoriaXlsx,
  historicoConformidadeXlsx,
};
