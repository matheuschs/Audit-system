import { ZodError } from 'zod';
import { AppError, ValidationError } from '../errors/AppError.js';
import { getLogger } from '../config/logger.js';

/** Códigos de erro do PostgreSQL traduzidos para resposta de negócio. */
const ERROS_PG = {
  '23505': { status: 409, codigo: 'REGISTRO_DUPLICADO', mensagem: 'Registro já existe.' },
  '23503': {
    status: 409,
    codigo: 'REFERENCIA_INVALIDA',
    mensagem: 'Registro relacionado não existe ou está em uso.',
  },
  '23514': {
    status: 422,
    codigo: 'RESTRICAO_VIOLADA',
    mensagem: 'A operação viola uma regra de integridade do sistema.',
  },
  '23P01': {
    status: 409,
    codigo: 'FAIXA_SOBREPOSTA',
    mensagem: 'A faixa informada se sobrepõe a outra já cadastrada.',
  },
  '40001': {
    status: 409,
    codigo: 'CONCORRENCIA',
    mensagem: 'Outra operação alterou estes dados. Tente novamente.',
  },
  '40P01': {
    status: 409,
    codigo: 'DEADLOCK',
    mensagem: 'Conflito de acesso simultâneo. Tente novamente.',
  },
  '57014': {
    status: 503,
    codigo: 'TEMPO_EXCEDIDO',
    mensagem: 'A operação demorou mais que o permitido e foi cancelada.',
  },
};

/** `err.type` do body-parser → resposta sem expor a mensagem interna do parser. */
const ERROS_DE_CORPO = {
  'entity.too.large': {
    status: 413,
    codigo: 'CORPO_MUITO_GRANDE',
    mensagem: 'O conteúdo enviado é maior que o permitido.',
  },
  'entity.parse.failed': {
    status: 400,
    codigo: 'CORPO_INVALIDO',
    mensagem: 'O corpo da requisição não é um JSON válido.',
  },
  'encoding.unsupported': {
    status: 415,
    codigo: 'CODIFICACAO_NAO_SUPORTADA',
    mensagem: 'Codificação de conteúdo não suportada.',
  },
  'charset.unsupported': {
    status: 415,
    codigo: 'CODIFICACAO_NAO_SUPORTADA',
    mensagem: 'Codificação de conteúdo não suportada.',
  },
};

function converterZod(erro) {
  return new ValidationError(
    erro.issues.map((i) => ({
      campo: i.path.join('.') || '(raiz)',
      mensagem: i.message,
      codigo: i.code,
    })),
  );
}

/**
 * Tratamento centralizado de erros. É o único lugar da aplicação que
 * transforma exceção em resposta HTTP.
 */
export function errorHandler(erro, req, res, _next) {
  let tratado = erro;

  if (erro instanceof ZodError) {
    tratado = converterZod(erro);
  } else if (erro?.code && ERROS_PG[erro.code]) {
    const { status, codigo, mensagem } = ERROS_PG[erro.code];
    // O nome da constraint é detalhe interno do esquema: vai para o log do
    // servidor (onde quem depura consulta), nunca para o cliente.
    getLogger().warn(
      { pg: erro.code, constraint: erro.constraint, tabela: erro.table, rota: `${req.method} ${req.originalUrl}` },
      'violação de integridade no banco',
    );
    tratado = new AppError(codigo, mensagem, status);
  }

  // Erros do próprio Express/body-parser (JSON malformado, corpo grande demais,
  // charset desconhecido) são do CLIENTE. Sem este ramo caíam em "erro não
  // tratado": 500 para uma entrada inválida, logado como falha do servidor — o
  // que mascara falha real no alerta e entrega ao atacante um sinal de "quebrei".
  if (!(tratado instanceof AppError) && ERROS_DE_CORPO[erro?.type]) {
    const { status, codigo, mensagem } = ERROS_DE_CORPO[erro.type];
    tratado = new AppError(codigo, mensagem, status);
  }

  if (tratado instanceof AppError) {
    // 4xx é comportamento previsto do sistema; só 5xx merece nível error.
    const nivel = tratado.status >= 500 ? 'error' : 'warn';
    getLogger()[nivel](
      { codigo: tratado.codigo, status: tratado.status, rota: `${req.method} ${req.originalUrl}` },
      tratado.message,
    );
    return res.status(tratado.status).json(tratado.toJSON());
  }

  // Erro não previsto: loga completo, responde genérico.
  // Detalhe interno nunca vaza para o cliente em produção.
  getLogger().error(
    { erro, rota: `${req.method} ${req.originalUrl}` },
    'erro não tratado',
  );

  // Mensagem e stack completos já foram para o log acima — é lá que quem
  // depura consulta. O corpo da resposta nunca leva `debug`/`stack`, nem em
  // desenvolvimento: depender de `env.isProducao` para decidir o que vaza é
  // um único ponto de falha (variável de ambiente errada em vez de "sem
  // ambiente errado" por construção).
  return res.status(500).json({
    error: {
      codigo: 'ERRO_INTERNO',
      mensagem: 'Erro interno no servidor. A equipe técnica foi notificada.',
    },
  });
}

export default errorHandler;
