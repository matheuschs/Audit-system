import { ACAO_LOG } from '../../config/constants.js';
import { CHAVES } from '../../config/parametros.js';
import { query, withTransaction } from '../../config/database.js';
import {
  ConflitoError,
  NaoEncontradoError,
  RegraNegocioError,
} from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import contagemRepo from '../../repositories/contagem.repository.js';
import produtoRepo from '../../repositories/produto.repository.js';
import resultadoRepo from '../../repositories/resultado.repository.js';
import auditoriaService from './auditoriaService.js';
import setoresService from './setoresService.js';
import statusMachine, { STATUS } from './statusMachine.js';

/**
 * Geração de recontagem (RN-17 e RN-19).
 *
 * Recontar não é "contar de novo por desconfiança": é o procedimento que
 * separa **erro de contagem** de **divergência real**. Por isso a segunda
 * rodada leva só o que não fechou, e é cega igual à primeira — o auditor não
 * vê nem o que o sistema diz nem o que ele mesmo contou antes. Se ele visse o
 * próprio número anterior, a recontagem viraria conferência de digitação.
 *
 * A ordem da lista sai embaralhada quando o parâmetro pede: percorrer a loja
 * na mesma sequência da primeira vez induz o mesmo erro no mesmo lugar (R-12).
 */

export const MOTIVO = Object.freeze({
  DIVERGENCIA: 'DIVERGENCIA',
  CRITICIDADE: 'CRITICIDADE',
  SOLICITACAO_GESTOR: 'SOLICITACAO_GESTOR',
  DESEMPATE: 'DESEMPATE',
});

/**
 * Abre a próxima contagem dentro de uma transação já em curso.
 *
 * Devolve `null` quando não há o que recontar — e isso não é falha: é uma
 * auditoria em que tudo fechou, ou que chegou ao número máximo de contagens.
 */
export async function abrirProxima(client, {
  auditoria, produtoIds, motivoGeracao, autor, observacao, destinos = [],
}) {
  if (!produtoIds.length) return null;

  const contagens = await contagemRepo.listarDaAuditoria(auditoria.id, { client });

  const ativa = contagens.find((c) => ['ABERTA', 'PAUSADA'].includes(c.status));
  if (ativa) {
    throw new ConflitoError(
      'CONTAGEM_ATIVA',
      `A contagem nº ${ativa.numero} ainda está aberta. Encerre-a antes de gerar outra.`,
    );
  }

  const maximo = Number(
    auditoria.parametros_congelados?.parametros?.[CHAVES.CONTAGEM_MAXIMO] ?? 3,
  );
  const proximoNumero = contagens.length + 1;

  if (proximoNumero > maximo) {
    throw new RegraNegocioError(
      'MAXIMO_DE_CONTAGENS',
      `Esta auditoria já teve ${contagens.length} contagens, e o máximo configurado é ${maximo}.`,
      { maximo, realizadas: contagens.length },
    );
  }

  const areas = await auditoriaRepo.listarAreas(auditoria.id, { client });
  const areaPadrao = areas.find((a) => a.padrao) ?? areas[0];
  if (!areaPadrao) {
    throw new RegraNegocioError('SEM_AREA', 'A auditoria não possui área de contagem.');
  }

  const contagem = await contagemRepo.abrir(
    {
      auditoriaId: auditoria.id,
      numero: proximoNumero,
      escopo: 'PARCIAL',
      motivoGeracao,
      totalPrevistos: produtoIds.length,
      autorId: autor.id,
    },
    { client },
  );

  let setoresReabertos = null;
  if (setoresService.ehSetorAtribuido(auditoria)) {
    // Cada SKU volta para quem contou os setores onde ela foi bipada; a que
    // não apareceu em lugar nenhum vai para os setores escolhidos pelo Gestor
    // ou, sem escolha, para todos. Só esses setores reabrem — os demais
    // continuam terminados (setor fechado nunca reabre por outro motivo).
    const { pares, areaIds } = await setoresService.rotearRecontagem(client, { auditoria, produtoIds, destinos });
    await contagemRepo.preSemearPares(contagem.id, pares, { client });
    await auditoriaRepo.reabrirSetores(auditoria.id, areaIds, { client });
    setoresReabertos = areaIds;
  } else {
    await contagemRepo.preSemearItens(contagem.id, areaPadrao.id, produtoIds, { client });
    await auditoriaRepo.reabrirAreas(auditoria.id, { client });
  }

  await auditLogRepo.registrar(
    {
      usuarioId: autor.id,
      usuarioNome: autor.nome,
      acao: ACAO_LOG.CRIAR,
      entidade: 'auditoria_contagens',
      entidadeId: contagem.id,
      auditoriaId: auditoria.id,
      valoresNovos: {
        numero: proximoNumero,
        escopo: 'PARCIAL',
        motivo_geracao: motivoGeracao,
        itens: produtoIds.length,
        observacao,
        ...(setoresReabertos ? { setores_reabertos: setoresReabertos } : {}),
      },
      ip: autor.ip,
      userAgent: autor.userAgent,
    },
    { client },
  );

  return contagem;
}

/**
 * Gera a recontagem a pedido do gestor.
 *
 * Sem lista explícita, entra tudo que o cálculo marcou como pendente de
 * recontagem. Com lista, entram os produtos informados — é o caminho para o
 * gestor mandar reconferir um item específico que o critério automático não
 * pegou (RN-19, última linha).
 */
/**
 * Prévia da recontagem (setores atribuídos): para onde cada produto iria, sem
 * gravar nada. Mostra por setor quem recebe quantos itens, e separa os
 * produtos que não foram bipados em setor nenhum — esses o Gestor pode
 * direcionar a setores específicos (`destinos`) ou deixar irem a todos.
 */
export async function previa(auditoriaId, { itens } = {}, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  if (!setoresService.ehSetorAtribuido(auditoria)) return { setores_atribuidos: false, itens: 0, setores: [], sem_setor: [] };

  const produtoIds = itens?.length ? itens.map(String) : await resultadoRepo.itensParaRecontagem(auditoriaId);
  const areas = (await auditoriaRepo.listarAreas(auditoriaId)).filter((a) => !a.padrao);
  const atribuicoes = await auditoriaRepo.listarAtribuicoes(auditoriaId);
  const origens = await auditoriaRepo.setoresOndeApareceu(auditoriaId, produtoIds, { client: { query } });

  const porSetor = new Map(areas.map((a) => [String(a.id), 0]));
  const comSetor = new Set();
  for (const o of origens) {
    comSetor.add(String(o.produto_id));
    porSetor.set(String(o.area_id), (porSetor.get(String(o.area_id)) ?? 0) + 1);
  }
  const semSetorIds = produtoIds.filter((id) => !comSetor.has(String(id)));
  const descricao = await contagemRepo.descreverProdutos(semSetorIds);

  return {
    setores_atribuidos: true,
    itens: produtoIds.length,
    setores: areas.map((a) => ({
      area_id: String(a.id),
      nome: a.nome,
      total: porSetor.get(String(a.id)) ?? 0,
      auditores: atribuicoes
        .filter((x) => String(x.area_id) === String(a.id))
        .map((x) => ({ usuario_id: String(x.usuario_id), nome: x.usuario_nome })),
    })),
    sem_setor: descricao.map((p) => ({ produto_id: String(p.id), codigo: p.codigo_produto, descricao: p.descricao })),
  };
}

export async function gerar(auditoriaId, { itens, motivo, observacao, destinos }, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  // Setores livres (03/11/2026): recontar é editar a quantidade na tela de
  // divergências; não se abre nova rodada de bipagem. A rota fica para as
  // auditorias do modelo antigo.
  if (setoresService.ehSetorLivre(auditoria)) {
    throw new RegraNegocioError(
      'RECONTAGEM_POR_EDICAO',
      'Nesta auditoria a recontagem é feita editando a quantidade do produto na tela de divergências.',
    );
  }

  const origem = [STATUS.CONTAGEM_FINALIZADA, STATUS.EM_RECONTAGEM, STATUS.EM_ANALISE];
  if (!origem.includes(auditoria.status)) {
    throw new RegraNegocioError(
      'STATUS_NAO_PERMITE_RECONTAGEM',
      `Auditoria em ${auditoria.status} não admite gerar recontagem.`,
      { status: auditoria.status },
    );
  }

  return withTransaction(async (client) => {
    const travada = await auditoriaRepo.travarParaAtualizacao(auditoriaId, client);
    if (!travada) throw new NaoEncontradoError('Auditoria');

    const produtoIds = itens?.length
      ? itens.map(String)
      : await resultadoRepo.itensParaRecontagem(auditoriaId, { client });

    if (!produtoIds.length) {
      throw new RegraNegocioError(
        'NADA_A_RECONTAR',
        'Nenhum item pendente de recontagem nesta auditoria.',
      );
    }

    // Auditoria reaberta depois de apagarem o catálogo (RN-50): o bip agora cai
    // no produto reimportado, que é outro registro, e o saldo continua no antigo.
    // A recontagem mostraria uma divergência que não existe.
    const excluidos = await produtoRepo.listarCodigosExcluidos(produtoIds, { client });
    if (excluidos.length) {
      const exemplos = excluidos.slice(0, 5).join(', ');
      throw new RegraNegocioError(
        'RECONTAGEM_PRODUTO_EXCLUIDO',
        `${excluidos.length} SKU(s) desta recontagem saíram do catálogo depois da contagem (${exemplos}). `
          + 'Esses itens não podem ser recontados; siga a análise com o resultado já apurado.',
        { codigos: excluidos },
      );
    }

    const contagem = await abrirProxima(client, {
      auditoria: travada,
      produtoIds,
      motivoGeracao: itens?.length ? MOTIVO.SOLICITACAO_GESTOR : MOTIVO.DIVERGENCIA,
      autor,
      observacao,
      destinos,
    });

    await statusMachine.transicionar(client, {
      auditoria: travada,
      statusNovo: STATUS.EM_RECONTAGEM,
      autor,
      motivo,
      metadados: {
        contagem_id: String(contagem.id),
        contagem_numero: contagem.numero,
        itens: produtoIds.length,
      },
      // Achado real: AUDITORIA_RECONTAGEM_GERADA lê `ctx.recontagem.{numero,
      // itens}`, não `metadados` — o texto sempre mostrava "0 item(ns),
      // contagem nº —" neste caminho manual (o automático, dentro de
      // `cicloVidaService`, já passava isso certo).
      contextoNotificacao: {
        recontagem: { numero: contagem.numero, itens: produtoIds.length },
      },
    });

    return {
      contagem,
      itens: produtoIds.length,
      auditoria: await auditoriaRepo.buscarPorId(auditoriaId, { client }),
    };
  });
}

/**
 * A lista da recontagem, na ordem em que o auditor deve percorrê-la.
 *
 * Nada de quantidade, custo ou classificação: a recontagem é cega igual à
 * primeira contagem (RN-17). Sai o produto e onde procurá-lo, mais nada.
 */
export function ordenarListaCega(produtoIds, { embaralhar, semente }) {
  if (!embaralhar) return [...produtoIds];

  // Embaralhamento determinístico a partir da semente (o id da contagem):
  // dois auditores que abrirem a mesma lista veem a mesma ordem, e reabrir a
  // tela não reordena tudo no meio do trabalho.
  const lista = [...produtoIds];
  let estado = Number(semente) || 1;

  for (let i = lista.length - 1; i > 0; i -= 1) {
    estado = (estado * 1103515245 + 12345) % 2147483648;
    const j = estado % (i + 1);
    [lista[i], lista[j]] = [lista[j], lista[i]];
  }
  return lista;
}

export default { MOTIVO, abrirProxima, gerar, previa, ordenarListaCega };
