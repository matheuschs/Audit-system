import { normalizarNome } from '../../importacao/mapeamentoService.js';

/**
 * Colunas aceitas na importação em massa de usuários e seus sinônimos.
 *
 * Diferente da importação de SKUs (`colunasProduto.js`), aqui existe uma TELA
 * de mapeamento (seção 12 do pedido) — a planilha normalmente não vem do
 * modelo baixado pelo sistema, e sim de um RH/ERP com nomes de coluna
 * próprios ("Nome Completo", "E-mail Corporativo", "Celular"…). Os sinônimos
 * abaixo cobrem o caso comum; o mapeamento sugerido é sempre revisável antes
 * de avançar (RN-01, mesma regra da importação de saldo).
 *
 * `cargo` NÃO é persistido em `usuarios` — o model não tem essa coluna. Ele
 * existe só como insumo do `resolverPerfil`, que decide a função sugerida.
 * Perder essa distinção faria alguém esperar ver "Cargo" na tela de edição de
 * usuário depois, e ele nunca vai aparecer lá.
 *
 * `senha`/`password` são reconhecidos apenas para SEREM RECUSADOS (seção 50
 * do pedido): a planilha nunca transporta credencial, e uma coluna assim é
 * um sinal de que a pessoa tentou definir senha por fora do fluxo do sistema.
 */

export const CAMPOS = Object.freeze({
  nome: {
    rotulo: 'Nome',
    obrigatorio: true,
    exemplo: 'Ana Teixeira',
    sinonimos: ['nome', 'nomecompleto', 'colaborador', 'funcionario', 'nomedocolaborador',
      'nomefuncionario'],
  },
  email: {
    rotulo: 'E-mail',
    obrigatorio: true,
    exemplo: 'ana.teixeira@example.com',
    sinonimos: ['email', 'emailcorporativo', 'ecommail', 'enderecodeemail', 'mail'],
  },
  matricula: {
    rotulo: 'Matrícula',
    obrigatorio: false,
    exemplo: '10234',
    sinonimos: ['matricula', 'codigofuncionario', 'registro', 'chapa', 'idfuncionario'],
  },
  telefone: {
    rotulo: 'Telefone / WhatsApp',
    obrigatorio: false,
    exemplo: '(88) 9 9999-8888',
    sinonimos: ['telefone', 'celular', 'whatsapp', 'fone', 'numero', 'contato', 'telefonecelular'],
  },
  cargo: {
    rotulo: 'Cargo',
    obrigatorio: false,
    exemplo: 'Auditor',
    // Usado só para sugerir a função (ver resolverPerfil.js); não é coluna de usuarios.
    sinonimos: ['cargo', 'funcao', 'cargoatual', 'papel', 'ocupacao'],
  },
  perfil: {
    rotulo: 'Perfil no sistema',
    obrigatorio: false,
    exemplo: 'AUDITOR',
    // Coluna explícita: quando presente, tem prioridade sobre a inferência por cargo.
    sinonimos: ['perfil', 'perfilsistema', 'papelno_sistema', 'role', 'nivelacesso'],
  },
  regional: {
    rotulo: 'Regional',
    obrigatorio: false,
    exemplo: 'CE',
    sinonimos: ['regional', 'regiao', 'area'],
  },
  unidade: {
    rotulo: 'Unidade / Loja',
    obrigatorio: false,
    exemplo: 'Iguatu',
    sinonimos: ['unidade', 'loja', 'vd', 'filial', 'unidadeloja', 'codigodaloja', 'codigoloja'],
  },
  status: {
    rotulo: 'Status',
    obrigatorio: false,
    exemplo: 'Ativo',
    booleano: true,
    padrao: true,
    sinonimos: ['status', 'situacao', 'ativo'],
  },
});

export const CAMPOS_OBRIGATORIOS = Object.entries(CAMPOS)
  .filter(([, def]) => def.obrigatorio)
  .map(([campo]) => campo);

/**
 * Colunas que nunca podem virar dado do sistema, mesmo que a planilha as
 * traga preenchidas. Reconhecidas só para avisar — nunca lidas.
 */
const COLUNAS_PROIBIDAS = ['senha', 'password', 'senhaprovisoria', 'pass', 'pwd'];

export const CODIGOS = Object.freeze({
  NOME_VAZIO: 'NOME_VAZIO',
  EMAIL_VAZIO: 'EMAIL_VAZIO',
  EMAIL_INVALIDO: 'EMAIL_INVALIDO',
  EMAIL_DUPLICADO_ARQUIVO: 'EMAIL_DUPLICADO_ARQUIVO',
  EMAIL_JA_CADASTRADO: 'EMAIL_JA_CADASTRADO',
  MATRICULA_DUPLICADA_ARQUIVO: 'MATRICULA_DUPLICADA_ARQUIVO',
  MATRICULA_JA_CADASTRADA: 'MATRICULA_JA_CADASTRADA',
  TELEFONE_INVALIDO: 'TELEFONE_INVALIDO',
  UNIDADE_NAO_ENCONTRADA: 'UNIDADE_NAO_ENCONTRADA',
  UNIDADE_AMBIGUA: 'UNIDADE_AMBIGUA',
  REGIONAL_NAO_ENCONTRADA: 'REGIONAL_NAO_ENCONTRADA',
  REGIONAL_AMBIGUA: 'REGIONAL_AMBIGUA',
  PERFIL_NAO_IDENTIFICADO: 'PERFIL_NAO_IDENTIFICADO',
  PERFIL_PRIVILEGIADO_NAO_CONFIRMADO: 'PERFIL_PRIVILEGIADO_NAO_CONFIRMADO',
  VALOR_LONGO_DEMAIS: 'VALOR_LONGO_DEMAIS',
  LINHA_INCOMPLETA: 'LINHA_INCOMPLETA',
});

export const SEVERIDADE = Object.freeze({ ERRO: 'ERRO', AVISO: 'AVISO' });

export const SITUACAO = Object.freeze({
  PRONTO: 'PRONTO',
  REVISAR: 'REVISAR',
  CONFIRMAR: 'CONFIRMAR', // perfil privilegiado — exige confirmação explícita
  ERRO: 'ERRO',
  DUPLICADO_PLANILHA: 'DUPLICADO_PLANILHA',
  JA_CADASTRADO: 'JA_CADASTRADO',
});

/**
 * Casa o cabeçalho do arquivo com os campos do sistema.
 * Mesma lógica de `colunasProduto.js#resolverColunas`, com a adição de
 * sinalizar colunas proibidas em vez de apenas ignorá-las.
 *
 * @returns {{ mapa: Map<number,string>, faltando: string[], ignoradas: string[], proibidas: string[] }}
 */
export function resolverColunas(cabecalho) {
  const mapa = new Map();
  const usados = new Set();
  const ignoradas = [];
  const proibidas = [];

  cabecalho.forEach((coluna, indice) => {
    const normalizada = normalizarNome(coluna);
    if (!normalizada) return;

    if (COLUNAS_PROIBIDAS.includes(normalizada)) {
      proibidas.push(coluna);
      return;
    }

    const encontrado = Object.entries(CAMPOS).find(
      ([campo, def]) => !usados.has(campo) && def.sinonimos.includes(normalizada),
    );

    if (encontrado) {
      mapa.set(indice, encontrado[0]);
      usados.add(encontrado[0]);
      return;
    }

    ignoradas.push(coluna);
  });

  return {
    mapa,
    faltando: CAMPOS_OBRIGATORIOS.filter((campo) => !usados.has(campo)),
    ignoradas,
    proibidas,
  };
}

/**
 * Converte um mapeamento escolhido manualmente (tela de Mapeamento,
 * seção 12 do pedido) no mesmo formato de `resolverColunas`, para que o
 * restante do fluxo (análise, validação) não precise saber se o mapeamento
 * veio de sugestão automática ou de edição manual.
 *
 * @param {string[]} cabecalho
 * @param {Record<string,string>} mapeamento  índice-como-string → campo, ou coluna-nome → campo
 */
export function aplicarMapeamentoManual(cabecalho, mapeamento) {
  const mapa = new Map();
  const usados = new Set();

  for (const [chave, campo] of Object.entries(mapeamento ?? {})) {
    if (!campo || !CAMPOS[campo] || usados.has(campo)) continue;
    const indice = /^\d+$/.test(chave) ? Number(chave) : cabecalho.indexOf(chave);
    if (indice < 0 || indice >= cabecalho.length) continue;
    mapa.set(indice, campo);
    usados.add(campo);
  }

  return {
    mapa,
    faltando: CAMPOS_OBRIGATORIOS.filter((campo) => !usados.has(campo)),
  };
}

export default {
  CAMPOS,
  CAMPOS_OBRIGATORIOS,
  CODIGOS,
  SEVERIDADE,
  SITUACAO,
  resolverColunas,
  aplicarMapeamentoManual,
};
