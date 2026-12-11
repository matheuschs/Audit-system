import configRepo from '../../repositories/configuracao.repository.js';
import { CHAVES } from '../../config/parametros.js';
import { NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import { ACAO_LOG } from '../../config/constants.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import { withTransaction } from '../../config/database.js';

/**
 * Acesso aos parâmetros do sistema.
 *
 * Duas formas de uso, e a distinção importa:
 *
 * · `resolver(chave, contexto)` — valor VIGENTE. Para decisões operacionais
 *   fora de uma auditoria em andamento.
 *
 * · `parametrosCongelados(auditoria)` — valor no momento em que a auditoria
 *   começou. É o que TODO cálculo de auditoria deve usar (RN-06). Ler o
 *   valor vigente ao recalcular uma auditoria antiga produziria um resultado
 *   diferente do que foi aprovado — e destruiria o valor probatório.
 */

// Cache curto: parâmetros mudam raramente, mas uma auditoria em contagem faz
// muitas leituras. 30s equilibra sem exigir invalidação distribuída.
const TTL_MS = 30_000;
const cache = new Map();

function chaveCache(chave, ctx) {
  return `${chave}|${ctx.auditoriaId ?? ''}|${ctx.lojaId ?? ''}|${ctx.regionalId ?? ''}`;
}

export async function resolver(chave, contexto = {}, { client } = {}) {
  // Dentro de transação nunca usamos cache: a leitura precisa enxergar o que
  // a própria transação escreveu.
  if (client) {
    const linha = await configRepo.resolver(chave, contexto, { client });
    return linha?.valor ?? null;
  }

  const k = chaveCache(chave, contexto);
  const guardado = cache.get(k);
  if (guardado && guardado.expira > Date.now()) return guardado.valor;

  const linha = await configRepo.resolver(chave, contexto);
  const valor = linha?.valor ?? null;
  cache.set(k, { valor, expira: Date.now() + TTL_MS });
  return valor;
}

export async function resolverNumero(chave, contexto, padrao = 0) {
  const valor = await resolver(chave, contexto);
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : padrao;
}

export async function resolverBooleano(chave, contexto, padrao = false) {
  const valor = await resolver(chave, contexto);
  return typeof valor === 'boolean' ? valor : padrao;
}

/** Mapa completo de parâmetros efetivos — usado ao congelar a auditoria. */
export async function resolverTodos(contexto = {}, { client } = {}) {
  return configRepo.resolverTodos(contexto, { client });
}

/**
 * Lê um parâmetro do conjunto congelado da auditoria.
 * Cai para o valor vigente apenas se a auditoria ainda não foi iniciada.
 */
export function doCongelado(auditoria, chave, padrao = null) {
  const congelados = auditoria?.parametros_congelados;
  if (congelados && Object.hasOwn(congelados, chave)) return congelados[chave];
  return padrao;
}

export async function listar(escopo) {
  return configRepo.listar(escopo);
}

export async function definir({ chave, escopoTipo, escopoId, valor }, autor) {
  const definicao = await configRepo.buscarDefinicaoGlobal(chave);
  if (!definicao) {
    throw new NaoEncontradoError(`Parâmetro "${chave}"`);
  }
  if (!definicao.editavel) {
    throw new RegraNegocioError(
      'PARAMETRO_NAO_EDITAVEL',
      `O parâmetro "${chave}" não pode ser alterado.`,
    );
  }

  validarTipo(chave, valor, definicao.tipo_dado);

  const anterior = await configRepo.resolver(chave, {
    auditoriaId: escopoTipo === 'AUDITORIA' ? escopoId : null,
    lojaId: escopoTipo === 'LOJA' ? escopoId : null,
    regionalId: escopoTipo === 'REGIONAL' ? escopoId : null,
  });

  const salvo = await withTransaction(async (client) => {
    const resultado = await configRepo.definir(
      { chave, escopoTipo, escopoId, valor, tipoDado: definicao.tipo_dado, autorId: autor.id },
      { client },
    );

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'configuracoes',
        entidadeId: resultado.id,
        valoresAnteriores: { chave, valor: anterior?.valor ?? null },
        valoresNovos: { chave, valor, escopo_tipo: escopoTipo, escopo_id: escopoId ?? null },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return resultado;
  });

  limparCache();
  return salvo;
}

export function limparCache() {
  cache.clear();
}

// ---------------------------------------------------------------------------

function validarTipo(chave, valor, tipoDado) {
  const tipoRecebido = Array.isArray(valor) ? 'json' : typeof valor;

  const compativel =
    (tipoDado === 'number' && tipoRecebido === 'number' && Number.isFinite(valor)) ||
    (tipoDado === 'boolean' && tipoRecebido === 'boolean') ||
    (tipoDado === 'string' && tipoRecebido === 'string') ||
    (tipoDado === 'json' && (tipoRecebido === 'json' || tipoRecebido === 'object'));

  if (!compativel) {
    throw new RegraNegocioError(
      'PARAMETRO_TIPO_INVALIDO',
      `O parâmetro "${chave}" espera um valor do tipo ${tipoDado}.`,
      { tipo_esperado: tipoDado, tipo_recebido: tipoRecebido },
    );
  }

  // Validações específicas de parâmetros cujo valor errado quebraria o cálculo.
  if (chave === CHAVES.SCORE_RISCO_PESOS) {
    const soma = Object.values(valor).reduce((t, n) => t + Number(n), 0);
    if (Math.abs(soma - 1) > 0.001) {
      throw new RegraNegocioError(
        'PESOS_INVALIDOS',
        `Os pesos do score de risco devem somar 1 (soma atual: ${soma}).`,
      );
    }
  }

  if (chave === CHAVES.DIVERGENCIA_BASE_CRITICIDADE && !['CUSTO', 'VENDA'].includes(valor)) {
    throw new RegraNegocioError('VALOR_INVALIDO', 'A base de criticidade deve ser CUSTO ou VENDA.');
  }

  if (chave === CHAVES.CONTAGEM_MAXIMO && (valor < 1 || valor > 5)) {
    throw new RegraNegocioError(
      'VALOR_INVALIDO',
      'O número máximo de contagens deve ficar entre 1 e 5.',
    );
  }

  if (chave === CHAVES.IMPORTACAO_PRODUTO_DESCONHECIDO) {
    const opcoes = ['CRIAR_AUTOMATICAMENTE', 'IGNORAR_LINHA', 'BLOQUEAR_IMPORTACAO'];
    if (!opcoes.includes(valor)) {
      throw new RegraNegocioError('VALOR_INVALIDO', `Valor deve ser um de: ${opcoes.join(', ')}.`);
    }
  }
}

export default {
  resolver,
  resolverNumero,
  resolverBooleano,
  resolverTodos,
  doCongelado,
  listar,
  definir,
  limparCache,
};
