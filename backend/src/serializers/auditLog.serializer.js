import {
  ACAO_LOG,
  MODULOS_LOG,
  ROTULO_ACAO_LOG,
  moduloDaEntidade,
} from '../config/constants.js';

/**
 * Traduz uma linha crua de `audit_logs` para o que a tela mostra.
 *
 * A trilha é gravada por ~40 pontos do sistema, cada um com o vocabulário do
 * seu próprio domínio (`entidade` é nome de tabela, `acao` é enum interno,
 * `valores_*` é o payload que aquele service tinha em mãos). Nada disso é
 * legível para quem abre a tela para investigar. A tradução vive aqui, na
 * borda de apresentação, e não na gravação — reescrever o INSERT dos 40
 * pontos seria mexer em código que funciona, e congelaria o texto exibido no
 * instante do evento, impedindo melhorá-lo depois sem reescrever a história.
 */

const ENTIDADE_ROTULO = Object.freeze({
  usuarios: 'usuário',
  usuarios_perfis: 'vínculo de perfil',

  lojas: 'loja',
  regionais: 'regional',
  marcas: 'marca',

  produtos: 'produto',
  produtos_codigos_barras: 'código de barras',

  auditorias: 'auditoria',
  auditoria_areas: 'área da auditoria',
  auditoria_participantes: 'participante da auditoria',
  auditoria_aprovacoes: 'aprovação',

  auditoria_importacoes: 'importação de saldo',
  auditoria_erp_sincronizacoes: 'sincronização com o ERP',
  auditoria_snapshot_itens: 'saldo congelado',
  auditoria_movimentacoes: 'movimentação de estoque',

  auditoria_contagens: 'contagem',
  auditoria_scans: 'leitura de contagem',

  auditoria_itens_resultado: 'item de divergência',
  auditoria_justificativas: 'justificativa',
  auditoria_evidencias: 'evidência',

  relatorios: 'relatório',

  configuracoes: 'parâmetro do sistema',
  criticidades: 'faixa de criticidade',
  motivos_divergencia: 'motivo de divergência',

  rota: 'rota da API',
  refresh_tokens: 'sessão',
});

/**
 * Nome de coluna → rótulo. Só o que de fato aparece nos `valores_*` da
 * trilha; campo sem entrada aqui cai no fallback (`snake_case` virando
 * "Snake case"), que é feio mas nunca some da tela.
 */
const CAMPO_ROTULO = Object.freeze({
  nome: 'Nome',
  email: 'E-mail',
  matricula: 'Matrícula',
  telefone: 'Telefone',
  ativo: 'Ativo',
  perfil: 'Perfil',
  perfis: 'Perfis',
  escopo_tipo: 'Tipo de escopo',
  escopo_id: 'Escopo',
  usuario_id: 'Usuário',

  codigo: 'Código',
  codigo_loja: 'Código da loja',
  nome_loja: 'Razão social',
  nome_fantasia: 'Nome fantasia',
  cnpj: 'CNPJ',
  regional_id: 'Regional',
  marca_id: 'Marca',
  cidade: 'Cidade',
  estado: 'UF',
  tipo_loja: 'Tipo de loja',
  status: 'Status',

  codigo_produto: 'Código do produto',
  descricao: 'Descrição',
  descricao_reduzida: 'Descrição reduzida',
  categoria: 'Categoria',
  custo_unitario: 'Custo unitário',
  preco_venda: 'Preço de venda',

  numero: 'Número',
  tipo: 'Tipo',
  categorias: 'Categorias',
  loja_id: 'Loja',
  data_prevista: 'Data prevista',
  observacao: 'Observação',
  motivo: 'Motivo',
  etapa: 'Etapa',
  decisao: 'Decisão',

  arquivo: 'Arquivo',
  formato: 'Formato',
  hash: 'Hash do arquivo (SHA-256)',
  origem: 'Origem',
  quantidade: 'Quantidade',
  valor: 'Valor',
  chave: 'Chave',
});

/** Ações em que "excluir" quer dizer desativar — a tela não pode mentir. */
const DESATIVA_EM_VEZ_DE_APAGAR = new Set([
  'usuarios', 'lojas', 'produtos', 'regionais', 'marcas',
]);

function rotuloCampo(campo) {
  if (CAMPO_ROTULO[campo]) return CAMPO_ROTULO[campo];
  const texto = campo.replace(/_/g, ' ');
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function rotuloModulo(codigo) {
  return MODULOS_LOG.find((m) => m.codigo === codigo)?.rotulo ?? codigo;
}

/**
 * Valor pronto para exibição. Objeto e array viram JSON compacto: são
 * minoria (perfis de um usuário, categorias de uma auditoria cíclica) e
 * inventar uma renderização por formato deles aqui seria adivinhação.
 */
function valorExibivel(valor) {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'boolean') return valor ? 'Sim' : 'Não';
  if (typeof valor === 'object') return JSON.stringify(valor);
  return String(valor);
}

function iguais(a, b) {
  if (a === b) return true;
  if (a === null || a === undefined) return b === null || b === undefined;
  if (typeof a === 'object' || typeof b === 'object') {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return String(a) === String(b);
}

/**
 * Comparação campo a campo (seção 7 do briefing).
 *
 * União das chaves dos dois lados, não só do "depois": um campo REMOVIDO na
 * operação existe no anterior e some no novo — e é exatamente o tipo de
 * mudança que alguém abre a trilha para achar.
 *
 * Campos sem mudança são descartados. Na prática vários services gravam
 * `valoresNovos: dados` com o corpo inteiro da requisição, onde a maioria
 * dos campos foi reenviada igual; listar todos afogaria a única linha que
 * mudou de verdade.
 */
export function compararValores(anteriores, novos) {
  const antes = anteriores ?? {};
  const depois = novos ?? {};
  const campos = [...new Set([...Object.keys(antes), ...Object.keys(depois)])].sort();

  return campos
    .filter((campo) => !iguais(antes[campo], depois[campo]))
    .map((campo) => ({
      campo,
      rotulo: rotuloCampo(campo),
      anterior: valorExibivel(antes[campo]),
      novo: valorExibivel(depois[campo]),
    }));
}

/**
 * A frase que aparece na coluna "Resumo".
 *
 * Deriva de `entidade` + `acao` + payload, em vez de exigir uma coluna
 * `descricao` gravada em cada um dos ~40 pontos de log. O ganho não é só
 * evitar a reescrita: a ação "importar" e a ação "upload de relatório" que
 * o briefing pede no filtro nunca existiram como valor de `ACAO_LOG` —
 * elas são CRIAR sobre `auditoria_importacoes`, e é aqui que essa
 * combinação vira o texto que o usuário reconhece.
 */
export function resumirEvento(linha) {
  const alvo = ENTIDADE_ROTULO[linha.entidade] ?? linha.entidade;
  const contexto = linha.contexto ?? {};
  const alteracoes = compararValores(linha.valores_anteriores, linha.valores_novos);

  switch (linha.acao) {
    case ACAO_LOG.LOGIN:
      return 'Entrou no sistema';
    case ACAO_LOG.LOGOUT:
      return contexto.escopo === 'todas_as_sessoes'
        ? 'Encerrou todas as sessões'
        : 'Encerrou a sessão';
    case ACAO_LOG.LOGIN_FALHA:
      return `Tentativa de login recusada${contexto.motivo ? ` (${contexto.motivo})` : ''}`;
    case ACAO_LOG.ACESSO_NEGADO:
      if (contexto.motivo) return `Acesso bloqueado: ${contexto.motivo}`;
      return `Acesso negado a ${contexto.metodo ?? ''} ${contexto.rota ?? 'rota protegida'}`.trim();
    case ACAO_LOG.TROCAR_SENHA:
      return 'Alterou a própria senha';
    case ACAO_LOG.RESETAR_SENHA:
      return `Redefiniu a senha de ${contexto.alvo ?? 'outro usuário'}`;
    case ACAO_LOG.VINCULAR_PERFIL:
      return `Concedeu o perfil ${linha.valores_novos?.perfil ?? ''}`.trim();
    case ACAO_LOG.DESVINCULAR_PERFIL:
      return `Removeu o perfil ${linha.valores_anteriores?.perfil ?? ''}`.trim();
    case ACAO_LOG.MUDAR_STATUS:
      return `Status: ${linha.valores_anteriores?.status ?? '—'} → ${linha.valores_novos?.status ?? '—'}`;
    case ACAO_LOG.APROVAR:
      return `Aprovou a etapa ${linha.valores_novos?.etapa ?? ''}`.trim();
    case ACAO_LOG.REABRIR:
      return `Reabriu a ${alvo}`;
    case ACAO_LOG.ESTORNAR:
      return `Estornou ${alvo}`;
    case ACAO_LOG.EXPORTAR:
      return `Exportou ${contexto.recurso ?? alvo}${contexto.formato ? ` em ${String(contexto.formato).toUpperCase()}` : ''}`;
    case ACAO_LOG.CONSULTAR:
      return `Consultou ${contexto.recurso ?? alvo}`;
    case ACAO_LOG.CRIAR:
      return `Criou ${alvo}`;
    case ACAO_LOG.EXCLUIR:
      return DESATIVA_EM_VEZ_DE_APAGAR.has(linha.entidade)
        ? `Desativou ${alvo}`
        : `Excluiu ${alvo}`;
    case ACAO_LOG.ATUALIZAR:
      if (alteracoes.length === 1) return `Alterou ${alteracoes[0].rotulo.toLowerCase()}`;
      if (alteracoes.length > 1) return `Alterou ${alteracoes.length} campos`;
      return `Editou ${alvo}`;
    default:
      return `${ROTULO_ACAO_LOG[linha.acao] ?? linha.acao} ${alvo}`;
  }
}

/**
 * O que a entidade afetada é chamada na tela.
 *
 * O rótulo resolvido pelo JOIN (nome da loja hoje) tem precedência; se o
 * registro já não existe mais — ou é uma tabela sem join — cai para o nome
 * gravado no payload da época, e só então para o id cru. É a ordem certa:
 * nome atual > nome no momento do evento > identificador.
 */
export function rotularRegistro(linha) {
  if (linha.registro_rotulo) return linha.registro_rotulo;

  const payload = { ...(linha.valores_anteriores ?? {}), ...(linha.valores_novos ?? {}) };
  const doPayload = payload.nome_loja ?? payload.descricao ?? payload.nome
    ?? payload.numero ?? payload.codigo ?? payload.chave ?? payload.arquivo;
  if (doPayload) return String(doPayload);

  // Exportação não tem registro afetado — o que ela tem é o RECORTE que saiu
  // do sistema, e é isso que a coluna precisa mostrar em vez de um travessão.
  if (linha.contexto?.recurso) return String(linha.contexto.recurso);
  if (linha.contexto?.rota) return String(linha.contexto.rota);
  // Login recusado por e-mail inexistente não tem usuário nem entidade para
  // apontar — mas o e-mail tentado é justamente o que uma investigação de
  // acesso precisa ver, e sem ele a linha inteira ficaria com "—".
  if (linha.contexto?.email) return String(linha.contexto.email);
  if (linha.contexto?.alvo) return String(linha.contexto.alvo);
  return linha.entidade_id ? `#${linha.entidade_id}` : null;
}

/**
 * O evento tem um "antes" E um "depois"?
 *
 * Criação só tem depois; exclusão só tem antes. Nos dois casos o payload é
 * uma FOTOGRAFIA, não uma comparação — e chamar "5 campos alterados" o que
 * foi na verdade "5 campos preenchidos na criação" faz a trilha afirmar
 * algo falso, que é a única coisa que uma trilha não pode fazer.
 */
export function ehComparacao(linha) {
  return Boolean(linha.valores_anteriores && linha.valores_novos);
}

/** Linha da tabela principal — sem os payloads crus, que só o detalhe usa. */
export function serializarLinha(linha) {
  const modulo = moduloDaEntidade(linha.entidade);
  return {
    id: String(linha.id),
    created_at: linha.created_at,
    usuario: linha.usuario_id
      ? { id: String(linha.usuario_id), nome: linha.usuario_nome }
      : { id: null, nome: linha.usuario_nome ?? 'Sistema' },
    modulo,
    modulo_rotulo: rotuloModulo(modulo),
    acao: linha.acao,
    acao_rotulo: ROTULO_ACAO_LOG[linha.acao] ?? linha.acao,
    entidade: linha.entidade,
    entidade_id: linha.entidade_id === null ? null : String(linha.entidade_id),
    registro: rotularRegistro(linha),
    resumo: resumirEvento(linha),
    auditoria_numero: linha.auditoria_numero ?? null,
    comparavel: ehComparacao(linha),
    total_campos: compararValores(linha.valores_anteriores, linha.valores_novos).length,
  };
}

/** Detalhe do evento — tudo que a trilha guardou sobre ele. */
export function serializarDetalhe(linha) {
  return {
    ...serializarLinha(linha),
    usuario_email: linha.usuario_email ?? null,
    auditoria_id: linha.auditoria_id === null ? null : String(linha.auditoria_id),
    alteracoes: compararValores(linha.valores_anteriores, linha.valores_novos),
    valores_anteriores: linha.valores_anteriores ?? null,
    valores_novos: linha.valores_novos ?? null,
    contexto: linha.contexto ?? null,
    // Origem da ação, quando disponível (seção 1 do briefing). Nem toda
    // linha tem: os pollers de ERP e de notificação gravam sem requisição
    // HTTP por trás, e nesses casos não existe IP que signifique alguma coisa.
    ip: linha.ip ?? null,
    user_agent: linha.user_agent ?? null,
  };
}

export function serializarLista(pagina) {
  return { data: pagina.data.map(serializarLinha), meta: pagina.meta };
}

export default {
  serializarLista,
  serializarLinha,
  serializarDetalhe,
  compararValores,
  resumirEvento,
  rotularRegistro,
};
