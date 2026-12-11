import { ACAO_LOG, PERM } from '../../config/constants.js';
import { withTransaction } from '../../config/database.js';
import {
  NaoAutorizadoError,
  NaoEncontradoError,
  RegraNegocioError,
} from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import justificativaRepo from '../../repositories/justificativa.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import parametrizacaoRepo from '../../repositories/parametrizacao.repository.js';
import resultadoRepo from '../../repositories/resultado.repository.js';
import auditoriaService from '../auditoria/auditoriaService.js';
import cacheService from '../cache/cacheService.js';
import permissaoService from '../auth/permissaoService.js';
import { STATUS_TRATATIVA } from '../auditoria/statusMachine.js';
import eventoService from '../notificacao/eventoService.js';
import { contextoDaAuditoria } from '../notificacao/contextoAuditoria.js';

/**
 * Justificativa de divergência (RN-27, RN-28, RN-29).
 *
 * O parâmetro que decide se uma justificativa é exigida (`exige_justificativa`
 * na faixa de criticidade) já está congelado na linha do resultado desde o
 * cálculo — este service não reavalia isso, só verifica o que a linha diz.
 * É a garantia da RN-27: mudar a faixa "Alta" amanhã não muda o que já foi
 * exigido de alguém hoje.
 */

export async function listarPorItem(auditoriaId, produtoId, principal) {
  const item = await obterItemComAcesso(auditoriaId, produtoId, principal);
  return justificativaRepo.listarPorItem(item.id);
}

/**
 * Registra uma nova tentativa de justificativa (RN-28).
 *
 * Sempre cria uma linha nova, mesmo que já exista uma anterior REPROVADA —
 * o histórico de tentativas é parte da prova, não algo para sobrescrever.
 */
export async function registrar(auditoriaId, produtoId, dados, autor, principal, { emitirAviso = true } = {}) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  garantirJanela(auditoria);

  const item = await obterItem(auditoriaId, produtoId);

  const motivo = await parametrizacaoRepo.buscarMotivoPorId(dados.motivo_id);
  if (!motivo || !motivo.ativo) throw new NaoEncontradoError('Motivo de divergência ativo');

  // Observação e evidência NÃO são mais obrigatórias (decisão do negócio,
  // 12/11/2026): a loja justifica só com o motivo. `exige_observacao` e
  // `exige_evidencia` seguem gravados no motivo e na faixa, mas nada os impõe
  // aqui; ambos continuam possíveis, como opcionais (RN-28).

  garantirQuantidadeDentroDaDivergencia(dados.quantidade_justificada, item.divergencia_quantidade);

  return withTransaction(async (client) => {
    const justificativa = await justificativaRepo.criar(
      { ...dados, item_resultado_id: item.id, autor_id: autor.id },
      { client },
    );

    // JUSTIFICADA cobre tanto o primeiro envio quanto o reenvio depois de uma
    // reprovação: o item volta a ter algo pendente de avaliação.
    await marcarStatusTratativa(item.id, 'JUSTIFICADA', { client });

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.CRIAR,
        entidade: 'auditoria_justificativas',
        entidadeId: justificativa.id,
        auditoriaId,
        valoresNovos: {
          produto_id: String(produtoId),
          motivo: motivo.codigo,
          observacao: dados.observacao,
        },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    // Em lote o aviso é um só, no fim (ver `registrarEmLote`): 700 justificativas
    // não podem virar 700 e-mails para o gestor.
    if (emitirAviso) {
      const contextoNotificacao = await contextoDaAuditoria(
        auditoria,
        {
          autor: { id: autor.id, nome: autor.nome },
          item: { produto: item.produto_descricao, codigo: item.codigo_produto },
          justificativa: { motivo: motivo.nome },
        },
        { client },
      );
      await eventoService.emitir(client, {
        tipoCodigo: 'AUDITORIA_JUSTIFICATIVA_REGISTRADA',
        contexto: contextoNotificacao,
        ocorrencia: `justificativa${justificativa.id}`,
      });
    }

    return justificativa;
  });
}

/** RN-29 — só o autor edita, e só enquanto PENDENTE. */
export async function editar(justificativaId, dados, autor, principal) {
  const atual = await justificativaRepo.buscarPorId(justificativaId);
  if (!atual) throw new NaoEncontradoError('Justificativa');

  const auditoria = await auditoriaRepo.buscarPorId(atual.auditoria_id);
  await auditoriaService.garantirAcesso(auditoria, principal);
  garantirJanela(auditoria);

  if (atual.status !== 'PENDENTE') {
    throw new RegraNegocioError(
      'JUSTIFICATIVA_NAO_EDITAVEL',
      atual.status === 'APROVADA'
        ? 'Justificativa aprovada não pode ser editada. Reabra a auditoria para revisar.'
        : 'Esta justificativa já foi avaliada e não pode ser editada.',
      { status: atual.status },
    );
  }

  if (String(atual.usuario_id) !== String(autor.id)) {
    throw new NaoAutorizadoError('Só quem registrou a justificativa pode editá-la.');
  }

  if (dados.motivo_id && dados.motivo_id !== String(atual.motivo_id)) {
    const motivo = await parametrizacaoRepo.buscarMotivoPorId(dados.motivo_id);
    if (!motivo || !motivo.ativo) throw new NaoEncontradoError('Motivo de divergência ativo');
  }

  garantirQuantidadeDentroDaDivergencia(
    dados.quantidade_justificada ?? atual.quantidade_justificada,
    atual.divergencia_quantidade,
  );

  return withTransaction(async (client) => {
    const editada = await justificativaRepo.editar(
      justificativaId,
      {
        motivo_id: dados.motivo_id ?? atual.motivo_id,
        observacao: dados.observacao ?? atual.observacao,
        quantidade_justificada: dados.quantidade_justificada ?? atual.quantidade_justificada,
        autor_id: autor.id,
      },
      { client },
    );
    if (!editada) {
      throw new RegraNegocioError(
        'JUSTIFICATIVA_NAO_EDITAVEL',
        'Outra pessoa avaliou esta justificativa antes da sua edição.',
      );
    }

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_justificativas',
        entidadeId: justificativaId,
        auditoriaId: atual.auditoria_id,
        valoresAnteriores: {
          motivo_id: String(atual.motivo_id), observacao: atual.observacao,
          quantidade_justificada: atual.quantidade_justificada,
        },
        valoresNovos: {
          motivo_id: dados.motivo_id ?? String(atual.motivo_id),
          observacao: dados.observacao ?? atual.observacao,
          quantidade_justificada: dados.quantidade_justificada ?? atual.quantidade_justificada,
        },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return editada;
  });
}

/**
 * Aprova ou reprova (`justificativa.avaliar`, perfil Gestor de Auditoria).
 *
 * Uma decisão aqui refaz a cadeia de aprovação da auditoria: qualquer
 * aprovação anterior refletia um resultado que acabou de mudar de figura, e
 * mantê-la valendo seria pior do que pedir de novo (ver aprovacaoRepo.reiniciar).
 */
export async function avaliar(justificativaId, { decisao, parecer }, autor, principal) {
  const atual = await justificativaRepo.buscarPorId(justificativaId);
  if (!atual) throw new NaoEncontradoError('Justificativa');

  const auditoria = await auditoriaRepo.buscarPorId(atual.auditoria_id);
  await auditoriaService.garantirAcesso(auditoria, principal);
  garantirJanela(auditoria);

  if (!permissaoService.temAlgumaPermissao(principal, [PERM.JUSTIFICATIVA_AVALIAR])) {
    throw new NaoAutorizadoError('Você não tem permissão para avaliar justificativas.');
  }

  // Segregação de funções: na prática já é garantida por perfil
  // (`justificativa.registrar` é do Gestor da Loja, `.avaliar` é do Gestor
  // de Auditoria, conjuntos disjuntos) — mas o ADMIN acumula as duas
  // permissões, e sem esta checagem ele poderia aprovar a própria
  // justificativa. Não basta esconder o botão no frontend.
  if (String(atual.usuario_id) === String(autor.id)) {
    throw new NaoAutorizadoError('Você não pode avaliar uma justificativa registrada por você.');
  }

  if (atual.status !== 'PENDENTE') {
    throw new RegraNegocioError(
      'JUSTIFICATIVA_JA_AVALIADA',
      `Esta justificativa já foi ${atual.status === 'APROVADA' ? 'aprovada' : 'reprovada'}.`,
    );
  }

  return withTransaction(async (client) => {
    const avaliada = await justificativaRepo.avaliar(
      justificativaId, { decisao, parecer, avaliadorId: autor.id }, { client },
    );
    if (!avaliada) {
      throw new RegraNegocioError('JUSTIFICATIVA_JA_AVALIADA', 'Outra pessoa avaliou primeiro.');
    }

    await marcarStatusTratativa(atual.item_resultado_id, decisao, { client });

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_justificativas',
        entidadeId: justificativaId,
        auditoriaId: atual.auditoria_id,
        valoresAnteriores: { status: 'PENDENTE' },
        valoresNovos: { status: decisao, parecer },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    const contextoNotificacao = await contextoDaAuditoria(
      auditoria,
      {
        autor: { id: autor.id, nome: autor.nome },
        autorId: atual.usuario_id,
        motivo: parecer,
        item: { produto: atual.produto_descricao, codigo: atual.codigo_produto },
      },
      { client },
    );
    await eventoService.emitir(client, {
      tipoCodigo: decisao === 'APROVADA' ? 'AUDITORIA_JUSTIFICATIVA_APROVADA' : 'AUDITORIA_JUSTIFICATIVA_REPROVADA',
      contexto: contextoNotificacao,
      ocorrencia: `justificativa${justificativaId}:${decisao}`,
    });

    return avaliada;
  });
}

// ---------------------------------------------------------------------------

async function obterItem(auditoriaId, produtoId) {
  const item = await resultadoRepo.obterItem(auditoriaId, produtoId);
  if (!item) throw new NaoEncontradoError('Item apurado');
  return item;
}

async function obterItemComAcesso(auditoriaId, produtoId, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  return obterItem(auditoriaId, produtoId);
}

function garantirJanela(auditoria) {
  if (!STATUS_TRATATIVA.includes(auditoria.status)) {
    throw new RegraNegocioError(
      'FORA_DA_JANELA_DE_TRATATIVA',
      `Auditoria em ${auditoria.status} não admite tratativa de divergências agora.`,
      { status: auditoria.status },
    );
  }
}

/**
 * A quantidade coberta é opcional (em branco = justifica a divergência
 * inteira), mas quando informada não pode passar do que foi de fato apurado
 * — senão a justificativa cobriria mais falta/sobra do que existe. Zero e
 * negativos também não fazem sentido: seriam uma "justificativa de nada".
 */
function garantirQuantidadeDentroDaDivergencia(quantidadeJustificada, divergenciaQuantidade) {
  if (quantidadeJustificada === undefined || quantidadeJustificada === null) return;

  const quantidade = Number(quantidadeJustificada);
  const maximo = Math.abs(Number(divergenciaQuantidade));

  if (!(quantidade > 0) || quantidade > maximo) {
    throw new RegraNegocioError(
      'QUANTIDADE_ACIMA_DA_DIVERGENCIA',
      `A quantidade coberta deve ser maior que zero e no máximo ${maximo} — o total apurado da divergência.`,
      { maximo },
    );
  }
}

async function marcarStatusTratativa(itemResultadoId, statusNovo, { client }) {
  await client.query(
    'UPDATE auditoria_itens_resultado SET status_tratativa = $2 WHERE id = $1',
    [itemResultadoId, statusNovo],
  );
  // Ponto único de toda mudança de `status_tratativa`: a Central e as Prioridades leem esse campo.
  await cacheService.invalidarDerivadosDeAuditoria(client);
}

/**
 * Fila de avaliação: as justificativas PENDENTES da auditoria, com o produto
 * de cada uma — o que o Gestor percorre em lote em vez de abrir item a item.
 */
export async function listarPendentes(auditoriaId, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  const todas = await justificativaRepo.listarPorAuditoria(auditoriaId);
  return todas.filter((j) => j.status === 'PENDENTE');
}

/**
 * Avalia várias de uma vez, uma a uma pelas MESMAS regras de `avaliar`
 * (permissão, segregação de funções, janela, transação por justificativa).
 * Uma falha não derruba as demais: devolve o que foi avaliado e o que não foi,
 * com o motivo, para a tela mostrar o que sobrou na fila.
 */
export async function avaliarEmLote(auditoriaId, { ids, decisao, parecer }, autor, principal) {
  const pendentes = await listarPendentes(auditoriaId, principal);
  const daAuditoria = new Set(pendentes.map((j) => String(j.id)));
  const avaliadas = [];
  const falhas = [];

  for (const id of [...new Set(ids.map(String))]) {
    if (!daAuditoria.has(id)) {
      falhas.push({ id, mensagem: 'Não está pendente nesta auditoria.' });
      continue;
    }
    try {
      await avaliar(id, { decisao, parecer }, autor, principal);
      avaliadas.push(id);
    } catch (erro) {
      falhas.push({ id, mensagem: erro.message });
    }
  }
  return { avaliadas, falhas };
}

/**
 * O motivo serve à classificação? Mesma regra do formulário (`motivosCompativeis`
 * no frontend): falta e não localizado pedem motivo de FALTA, sobra e inesperado
 * pedem de SOBRA; "AMBOS" serve aos dois. Classificação fora dessa lista não restringe.
 */
function motivoServeA(motivo, classificacao) {
  const tipo = { FALTA: 'FALTA', NAO_LOCALIZADO: 'FALTA', SOBRA: 'SOBRA', INESPERADO: 'SOBRA' }[classificacao];
  return !tipo || motivo.tipo_aplicavel === 'AMBOS' || motivo.tipo_aplicavel === tipo;
}

/** Por que este item não entra no lote (ou `null` se entra). */
function recusaDoItemNoLote(item, motivo) {
  if (!item.exige_justificativa) return 'Este item não exige justificativa.';
  if (['JUSTIFICADA', 'APROVADA'].includes(item.status_tratativa)) {
    return item.status_tratativa === 'APROVADA'
      ? 'A justificativa deste item já foi aprovada.'
      : 'Este item já tem justificativa aguardando avaliação.';
  }
  if (!motivoServeA(motivo, item.classificacao)) {
    return `O motivo "${motivo.nome}" não se aplica a este tipo de divergência.`;
  }
  return null;
}

/**
 * Justifica vários itens com o MESMO motivo (e a mesma observação, opcional) —
 * a ferramenta de quem tem centenas de itens com a mesma causa.
 *
 * Quem registra continua sendo quem chama: a justificativa sai em nome dele, e é
 * ele quem responde pela causa informada. Cada item passa pelas MESMAS regras de
 * `registrar` (acesso, janela da tratativa, transação por item) mais as do lote:
 * só entra o item que exige justificativa, ainda não tem uma enviada ou aprovada
 * e cujo motivo serve à classificação. Falha de um item não derruba os demais:
 * devolve `{ registradas, falhas }`. O gestor recebe UM aviso no fim, não um por item.
 */
export async function registrarEmLote(auditoriaId, { produto_ids: produtoIds, motivo_id: motivoId, observacao }, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  garantirJanela(auditoria);

  const motivo = await parametrizacaoRepo.buscarMotivoPorId(motivoId);
  if (!motivo || !motivo.ativo) throw new NaoEncontradoError('Motivo de divergência ativo');

  const registradas = [];
  const falhas = [];

  for (const produtoId of [...new Set(produtoIds.map(String))]) {
    try {
      // eslint-disable-next-line no-await-in-loop -- um item por vez, cada um na sua transação.
      const item = await resultadoRepo.obterItem(auditoriaId, produtoId);
      if (!item) {
        falhas.push({ produto_id: produtoId, codigo: null, mensagem: 'Item não encontrado nesta auditoria.' });
        continue;
      }
      const recusa = recusaDoItemNoLote(item, motivo);
      if (recusa) {
        falhas.push({ produto_id: produtoId, codigo: item.codigo_produto ?? null, mensagem: recusa });
        continue;
      }
      // eslint-disable-next-line no-await-in-loop
      await registrar(
        auditoriaId, produtoId, { motivo_id: motivoId, observacao }, autor, principal, { emitirAviso: false },
      );
      registradas.push(produtoId);
    } catch (erro) {
      falhas.push({ produto_id: produtoId, codigo: null, mensagem: erro.message });
    }
  }

  if (registradas.length) {
    await withTransaction(async (client) => {
      const contexto = await contextoDaAuditoria(
        auditoria,
        {
          autor: { id: autor.id, nome: autor.nome },
          item: { produto: `${registradas.length} itens justificados em lote`, codigo: '—' },
          justificativa: { motivo: motivo.nome },
        },
        { client },
      );
      await eventoService.emitir(client, {
        tipoCodigo: 'AUDITORIA_JUSTIFICATIVA_REGISTRADA',
        contexto,
        ocorrencia: `justificativas-lote:${auditoriaId}:${registradas[0]}:${registradas.length}`,
      });
    }).catch(() => {
      // O aviso é secundário: as justificativas já estão gravadas e não se desfazem por isso.
    });
  }

  return { registradas, falhas };
}

export default { listarPorItem, registrar, registrarEmLote, editar, avaliar, listarPendentes, avaliarEmLote };
