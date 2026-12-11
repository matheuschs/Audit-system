import { ACAO_LOG } from '../../config/constants.js';
import { withTransaction } from '../../config/database.js';
import { NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import movimentacaoRepo from '../../repositories/movimentacao.repository.js';
import produtoRepo from '../../repositories/produto.repository.js';
import auditoriaService from '../auditoria/auditoriaService.js';
import { STATUS } from '../auditoria/statusMachine.js';

/**
 * Movimentações durante a auditoria (RN-15).
 *
 * A janela em que registrá-las faz sentido é da contagem à análise: antes
 * disso o saldo nem foi congelado, e depois a auditoria já virou prova.
 * Registrar uma entrada com a auditoria finalizada mudaria um número que
 * alguém já assinou.
 */

const STATUS_EDITAVEIS = [
  STATUS.EM_CONTAGEM,
  STATUS.CONTAGEM_FINALIZADA,
  STATUS.EM_RECONTAGEM,
  STATUS.EM_ANALISE,
];

export async function listar(auditoriaId, principal, filtros = {}) {
  await auditoriaService.obter(auditoriaId, principal, { comDetalhes: false });
  return movimentacaoRepo.listar(auditoriaId, filtros);
}

export async function registrar(auditoriaId, dados, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  garantirJanela(auditoria);

  const produto = await produtoRepo.buscarPorId(dados.produto_id);
  if (!produto) throw new NaoEncontradoError('Produto');

  return withTransaction(async (client) => {
    const movimentacao = await movimentacaoRepo.criar(
      { ...dados, auditoria_id: auditoriaId, autor_id: autor.id },
      { client },
    );

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.CRIAR,
        entidade: 'auditoria_movimentacoes',
        entidadeId: movimentacao.id,
        auditoriaId,
        valoresNovos: {
          produto: produto.codigo_produto,
          tipo: dados.tipo,
          quantidade: dados.quantidade,
          documento: dados.documento,
        },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return movimentacao;
  });
}

/**
 * Liga ou desliga a movimentação do cálculo.
 *
 * O registro continua lá em qualquer caso. Desconsiderar é uma decisão de
 * auditoria — "esta nota não deveria entrar" —, e apagar a decisão junto com o
 * dado tiraria a única evidência de que ela foi tomada.
 *
 * Não invalida cache: a movimentação só entra no resultado quando a auditoria é reapurada, e a
 * apuração já invalida os derivados (`cacheService.invalidarDerivadosDeAuditoria`).
 */
export async function alternarConsiderada(auditoriaId, movimentacaoId, considerada, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  garantirJanela(auditoria);

  return withTransaction(async (client) => {
    const movimentacao = await movimentacaoRepo.definirConsiderada(
      movimentacaoId, auditoriaId, considerada, { client },
    );
    if (!movimentacao) throw new NaoEncontradoError('Movimentação');

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_movimentacoes',
        entidadeId: movimentacaoId,
        auditoriaId,
        valoresAnteriores: { considerada: !considerada },
        valoresNovos: { considerada },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return movimentacao;
  });
}

function garantirJanela(auditoria) {
  if (!STATUS_EDITAVEIS.includes(auditoria.status)) {
    throw new RegraNegocioError(
      'FORA_DA_JANELA_DE_MOVIMENTACAO',
      `Auditoria em ${auditoria.status} não aceita registro de movimentação.`,
      { status: auditoria.status, permitidos: STATUS_EDITAVEIS },
    );
  }
}

// Reaproveitados pela integração ERP (seção 38): a janela em que uma
// movimentação faz sentido é a mesma, venha ela de lançamento manual ou de
// sincronização automática.
export { garantirJanela, STATUS_EDITAVEIS };

export default { listar, registrar, alternarConsiderada, garantirJanela, STATUS_EDITAVEIS };
