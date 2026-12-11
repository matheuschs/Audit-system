import { ACAO_LOG } from '../../config/constants.js';
import { CHAVES } from '../../config/parametros.js';
import { withTransaction } from '../../config/database.js';
import { NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import auditoriaService from '../auditoria/auditoriaService.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import lojaRepo from '../../repositories/loja.repository.js';
import snapshotRepo from '../../repositories/snapshot.repository.js';
import erpSincronizacaoRepo from '../../repositories/erpSincronizacao.repository.js';
import importacaoMapeamentoRepo from '../../repositories/importacaoMapeamento.repository.js';
import configService from '../config/configService.js';
import guards from '../auditoria/guards.js';
import cicloVidaService from '../auditoria/cicloVidaService.js';
import statusMachine, { STATUS } from '../auditoria/statusMachine.js';
import { carregarAuditoriaEditavel, casarPorEan, resolverProdutos } from '../importacao/importacaoService.js';
import mapeamentoService from '../importacao/mapeamentoService.js';
import validacaoService from '../importacao/validacaoService.js';
import erpDriverPadrao from './erpDriver.js';

/**
 * Saldo de estoque por API (seções 7/38) — o mesmo destino da importação por
 * arquivo (uma nova versão de `auditoria_snapshots`), só que a origem dos
 * itens é a resposta do driver de ERP em vez de um arquivo em disco.
 *
 * Reaproveita da importação por arquivo:
 *   · `resolverProdutos` — a política de produto desconhecido (RN-04) é a
 *     mesma, venha o item de CSV ou de API.
 *   · `validacaoService.validarLinha` — pura, recebe campos/cabeçalho já
 *     separados, não sabe se vieram de uma linha de planilha ou de uma chave
 *     de JSON.
 *   · `mapeamentoService.sugerirMapeamento` — o ERP também não vai falar a
 *     língua do sistema; a única diferença é que aqui não existe tela para o
 *     gestor confirmar o mapa a cada sincronização, então o mapa sugerido na
 *     primeira vez é salvo como template padrão (`importacao_mapeamentos`,
 *     Fase 2, nunca usada até aqui) para as próximas.
 */

export async function sincronizarSaldo({ auditoriaId, autor, principal, driver = erpDriverPadrao }) {
  const auditoria = await carregarAuditoriaEditavel(auditoriaId, principal);

  const habilitado = await configService.resolverBooleano(
    CHAVES.ERP_SALDO_VIA_API_HABILITADO,
    { lojaId: auditoria.loja_id },
    false,
  );
  if (!habilitado) {
    throw new RegraNegocioError(
      'ERP_SALDO_DESABILITADO',
      'A sincronização de saldo via ERP não está habilitada para esta loja.',
    );
  }

  const loja = await lojaRepo.buscarPorId(auditoria.loja_id);
  const registro = await erpSincronizacaoRepo.iniciar({
    auditoriaId, tipo: 'SALDO', iniciadaPor: autor?.id ?? null,
  });

  try {
    const resposta = await driver.buscarSaldo({ loja });
    if (!resposta.linhas?.length) {
      throw new RegraNegocioError('ERP_SALDO_VAZIO', 'O ERP não retornou nenhum item de saldo para esta loja.');
    }

    const mapa = await resolverMapa({ lojaId: auditoria.loja_id, colunas: resposta.colunas });
    const convertidos = converterLinhas(resposta.linhas, mapa, await lojaRepo.prefixosEan(auditoria.loja_id));
    // Mesmo casamento por EAN da importação por arquivo: o saldo vai para o produto em
    // que a bipagem do código de barras cai, e não para um duplicado (18/11/2026).
    const casamento = await casarPorEan(convertidos.itens);
    const { itens } = casamento;
    const ocorrenciasErro = [
      ...convertidos.ocorrenciasErro,
      ...casamento.ocorrencias.filter((o) => o.severidade === 'ERRO'),
    ];

    if (ocorrenciasErro.length) {
      throw new RegraNegocioError(
        'ERP_SALDO_INVALIDO',
        `${ocorrenciasErro.length} linha(s) do ERP com erro impedem a sincronização.`,
        { ocorrencias: ocorrenciasErro.slice(0, 20) },
      );
    }
    if (!itens.length) {
      throw new RegraNegocioError('ERP_SALDO_SEM_ITENS', 'Nenhuma linha do ERP produziu item válido.');
    }

    const politicaProduto = await configService.resolver(
      CHAVES.IMPORTACAO_PRODUTO_DESCONHECIDO,
      { lojaId: auditoria.loja_id },
    );

    const resultado = await withTransaction(async (client) => {
      const travada = await auditoriaRepo.travarParaAtualizacao(auditoriaId, client);
      if (!guards.podeImportarSaldo(travada.status)) {
        throw new RegraNegocioError(
          'IMPORTACAO_FORA_DE_JANELA',
          `Auditoria em ${travada.status} não aceita importação de saldo.`,
        );
      }

      const ultimo = await snapshotRepo.ultimoDaAuditoria(auditoriaId, { client });
      if (ultimo?.congelado_em) {
        throw new RegraNegocioError(
          'IMPORTACAO_FORA_DE_JANELA',
          'O saldo desta auditoria já foi congelado e não pode ser trocado.',
        );
      }

      const resolvidos = await resolverProdutos({
        itens, politicaProduto, autorId: autor?.id ?? null, client,
        categoriasFiltro: travada.tipo === 'CICLICA' ? travada.categorias : null,
      });
      if (!resolvidos.itens.length) {
        throw new RegraNegocioError(
          'NENHUM_PRODUTO_RESOLVIDO',
          'Nenhum item retornado pelo ERP pôde ser associado a um produto cadastrado.',
          { ignorados: resolvidos.ignorados },
        );
      }

      const snapshot = await snapshotRepo.criarVersao(
        { auditoriaId, importacaoId: null, origem: 'API', autorId: autor?.id ?? null },
        { client },
      );
      await snapshotRepo.inserirItens(snapshot.id, resolvidos.itens, { client });
      const totais = await snapshotRepo.consolidarTotais(snapshot.id, { client });
      await auditoriaRepo.definirSnapshot(auditoriaId, snapshot.id, { client });

      if (travada.status === STATUS.AGENDADA || travada.status === STATUS.PREPARANDO) {
        await statusMachine.transicionar(client, {
          auditoria: travada,
          statusNovo: STATUS.PREPARANDO,
          autor,
          metadados: {
            origem: 'ERP',
            snapshot_id: String(snapshot.id),
            snapshot_versao: snapshot.versao,
            total_skus: totais.total_skus,
            produtos_criados: resolvidos.criados,
            itens_ignorados: resolvidos.ignorados,
          },
        });
      }

      // Saldo depois da contagem: congela, concilia e apura as divergências agora.
      if (travada.status === STATUS.CONTAGEM_FINALIZADA) {
        await cicloVidaService.apurarAposSaldo(client, {
          auditoriaId, autor: autor ?? { id: null, nome: 'Integração ERP' },
        });
      }

      await auditLogRepo.registrar(
        {
          usuarioId: autor?.id ?? null,
          usuarioNome: autor?.nome ?? 'Integração ERP',
          acao: ACAO_LOG.CRIAR,
          entidade: 'auditoria_erp_sincronizacoes',
          entidadeId: registro.id,
          auditoriaId,
          valoresNovos: { tipo: 'SALDO', snapshot_id: String(snapshot.id), itens: resolvidos.itens.length },
          ip: autor?.ip,
          userAgent: autor?.userAgent,
        },
        { client },
      );

      return {
        snapshot: { ...snapshot, ...totais },
        produtos_criados: resolvidos.criados,
        itens_ignorados: resolvidos.ignorados,
        itens_recebidos: resposta.linhas.length,
        itens_processados: resolvidos.itens.length,
      };
    });

    await erpSincronizacaoRepo.concluir(registro.id, {
      itensRecebidos: resultado.itens_recebidos,
      itensProcessados: resultado.itens_processados,
      itensIgnorados: resultado.itens_ignorados,
      snapshotId: resultado.snapshot.id,
    });

    return resultado;
  } catch (erro) {
    await erpSincronizacaoRepo.falhar(registro.id, erro.message).catch(() => {});
    throw erro;
  }
}

/** Histórico de sincronizações (SALDO e/ou MOVIMENTACAO) — usado pelo controller de ERP. */
export async function listarSincronizacoes(auditoriaId, principal, { tipo } = {}) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  return erpSincronizacaoRepo.listarDaAuditoria(auditoriaId, { tipo });
}

// ---------------------------------------------------------------------------

/** Usa o template salvo (RN-01 aplicada sem intervenção manual); detecta e salva na primeira vez. */
async function resolverMapa({ lojaId, colunas }) {
  const template = await importacaoMapeamentoRepo.buscarPadrao({ lojaId, origemPrefixo: 'ERP' });
  if (template) return template.mapa;

  const sugestao = mapeamentoService.sugerirMapeamento(colunas);
  if (sugestao.faltando.length) {
    throw new RegraNegocioError(
      'MAPEAMENTO_ERP_INCOMPLETO',
      `O ERP não trouxe coluna reconhecível para: ${sugestao.faltando.join(', ')}.`,
      { faltando: sugestao.faltando, colunas },
    );
  }

  await withTransaction((client) => importacaoMapeamentoRepo.salvarPadraoGlobal(
    { nome: 'ERP — detectado automaticamente', origem: 'ERP', mapa: sugestao.mapa },
    { client },
  ));
  return sugestao.mapa;
}

/** Converte cada registro do ERP (objeto chave→valor) em item de saldo validado. */
function converterLinhas(linhas, mapa, prefixosEan = []) {
  const codigosVistos = new Set();
  const itens = [];
  const ocorrenciasErro = [];

  linhas.forEach((linha, indice) => {
    const cabecalho = Object.keys(linha);
    const campos = cabecalho.map((coluna) => String(linha[coluna] ?? ''));

    const { item, ocorrencias } = validacaoService.validarLinha({
      campos,
      cabecalho,
      mapa,
      numero: indice + 1,
      separadorDecimal: '.',
      codigosVistos,
      permitirQuantidadeZero: true,
      prefixosEan,
    });

    ocorrenciasErro.push(...ocorrencias.filter((o) => o.severidade === 'ERRO'));
    if (item) itens.push(item);
  });

  validacaoService.garantirTotaisDoSaldo(itens);

  return { itens, ocorrenciasErro };
}

export default { sincronizarSaldo, listarSincronizacoes };

