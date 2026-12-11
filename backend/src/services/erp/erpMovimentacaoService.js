import { ACAO_LOG } from '../../config/constants.js';
import { CHAVES } from '../../config/parametros.js';
import { withTransaction } from '../../config/database.js';
import logger from '../../config/logger.js';
import { NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import lojaRepo from '../../repositories/loja.repository.js';
import movimentacaoRepo from '../../repositories/movimentacao.repository.js';
import produtoRepo from '../../repositories/produto.repository.js';
import erpSincronizacaoRepo from '../../repositories/erpSincronizacao.repository.js';
import auditoriaService from '../auditoria/auditoriaService.js';
import configService from '../config/configService.js';
import { garantirJanela } from '../calculo/movimentacaoService.js';
import erpDriverPadrao from './erpDriver.js';
import { excedeQuantidade } from '../../utils/limitesNumericos.js';

/**
 * Movimentações em tempo real (seção 38) — o mesmo destino de um lançamento
 * manual (`auditoria_movimentacoes`, origem 'ERP' em vez de 'MANUAL'), só que
 * a fonte é o driver de ERP, não o formulário.
 *
 * Idempotência é o requisito central de "tempo real por polling": o mesmo
 * evento pode chegar mais de uma vez (reconexão, reentrega), e não pode virar
 * duas movimentações. `id_externo` com índice único parcial por auditoria
 * (migration 1700000013) é quem garante isso — o `catch` da violação de
 * unicidade abaixo não é tratamento de erro, é o caminho esperado de "isto já
 * foi processado".
 */

const CODIGO_VIOLACAO_UNICIDADE = '23505';

/** Rota HTTP — checa acesso do principal antes de sincronizar. */
export async function sincronizar({ auditoriaId, autor, principal, driver = erpDriverPadrao }) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  return executar(auditoria, { autor, driver });
}

/**
 * Núcleo da sincronização — usado tanto pela rota manual quanto pelo poller
 * (`jobs/erpPoller.js`). O poller já filtrou as auditorias elegíveis por
 * status antes de chamar, e não tem um usuário para checar permissão contra:
 * é processo do sistema, não pedido de alguém.
 */
export async function executar(auditoria, { autor, driver = erpDriverPadrao } = {}) {
  garantirJanela(auditoria);

  const habilitada = await configService.resolverBooleano(
    CHAVES.ERP_MOVIMENTACAO_TEMPO_REAL_HABILITADA,
    { lojaId: auditoria.loja_id },
    false,
  );
  if (!habilitada) {
    throw new RegraNegocioError(
      'ERP_MOVIMENTACAO_DESABILITADA',
      'A sincronização de movimentações via ERP não está habilitada para esta loja.',
    );
  }

  const loja = await lojaRepo.buscarPorId(auditoria.loja_id);
  const ultima = await erpSincronizacaoRepo.ultimaConcluida(auditoria.id, 'MOVIMENTACAO');
  const registro = await erpSincronizacaoRepo.iniciar({
    auditoriaId: auditoria.id, tipo: 'MOVIMENTACAO', iniciadaPor: autor?.id ?? null,
  });

  try {
    const eventos = await driver.buscarMovimentacoes({ loja, desde: ultima?.cursor_externo ?? null });

    if (!eventos.length) {
      await erpSincronizacaoRepo.concluir(registro.id, {
        itensRecebidos: 0, itensProcessados: 0, itensIgnorados: 0,
      });
      return { recebidas: 0, processadas: 0, ignoradas: 0 };
    }

    const codigos = [...new Set(eventos.map((e) => e.codigo_produto))];
    const produtosPorCodigo = await produtoRepo.mapearCodigos(codigos);

    let processadas = 0;
    let ignoradas = 0;
    // Avança sempre até o mais recente RECEBIDO, mesmo quando ignorado (produto
    // não encontrado): senão o próximo ciclo pediria de novo o mesmo evento
    // sem produto para sempre.
    let cursorNovo = ultima?.cursor_externo ?? null;

    for (const evento of eventos) {
      if (!cursorNovo || new Date(evento.ocorrido_em) > new Date(cursorNovo)) {
        cursorNovo = evento.ocorrido_em;
      }

      const produto = produtosPorCodigo.get(evento.codigo_produto);
      if (!produto) {
        ignoradas += 1;
        continue;
      }
      // Quantidade que a coluna não comporta estouraria no INSERT e abortaria o
      // ciclo inteiro: o evento é ignorado, como o de produto desconhecido.
      // Fica registrado: sem rastro, o evento sumiria só no contador.
      if (excedeQuantidade(evento.quantidade)) {
        ignoradas += 1;
        logger.warn(
          {
            auditoriaId: auditoria.id,
            idExterno: evento.id_externo,
            codigoProduto: evento.codigo_produto,
            quantidade: String(evento.quantidade),
          },
          'ERP: movimentação ignorada, quantidade fora do limite que a coluna comporta',
        );
        continue;
      }

      try {
        await withTransaction((client) => movimentacaoRepo.criar(
          {
            auditoria_id: auditoria.id,
            produto_id: produto.id,
            tipo: evento.tipo,
            origem: 'ERP',
            quantidade: evento.quantidade,
            documento: evento.documento,
            ocorrido_em: evento.ocorrido_em,
            autor_id: autor?.id ?? null,
            id_externo: evento.id_externo,
          },
          { client },
        ));
        processadas += 1;
      } catch (erro) {
        if (erro.code === CODIGO_VIOLACAO_UNICIDADE) {
          ignoradas += 1;
          continue;
        }
        throw erro;
      }
    }

    await erpSincronizacaoRepo.concluir(registro.id, {
      itensRecebidos: eventos.length, itensProcessados: processadas, itensIgnorados: ignoradas,
      cursorExterno: cursorNovo,
    });

    if (processadas) {
      await auditLogRepo.registrar({
        usuarioId: autor?.id ?? null,
        usuarioNome: autor?.nome ?? 'Integração ERP',
        acao: ACAO_LOG.CRIAR,
        entidade: 'auditoria_erp_sincronizacoes',
        entidadeId: registro.id,
        auditoriaId: auditoria.id,
        valoresNovos: { tipo: 'MOVIMENTACAO', processadas, ignoradas },
        ip: autor?.ip,
        userAgent: autor?.userAgent,
      });
    }

    return { recebidas: eventos.length, processadas, ignoradas };
  } catch (erro) {
    await erpSincronizacaoRepo.falhar(registro.id, erro.message).catch(() => {});
    throw erro;
  }
}

export default { sincronizar, executar };
