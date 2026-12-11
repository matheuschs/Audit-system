import { ErroHttp } from './http.js';

/**
 * Tradução de erro para texto de tela.
 *
 * Existe para garantir uma coisa só: o que chega ao usuário é sempre uma frase
 * em português, escrita para ele. Nunca um status HTTP cru ("Erro 500"), uma
 * exceção de JavaScript ("Cannot read properties of undefined"), uma mensagem
 * do navegador em inglês, nem o corpo de um 502 do nginx.
 *
 * NÃO é um catálogo de código→mensagem duplicando o backend. O backend já
 * devolve `error.mensagem` em português para todo erro previsto, e duplicar
 * esse texto aqui criaria duas fontes de verdade que saem de sincronia na
 * primeira mudança de regra. O que este módulo faz é decidir *quando* dá para
 * confiar na mensagem do servidor e o que dizer quando não dá.
 */

/** Erros cujo texto do servidor é genérico demais ou técnico para a tela. */
const SUBSTITUIR_MENSAGEM_DO_SERVIDOR = new Set([
  // "Dados inválidos." é o rótulo do envelope; o que interessa está em
  // `detalhes`, campo a campo. No banner geral vale a frase que orienta.
  'VALIDACAO',
  'ERRO_INTERNO',
  'ERRO_DESCONHECIDO',
  'ROTA_NAO_ENCONTRADA',
  // Vem do tratamento genérico de constraint do Postgres, não de uma regra
  // que saiba dizer *qual* registro — o texto do backend é telegráfico.
  'REGISTRO_DUPLICADO',
  'CONCORRENCIA',
  'DEADLOCK',
  'RESTRICAO_VIOLADA',
  'REFERENCIA_INVALIDA',
]);

/** Fallback por código, quando o servidor não deu mensagem aproveitável. */
const POR_CODIGO = {
  SEM_CONEXAO: 'Sem conexão com o servidor. Verifique sua internet e tente novamente.',
  ERRO_INTERNO: 'Não foi possível concluir a operação. Tente novamente.',
  ERRO_DESCONHECIDO: 'Não foi possível concluir a operação. Tente novamente.',
  ROTA_NAO_ENCONTRADA: 'Não encontramos o que você procura.',
  NAO_AUTENTICADO: 'Sua sessão expirou. Faça login novamente.',
  NAO_AUTORIZADO: 'Você não possui permissão para realizar esta ação.',
  NAO_ENCONTRADO: 'Não encontramos o registro informado.',
  VALIDACAO: 'Verifique os dados informados.',
  REGISTRO_DUPLICADO: 'Este registro já existe.',
  REFERENCIA_INVALIDA: 'Existe outro registro ligado a este. Verifique antes de continuar.',
  RESTRICAO_VIOLADA: 'A operação não é permitida para os dados informados.',
  CONCORRENCIA: 'Outra pessoa alterou estes dados agora há pouco. Tente novamente.',
  DEADLOCK: 'O sistema está processando outra operação nestes dados. Tente novamente.',
  TEMPO_EXCEDIDO: 'A operação demorou mais que o esperado. Tente novamente.',
  SERVICO_EXTERNO_INDISPONIVEL:
    'Um sistema externo não respondeu. Tente novamente em alguns minutos.',
  SENHA_PROVISORIA_PENDENTE: 'Defina uma nova senha para continuar.',
  CONTA_BLOQUEADA: 'Conta temporariamente bloqueada por excesso de tentativas. Tente novamente em alguns minutos.',
};

/** Último recurso: pelo status HTTP, quando não há código conhecido. */
const POR_STATUS = {
  400: 'Verifique os dados informados.',
  401: 'Sua sessão expirou. Faça login novamente.',
  403: 'Você não possui permissão para realizar esta ação.',
  404: 'Não encontramos o registro informado.',
  409: 'Esta operação conflita com dados já existentes.',
  413: 'O arquivo enviado é grande demais.',
  422: 'Não foi possível concluir a operação com os dados informados.',
  429: 'Muitas tentativas em pouco tempo. Aguarde um instante e tente novamente.',
};

const GENERICA = 'Não foi possível concluir a operação. Tente novamente.';

/**
 * Só é seguro mostrar o que veio do servidor se for um erro previsto (`AppError`
 * do backend, que carrega código estável e texto revisado). Sem código, ou em
 * 5xx, a resposta pode ter vindo do nginx, de um proxy ou de um crash — nesses
 * casos a "mensagem" é técnica ou nem é português.
 */
function mensagemDoServidorEhConfiavel(erro) {
  if (!(erro instanceof ErroHttp)) return false;
  if (!erro.mensagem || !erro.codigo) return false;
  if (erro.codigo === 'ERRO_DESCONHECIDO') return false;
  if (SUBSTITUIR_MENSAGEM_DO_SERVIDOR.has(erro.codigo)) return false;
  // 5xx nunca traz texto útil para quem usa: é problema nosso, não do pedido.
  return erro.status > 0 && erro.status < 500;
}

/**
 * Devolve a frase que vai para a tela. Nunca devolve texto técnico.
 *
 * @param {unknown} erro    o que caiu no catch (ErroHttp, Error do JS, etc.)
 * @param {string} [padrao] frase de contexto ("Não foi possível salvar a loja.")
 */
export function mensagemDoErro(erro, padrao = GENERICA) {
  if (mensagemDoServidorEhConfiavel(erro)) return erro.mensagem;

  if (erro instanceof ErroHttp) {
    if (erro.codigo === 'VALIDACAO' && ehErroDeValidacao(erro)) {
      return mensagemDeValidacao(erro.detalhes);
    }
    return POR_CODIGO[erro.codigo] ?? POR_STATUS[erro.status] ?? padrao;
  }

  // Exceção de JavaScript, erro do navegador, string solta: a mensagem é
  // técnica por definição. Vai para o console, não para a tela.
  if (erro) console.error('[erro não-HTTP]', erro);
  return padrao;
}

/**
 * Frase para um 400/VALIDACAO que ninguém conseguiu apontar campo a campo.
 *
 * Acontece quando o backend exige um campo que o formulário em tela não tem —
 * por exemplo, um frontend desatualizado contra um backend novo. Sem isso o
 * aviso ficava só em "Verifique os dados informados", que não diz o que
 * corrigir nem denuncia o descompasso de versão. Os nomes dos campos vêm como
 * estão no envelope (chaves técnicas), mas são a única pista que existe.
 */
function mensagemDeValidacao(detalhes) {
  const itens = detalhes
    .filter((d) => d && d.campo)
    .map((d) => {
      const mensagem = String(d.mensagem ?? '').trim();
      // "Required" é o texto padrão do validador do backend quando um campo
      // obrigatório não veio; o resto dos textos já chega em português.
      if (!mensagem || mensagem === 'Required') return `${d.campo} (obrigatório)`;
      return `${d.campo}: ${mensagem}`;
    });
  if (!itens.length) return POR_CODIGO.VALIDACAO;
  return `${POR_CODIGO.VALIDACAO} Campos com problema: ${itens.join('; ')}.`;
}

/** Erro de validação com detalhamento por campo (o 400/VALIDACAO do backend). */
export function ehErroDeValidacao(erro) {
  return erro instanceof ErroHttp && Array.isArray(erro.detalhes) && erro.detalhes.length > 0;
}

/** Sessão caiu — quem chama normalmente manda para o login em vez de alertar. */
export function ehSessaoExpirada(erro) {
  return erro instanceof ErroHttp && (erro.status === 401 || erro.codigo === 'NAO_AUTENTICADO');
}

export function ehSemPermissao(erro) {
  return erro instanceof ErroHttp && (erro.status === 403 || erro.codigo === 'NAO_AUTORIZADO');
}

export function ehSemConexao(erro) {
  return erro instanceof ErroHttp && erro.ehRede;
}

/** Conta bloqueada por excesso de tentativas de login (ver authService). */
export function ehContaBloqueada(erro) {
  return erro instanceof ErroHttp && erro.codigo === 'CONTA_BLOQUEADA';
}

export default {
  mensagemDoErro,
  ehErroDeValidacao,
  ehSessaoExpirada,
  ehSemPermissao,
  ehSemConexao,
  ehContaBloqueada,
};
