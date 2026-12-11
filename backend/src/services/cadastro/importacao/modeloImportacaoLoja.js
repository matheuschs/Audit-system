import ExcelJS from 'exceljs';

import cadastrosBasicosRepo from '../../../repositories/cadastrosBasicos.repository.js';
import { UFS_VALIDAS } from '../../../utils/uf.js';
import { CAMPOS } from './colunasLoja.js';

/**
 * Planilha modelo da importação de lojas.
 * Mesmo desenho de `usuario/importacao/modeloImportacaoUsuario.js`: gerada a
 * partir de `CAMPOS`, não escrita à mão, para nunca ficar desatualizada em
 * relação ao que o validador de fato aceita. Duas abas extras (Regionais e
 * Marcas disponíveis), consultadas no banco no momento da geração, porque
 * Regional/Marca são resolvidas por texto livre contra o cadastro real —
 * mostrar as opções existentes evita que a pessoa digite um nome que nunca
 * vai casar.
 */

const TIPOS_LOJA = ['PROPRIA', 'FRANQUIA', 'QUIOSQUE', 'CD', 'OUTRO'];
const STATUS_LOJA = ['ATIVA', 'INATIVA', 'EM_IMPLANTACAO', 'ENCERRADA'];

const AJUDA = {
  'Código da loja': 'Como a loja é identificada no ERP. Único no sistema — duas linhas com o '
    + 'mesmo código são recusadas, e um código já cadastrado é apenas informado (a loja '
    + 'existente não é alterada).',
  'Nome da loja': 'Razão social ou nome pelo qual a loja é conhecida internamente.',
  'Nome fantasia': 'Opcional.',
  'Responsável da loja': 'Opcional. Nome da pessoa responsável (líder) pela loja.',
  CNPJ: 'Com ou sem pontuação. Os dígitos verificadores são conferidos.',
  Regional: `Código ou nome de uma regional já cadastrada (ver aba "Regionais disponíveis"). `
    + 'Texto que não casar com nenhuma regional existente fica marcado para revisão manual — '
    + 'nunca é criada uma regional nova pela importação.',
  Marca: `Código ou nome de uma marca já cadastrada (ver aba "Marcas disponíveis"). Mesma regra `
    + 'da Regional: nunca é criada uma marca nova pela importação.',
  UF: `Sigla de duas letras. Válidas: ${UFS_VALIDAS.join(', ')}.`,
  Cidade: 'Opcional.',
  Endereço: 'Opcional.',
  CEP: 'Opcional. Informe só os 8 dígitos, com ou sem traço.',
  Tipo: `Opcional. Um de: ${TIPOS_LOJA.join(', ')}. Padrão: PROPRIA.`,
  Status: `Opcional. Um de: ${STATUS_LOJA.join(', ')}. Padrão: ATIVA.`,
  'Fuso horário': 'Opcional. Ex.: America/Sao_Paulo. Padrão: America/Sao_Paulo.',
  Observações: 'Opcional.',
};

const EXEMPLO_1 = {
  codigo_loja: 'LJ001',
  nome_loja: 'Loja Centro',
  nome_fantasia: 'Perfumaria Centro',
  cnpj: '',
  regional: '',
  marca: '',
  estado: 'CE',
  cidade: 'Fortaleza',
  endereco: 'Av. Principal, 100',
  cep: '',
  tipo_loja: 'PROPRIA',
  status: 'ATIVA',
  timezone: '',
  observacoes: '',
};

const EXEMPLO_2 = {
  codigo_loja: 'LJ002',
  nome_loja: 'Loja Shopping Iguatemi',
  nome_fantasia: '',
  cnpj: '',
  regional: '',
  marca: '',
  estado: 'CE',
  cidade: 'Fortaleza',
  endereco: '',
  cep: '',
  tipo_loja: 'FRANQUIA',
  status: 'EM_IMPLANTACAO',
  timezone: '',
  observacoes: '',
};

export async function gerarModeloImportacaoLojas() {
  const [regionais, marcas] = await Promise.all([
    cadastrosBasicosRepo.regionais.listar(),
    cadastrosBasicosRepo.marcas.listar(),
  ]);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'StockLens';
  workbook.created = new Date();

  const campos = Object.entries(CAMPOS);

  const aba = workbook.addWorksheet('Lojas');
  aba.columns = campos.map(([campo, def]) => ({
    header: def.obrigatorio ? `${def.rotulo} *` : def.rotulo,
    key: campo,
    width: Math.max(18, def.rotulo.length + 6),
  }));
  aba.getRow(1).font = { bold: true };
  aba.addRow(EXEMPLO_1);
  aba.addRow(EXEMPLO_2);

  const instrucoes = workbook.addWorksheet('Instruções');
  instrucoes.columns = [
    { header: 'Coluna', key: 'coluna', width: 26 },
    { header: 'Obrigatória', key: 'obrigatoria', width: 14 },
    { header: 'O que preencher', key: 'ajuda', width: 90 },
  ];
  instrucoes.getRow(1).font = { bold: true };
  instrucoes.addRows(campos.map(([, def]) => ({
    coluna: def.rotulo,
    obrigatoria: def.obrigatorio ? 'Sim' : 'Não',
    ajuda: AJUDA[def.rotulo] ?? '',
  })));

  const regionaisAba = workbook.addWorksheet('Regionais disponíveis');
  regionaisAba.columns = [
    { header: 'Código', key: 'codigo', width: 16 },
    { header: 'Nome', key: 'nome', width: 32 },
  ];
  regionaisAba.getRow(1).font = { bold: true };
  regionaisAba.addRows(regionais.map((r) => ({ codigo: r.codigo, nome: r.nome })));

  const marcasAba = workbook.addWorksheet('Marcas disponíveis');
  marcasAba.columns = [
    { header: 'Código', key: 'codigo', width: 16 },
    { header: 'Nome', key: 'nome', width: 32 },
  ];
  marcasAba.getRow(1).font = { bold: true };
  marcasAba.addRows(marcas.map((m) => ({ codigo: m.codigo, nome: m.nome })));

  return workbook.xlsx.writeBuffer();
}

export default { gerarModeloImportacaoLojas };
