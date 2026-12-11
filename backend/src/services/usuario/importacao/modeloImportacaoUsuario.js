import ExcelJS from 'exceljs';

import { PERFIS } from '../../../config/constants.js';
import { CAMPOS } from './colunasUsuario.js';

/**
 * Planilha modelo da importação de usuários.
 * Gerada a partir de `CAMPOS`, não escrita à mão, para nunca ficar
 * desatualizada em relação ao que o validador de fato aceita.
 */

const AJUDA = {
  Nome: 'Nome completo do colaborador.',
  'E-mail': 'E-mail único no sistema. Duas linhas com o mesmo e-mail são recusadas, e um '
    + 'e-mail já cadastrado é ignorado na importação (o usuário existente não é alterado).',
  Matrícula: 'Código do colaborador no RH, se houver. Também precisa ser única.',
  'Telefone / WhatsApp': 'Usado para notificações por WhatsApp. Informe com DDD — '
    + 'ex.: (88) 9 9999-8888. Deixe em branco se não houver.',
  Cargo: 'Usado só para SUGERIR o perfil de acesso (não é salvo no cadastro do usuário). '
    + 'Ex.: "Auditor", "Gestor de Auditoria", "Gestor da Loja". Cargos não reconhecidos '
    + 'ficam marcados para revisão manual — nunca é feito um chute.',
  'Perfil no sistema': `Opcional. Preencha com o código exato (${Object.values(PERFIS).join(', ')}) `
    + 'quando quiser decidir o perfil diretamente, em vez de depender do Cargo. Qualquer perfil '
    + 'sugerido como Administrador SEMPRE exige confirmação manual na tela de revisão — nunca é '
    + 'concedido automaticamente.',
  Regional: 'Código ou nome da regional, se o perfil precisar de escopo regional.',
  'Unidade / Loja': 'Código ou nome da loja, se o perfil precisar de escopo por unidade '
    + '(ex.: Gestor da Loja). Uma unidade não encontrada ou ambígua fica marcada para revisão.',
  Status: 'Ativo (padrão) ou Inativo.',
};

const EXEMPLO_1 = {
  nome: 'Ana Teixeira',
  email: 'ana.teixeira@example.com',
  matricula: '10234',
  telefone: '(88) 9 9999-8888',
  cargo: 'Auditor',
  perfil: '',
  regional: 'CE',
  unidade: '',
  status: 'Ativo',
};

const EXEMPLO_2 = {
  nome: 'João Pedro Lima',
  email: 'fabio.nogueira@example.com',
  matricula: '10235',
  telefone: '',
  cargo: 'Gestor da Loja',
  perfil: '',
  regional: '',
  unidade: 'Iguatu',
  status: 'Ativo',
};

const OBSERVACOES = [
  {
    coluna: 'Senha / credenciais',
    obrigatoria: 'Não se aplica',
    ajuda: 'A planilha NUNCA transporta senha. O sistema gera uma senha provisória para '
      + 'cada usuário criado, entregue ao Administrador que fez a importação em um arquivo '
      + 'próprio, disponível uma única vez após a confirmação.',
  },
  {
    coluna: 'E-mail já cadastrado',
    obrigatoria: '—',
    ajuda: 'Linhas cujo e-mail já existe são apenas informadas, e o usuário existente não é '
      + 'alterado. Para editar um usuário existente, use a tela de Usuários.',
  },
  {
    coluna: 'Perfil Administrador',
    obrigatoria: '—',
    ajuda: 'Nunca é concedido automaticamente. Mesmo com o Cargo ou o Perfil indicando '
      + 'Administrador, a tela de revisão exige uma confirmação explícita antes de importar.',
  },
];

export async function gerarModeloImportacaoUsuarios() {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'StockLens';
  workbook.created = new Date();

  const campos = Object.entries(CAMPOS);

  const aba = workbook.addWorksheet('Usuários');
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
  instrucoes.addRows([
    ...campos.map(([, def]) => ({
      coluna: def.rotulo,
      obrigatoria: def.obrigatorio ? 'Sim' : 'Não',
      ajuda: AJUDA[def.rotulo] ?? '',
    })),
    {},
    ...OBSERVACOES,
  ]);

  const perfis = workbook.addWorksheet('Perfis disponíveis');
  perfis.columns = [
    { header: 'Código', key: 'codigo', width: 22 },
  ];
  perfis.getRow(1).font = { bold: true };
  perfis.addRows(Object.values(PERFIS).map((codigo) => ({ codigo })));

  return workbook.xlsx.writeBuffer();
}

export default { gerarModeloImportacaoUsuarios };
