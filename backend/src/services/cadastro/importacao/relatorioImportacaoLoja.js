import ExcelJS from 'exceljs';

/**
 * Relatório gerado ao FIM da importação — nunca durante, e nunca persistido
 * em disco (`writeBuffer()` direto na resposta HTTP).
 *
 * Diferente de `usuario/importacao/relatoriosImportacaoUsuario.js`, loja não
 * tem conceito de credenciais — só o relatório de linhas não importadas.
 */

/**
 * Planilha das linhas que NÃO resultaram em loja criada — para corrigir e
 * reenviar.
 */
export async function gerarRelatorioErros(linhas) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'StockLens';
  workbook.created = new Date();

  const aba = workbook.addWorksheet('Não importadas');
  aba.columns = [
    { header: 'Linha', key: 'linha', width: 8 },
    { header: 'Código', key: 'codigo_loja', width: 16 },
    { header: 'Nome da loja', key: 'nome_loja', width: 32 },
    { header: 'Situação', key: 'situacao', width: 18 },
    { header: 'Motivo', key: 'mensagem', width: 60 },
  ];
  aba.getRow(1).font = { bold: true };
  aba.addRows(linhas);

  return workbook.xlsx.writeBuffer();
}

export default { gerarRelatorioErros };
