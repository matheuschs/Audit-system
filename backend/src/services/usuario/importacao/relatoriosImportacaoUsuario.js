import ExcelJS from 'exceljs';

/**
 * Arquivos gerados ao FIM da importação — nunca durante, e nenhum dos dois
 * é persistido em disco (ambos são `writeBuffer()` na resposta HTTP).
 */

/**
 * Planilha de credenciais: nome, e-mail e senha provisória de cada usuário
 * CRIADO nesta importação. Existe só entre a confirmação e o primeiro
 * download (ou 30 minutos, o que vier primeiro) — ver
 * `importacaoUsuarioService.js#credenciais`. Nunca é gravada no banco.
 */
export async function gerarRelatorioCredenciais(linhas) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'StockLens';
  workbook.created = new Date();

  const aba = workbook.addWorksheet('Credenciais');
  aba.columns = [
    { header: 'Nome', key: 'nome', width: 30 },
    { header: 'E-mail', key: 'email', width: 34 },
    { header: 'Senha provisória', key: 'senha', width: 20 },
  ];
  aba.getRow(1).font = { bold: true };
  aba.addRows(linhas);

  const aviso = workbook.addWorksheet('Aviso');
  aviso.columns = [{ header: 'Leia antes de distribuir', key: 'texto', width: 100 }];
  aviso.getRow(1).font = { bold: true };
  aviso.addRows([
    { texto: 'Este arquivo só pode ser baixado uma vez e não fica salvo no sistema.' },
    { texto: 'Cada usuário precisa trocar a senha provisória no primeiro acesso.' },
    { texto: 'Exclua este arquivo depois de entregar as credenciais às pessoas corretas.' },
  ]);

  return workbook.xlsx.writeBuffer();
}

/**
 * Planilha das linhas que NÃO resultaram em usuário criado — para corrigir
 * e reenviar (seção 47 do pedido: "baixar relatório de erros").
 */
export async function gerarRelatorioErros(linhas) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'StockLens';
  workbook.created = new Date();

  const aba = workbook.addWorksheet('Não importados');
  aba.columns = [
    { header: 'Linha', key: 'linha', width: 8 },
    { header: 'Nome', key: 'nome', width: 30 },
    { header: 'E-mail', key: 'email', width: 34 },
    { header: 'Situação', key: 'situacao', width: 16 },
    { header: 'Motivo', key: 'mensagem', width: 60 },
  ];
  aba.getRow(1).font = { bold: true };
  aba.addRows(linhas);

  return workbook.xlsx.writeBuffer();
}

export default { gerarRelatorioCredenciais, gerarRelatorioErros };
