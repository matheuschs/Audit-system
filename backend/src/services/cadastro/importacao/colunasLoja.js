import { normalizarNome } from '../../importacao/mapeamentoService.js';

/**
 * Colunas aceitas na importação em massa de lojas e seus sinônimos.
 *
 * Mesmo raciocínio de `usuario/importacao/colunasUsuario.js`: existe uma TELA
 * de mapeamento (a planilha normalmente não vem do modelo baixado pelo
 * sistema) e o mapeamento sugerido é sempre revisável antes de avançar.
 *
 * `regional`/`marca` são texto livre — nunca um ID. A resolução contra o
 * cadastro real roda em `validadorLinhasLoja.js` via `casarUnico`, e NUNCA
 * cria Regional/Marca nova: código ou nome que não bate fica para revisão
 * manual.
 */

export const CAMPOS = Object.freeze({
  codigo_loja: {
    rotulo: 'Código da loja',
    obrigatorio: true,
    exemplo: 'LJ001',
    sinonimos: ['codigoloja', 'codigo', 'codigodaloja', 'codigovd', 'vd', 'codigofilial', 'idloja', 'idpdv'],
  },
  nome_loja: {
    rotulo: 'Nome da loja',
    obrigatorio: true,
    exemplo: 'Loja Centro',
    sinonimos: ['nomeloja', 'nome', 'razaosocial', 'nomedaloja', 'loja'],
  },
  nome_fantasia: {
    rotulo: 'Nome fantasia',
    obrigatorio: false,
    exemplo: 'Perfumaria Centro',
    sinonimos: ['nomefantasia', 'fantasia'],
  },
  cnpj: {
    rotulo: 'CNPJ',
    obrigatorio: false,
    exemplo: '12.345.678/0001-90',
    sinonimos: ['cnpj'],
  },
  regional: {
    rotulo: 'Regional',
    obrigatorio: false,
    exemplo: 'CE',
    // `grvo` (gerente regional) é como as planilhas comerciais da rede chamam
    // a regional — o valor é o nome dela ("Haila Maria").
    sinonimos: ['regional', 'regiao', 'area', 'grvo'],
  },
  marca: {
    rotulo: 'Marca',
    obrigatorio: false,
    exemplo: 'Exemplo',
    sinonimos: ['marca', 'bandeira', 'rede'],
  },
  estado: {
    rotulo: 'UF',
    obrigatorio: true,
    exemplo: 'CE',
    sinonimos: ['estado', 'uf', 'siglaestado'],
  },
  cidade: {
    rotulo: 'Cidade',
    obrigatorio: false,
    exemplo: 'Fortaleza',
    sinonimos: ['cidade', 'municipio'],
  },
  endereco: {
    rotulo: 'Endereço',
    obrigatorio: false,
    exemplo: 'Av. Principal, 100',
    sinonimos: ['endereco', 'logradouro', 'enderecocompleto'],
  },
  cep: {
    rotulo: 'CEP',
    obrigatorio: false,
    exemplo: '60000-000',
    sinonimos: ['cep'],
  },
  tipo_loja: {
    rotulo: 'Tipo',
    obrigatorio: false,
    exemplo: 'PROPRIA',
    sinonimos: ['tipo', 'tiploja', 'tipodeloja'],
  },
  status: {
    rotulo: 'Status',
    obrigatorio: false,
    exemplo: 'ATIVA',
    sinonimos: ['status', 'situacao'],
  },
  timezone: {
    rotulo: 'Fuso horário',
    obrigatorio: false,
    exemplo: 'America/Sao_Paulo',
    sinonimos: ['timezone', 'fusohorario', 'fuso'],
  },
  observacoes: {
    rotulo: 'Observações',
    obrigatorio: false,
    exemplo: '',
    sinonimos: ['observacoes', 'obs', 'notas', 'comentarios'],
  },
  ativo: {
    rotulo: 'Ativa (sim/não)',
    obrigatorio: false,
    exemplo: 'sim',
    sinonimos: ['ativo', 'ativa'],
  },

  // --- dados comerciais (planilha de lojas) ---------------------------------
  cod_cp: { rotulo: 'Código CP', obrigatorio: false, exemplo: '10268', sinonimos: ['codcp', 'codigocp'] },
  canal: { rotulo: 'Canal', obrigatorio: false, exemplo: 'Loja', sinonimos: ['canal'] },
  classificacao: { rotulo: 'Classificação', obrigatorio: false, exemplo: 'Grupo 1', sinonimos: ['classificacao'] },
  supervisor: { rotulo: 'Supervisor', obrigatorio: false, exemplo: 'Carlos Pereira', sinonimos: ['supervisor'] },
  // Responsável da loja = nome do líder (22/10/2026). Opcional desde 01/12/2026.
  lider_responsavel: {
    rotulo: 'Responsável da loja', obrigatorio: false, exemplo: 'Yara Barroso',
    sinonimos: ['liderresponsavel', 'lider', 'responsavel', 'responsaveldaloja', 'responsavelloja'],
  },
  telefone: { rotulo: 'Telefone', obrigatorio: false, exemplo: '88 9 9999-9999', sinonimos: ['telefone', 'fone', 'celular'] },
  email: {
    rotulo: 'E-mail da loja', obrigatorio: false, exemplo: 'loja@example.com',
    sinonimos: ['email', 'emailloja', 'emaildaloja'],
  },
  novo_email: { rotulo: 'Novo e-mail', obrigatorio: false, exemplo: '', sinonimos: ['novoemail'] },
  gerente: { rotulo: 'Tem gerente (sim/não)', obrigatorio: false, exemplo: 'sim', sinonimos: ['gerente', 'temgerente'] },
  gerente_hub: { rotulo: 'Gerente HUB (sim/não)', obrigatorio: false, exemplo: 'não', sinonimos: ['gerentehub'] },
  eh_multicanal: { rotulo: 'Multicanal (sim/não)', obrigatorio: false, exemplo: 'não', sinonimos: ['ehmulticanal', 'multicanal'] },
  gerente_hibrido: { rotulo: 'Gerente híbrido', obrigatorio: false, exemplo: '', sinonimos: ['gerentehibrido'] },
  novos_calculos_gerente_hub: {
    rotulo: 'Novos cálculos gerente HUB (sim/não)', obrigatorio: false, exemplo: 'não', sinonimos: ['novoscalculosgerentehub'],
  },
  multiplicadora: { rotulo: 'Multiplicadora', obrigatorio: false, exemplo: '', sinonimos: ['multiplicadora'] },
  e_multi_lider: { rotulo: 'Multi líder (sim/não)', obrigatorio: false, exemplo: 'não', sinonimos: ['emultilider', 'multilider'] },
  e_multi_servicos: {
    rotulo: 'Multi serviços (sim/não)', obrigatorio: false, exemplo: 'não', sinonimos: ['emultiservicos', 'multiservicos'],
  },

  // --- dados do PDV (planilha dim_pdv) ---------------------------------------
  gerente_nome: { rotulo: 'Gerente (nome)', obrigatorio: false, exemplo: 'Rilane Pereira', sinonimos: ['gerentenome', 'nomegerente'] },
  lider_pab: { rotulo: 'Líder PAB', obrigatorio: false, exemplo: '', sinonimos: ['liderpab'] },
  latitude: { rotulo: 'Latitude', obrigatorio: false, exemplo: '-4.96855', sinonimos: ['latitude', 'lat'] },
  longitude: { rotulo: 'Longitude', obrigatorio: false, exemplo: '-39.01391', sinonimos: ['longitude', 'long', 'lng'] },
  supervisor_multicanal: { rotulo: 'Supervisor multicanal (sim/não)', obrigatorio: false, exemplo: 'não', sinonimos: ['supervisormulticanal'] },
  gerente_multicanal: {
    rotulo: 'Gerente multicanal (sim/não)', obrigatorio: false, exemplo: 'não', sinonimos: ['gerentemulticanal'],
  },
  grupo_pdv: { rotulo: 'Grupo (PDV)', obrigatorio: false, exemplo: 'VD3', sinonimos: ['grupopdv'] },
  e_multi_lider_pdv: { rotulo: 'Multi líder (PDV)', obrigatorio: false, exemplo: 'não', sinonimos: ['emultiliderpdv'] },
  e_multi_servicos_pdv: { rotulo: 'Multi serviços (PDV)', obrigatorio: false, exemplo: 'não', sinonimos: ['emultiservicospdv'] },
  ativo_pdv: { rotulo: 'Ativo (PDV)', obrigatorio: false, exemplo: 'sim', sinonimos: ['ativopdv'] },
});

/**
 * `obrigatorio` acima é obrigatório para CADASTRAR loja nova — a validação
 * cobra por linha, só quando o código ainda não existe. Para a planilha em si,
 * só o código é indispensável: uma planilha que só atualiza lojas existentes
 * (ex.: a de dados comerciais, que não tem nome nem responsável) é válida.
 */
export const CAMPOS_OBRIGATORIOS = Object.freeze(['codigo_loja']);

/**
 * Planilha de PDVs (dim_pdv): reconhecida pela coluna `id_pdv`. Nela, colunas
 * com o mesmo nome da planilha de lojas guardam outra informação, e vão para o
 * campo próprio do PDV — as duas versões ficam lado a lado no cadastro.
 * `null` = coluna ignorada (`cidade` vem sem acento e `estado` por extenso;
 * `sigla_estado` e a planilha de lojas já trazem o mesmo dado).
 */
const PERFIL_PDV = Object.freeze({
  gerente: 'gerente_nome',
  grupo: 'grupo_pdv',
  emultilider: 'e_multi_lider_pdv',
  emultiservicos: 'e_multi_servicos_pdv',
  ativo: 'ativo_pdv',
  cidade: null,
  estado: null,
});

function ehPlanilhaPdv(cabecalho) {
  return cabecalho.some((coluna) => normalizarNome(coluna) === 'idpdv');
}

export const CODIGOS = Object.freeze({
  CODIGO_LOJA_VAZIO: 'CODIGO_LOJA_VAZIO',
  CODIGO_LOJA_DUPLICADO_ARQUIVO: 'CODIGO_LOJA_DUPLICADO_ARQUIVO',
  NOME_LOJA_VAZIO: 'NOME_LOJA_VAZIO',
  CNPJ_INVALIDO: 'CNPJ_INVALIDO',
  CNPJ_DUPLICADO_ARQUIVO: 'CNPJ_DUPLICADO_ARQUIVO',
  CNPJ_JA_CADASTRADO: 'CNPJ_JA_CADASTRADO',
  ESTADO_VAZIO: 'ESTADO_VAZIO',
  ESTADO_INVALIDO: 'ESTADO_INVALIDO',
  CEP_INVALIDO: 'CEP_INVALIDO',
  TIPO_LOJA_INVALIDO: 'TIPO_LOJA_INVALIDO',
  STATUS_INVALIDO: 'STATUS_INVALIDO',
  REGIONAL_NAO_ENCONTRADA: 'REGIONAL_NAO_ENCONTRADA',
  REGIONAL_AMBIGUA: 'REGIONAL_AMBIGUA',
  MARCA_NAO_ENCONTRADA: 'MARCA_NAO_ENCONTRADA',
  MARCA_AMBIGUA: 'MARCA_AMBIGUA',
  VALOR_LONGO_DEMAIS: 'VALOR_LONGO_DEMAIS',
  RESPONSAVEL_VAZIO: 'RESPONSAVEL_VAZIO',
  VALOR_INVALIDO_IGNORADO: 'VALOR_INVALIDO_IGNORADO',
  ESTADO_IGNORADO: 'ESTADO_IGNORADO',
});

export const SEVERIDADE = Object.freeze({ ERRO: 'ERRO', AVISO: 'AVISO' });

/**
 * Sem 'CONFIRMAR': essa situação é exclusiva do fluxo de usuário/privilegiado
 * (perfil Administrador exige confirmação explícita) e não tem equivalente
 * aqui — uma loja nunca é "privilegiada".
 */
export const SITUACAO = Object.freeze({
  PRONTO: 'PRONTO',
  REVISAR: 'REVISAR',
  ERRO: 'ERRO',
  DUPLICADO_PLANILHA: 'DUPLICADO_PLANILHA',
  // Código novo, mas o CNPJ já pertence a outra loja: não dá para cadastrar.
  JA_CADASTRADO: 'JA_CADASTRADO',
  // Código já cadastrado: a linha atualiza a loja existente com os campos
  // preenchidos na planilha. Campo vazio não apaga o que já está no cadastro.
  ATUALIZAR: 'ATUALIZAR',
});

/**
 * Casa o cabeçalho do arquivo com os campos do sistema.
 * Mesma lógica de `colunasUsuario.js#resolverColunas` — sem o conceito de
 * colunas proibidas (loja não tem credencial para recusar).
 *
 * @returns {{ mapa: Map<number,string>, faltando: string[], ignoradas: string[] }}
 */
export function resolverColunas(cabecalho) {
  const mapa = new Map();
  const usados = new Set();
  const ignoradas = [];
  const pdv = ehPlanilhaPdv(cabecalho);

  cabecalho.forEach((coluna, indice) => {
    const normalizada = normalizarNome(coluna);
    if (!normalizada) return;

    if (pdv && normalizada in PERFIL_PDV) {
      const campo = PERFIL_PDV[normalizada];
      if (campo && !usados.has(campo)) {
        mapa.set(indice, campo);
        usados.add(campo);
      } else {
        ignoradas.push(coluna);
      }
      return;
    }

    // O próprio rótulo também vale: é o cabeçalho que a planilha-modelo do
    // sistema escreve. Sem isso, colunas como "Ativa (sim/não)" do modelo
    // eram ignoradas em silêncio ao reimportar o arquivo baixado.
    const encontrado = Object.entries(CAMPOS).find(
      ([campo, def]) => !usados.has(campo)
        && (def.sinonimos.includes(normalizada) || normalizarNome(def.rotulo) === normalizada),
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
  };
}

/**
 * Converte um mapeamento escolhido manualmente (tela de Mapeamento) no mesmo
 * formato de `resolverColunas`, para que o restante do fluxo (análise,
 * validação) não precise saber se o mapeamento veio de sugestão automática ou
 * de edição manual.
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
