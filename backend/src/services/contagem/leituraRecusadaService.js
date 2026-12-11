import { ACAO_LOG } from '../../config/constants.js';
import { withTransaction } from '../../config/database.js';
import { ConflitoError, NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import contagemRepo from '../../repositories/contagem.repository.js';
import leituraRecusadaRepo from '../../repositories/leituraRecusada.repository.js';
import scanRepo from '../../repositories/scan.repository.js';
import setoresService from '../auditoria/setoresService.js';
import { STATUS } from '../auditoria/statusMachine.js';
import contagemService from './contagemService.js';
import scanService from './scanService.js';

/**
 * Leituras que o aparelho teve recusadas em definitivo (RN-70).
 *
 * O aparelho NUNCA descarta sozinho uma leitura que o servidor recusou (setor apagado enquanto
 * estava sem rede, contagem fechada, setor concluído): ele a sobe aqui, e o gestor da auditoria
 * decide — vincular a um setor existente (vira leitura normal, com a autoria de quem bipou) ou
 * descartar com motivo. Enquanto houver uma ABERTA a auditoria não finaliza (`LEITURAS_RECUSADAS`).
 *
 * Nada aqui altera `auditoria_scans`: vincular insere uma leitura nova pelo mesmo caminho do lote.
 * Cegueira (RN-07): as respostas só trazem o que o aparelho leu; nenhum saldo ou divergência.
 */

const STATUS_ENCERRADOS = [STATUS.FINALIZADA, STATUS.CANCELADA];

function garantirNaoEncerrada(auditoria) {
  if (STATUS_ENCERRADOS.includes(auditoria.status)) {
    throw new ConflitoError(
      'AUDITORIA_ENCERRADA',
      `A auditoria ${auditoria.numero} está ${auditoria.status === STATUS.FINALIZADA ? 'finalizada' : 'cancelada'} e não recebe mais leituras. O aparelho pode descartar a fila.`,
      { status: auditoria.status },
    );
  }
}

/** POST — o aparelho sobe o lote de recusadas. Idempotente por `client_uuid`. */
export async function enviar({ auditoriaId, corpo, autor, principal }) {
  const { auditoria } = await contagemService.contexto(auditoriaId, principal, { exigirAtiva: false });
  garantirNaoEncerrada(auditoria);

  // Último vence dentro do mesmo lote; o reenvio entre lotes cai no ON CONFLICT.
  const porUuid = new Map(corpo.leituras.map((l) => [l.client_uuid, l]));
  const areas = await auditoriaRepo.listarAreas(auditoria.id);
  // O `area_id` vem do aparelho: só vale se for setor DESTA auditoria (o setor apagado vira null).
  const itens = [...porUuid.values()].map((l) => {
    const area = areas.find((a) => String(a.id) === String(l.area_id));
    return { ...l, area_id: area?.id ?? null, area_nome: l.area_nome ?? area?.nome ?? null };
  });

  return withTransaction(async (client) => {
    // Uma leitura que já virou scan nesta auditoria (a recusa foi contornada ou o lote subiu
    // depois) não precisa de decisão: é duplicada, e o aparelho a tira da fila.
    const { rows: jaLeituras } = await client.query(
      `SELECT client_uuid FROM auditoria_scans
        WHERE auditoria_id = $1 AND client_uuid = ANY($2::uuid[])`,
      [auditoria.id, itens.map((i) => i.client_uuid)],
    );
    const jaSao = new Set(jaLeituras.map((r) => r.client_uuid));

    const gravadas = await leituraRecusadaRepo.registrarLote(
      { auditoriaId: auditoria.id, usuarioId: autor.id, dispositivoId: corpo.dispositivo_id },
      itens.filter((i) => !jaSao.has(i.client_uuid)),
      { client },
    );
    const aceitos = new Set(gravadas);
    const duplicados = itens.map((i) => i.client_uuid).filter((u) => !aceitos.has(u));

    if (aceitos.size) {
      await auditLogRepo.registrar({
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.CRIAR,
        entidade: 'auditoria_leituras_recusadas',
        entidadeId: auditoria.id,
        auditoriaId: auditoria.id,
        valoresNovos: {
          total: aceitos.size,
          motivos: [...new Set(itens.filter((i) => aceitos.has(i.client_uuid)).map((i) => i.motivo_recusa))],
        },
        ip: autor.ip,
        userAgent: autor.userAgent,
      }, { client });
    }

    return { aceitos: [...aceitos], duplicados: [...new Set(duplicados)] };
  });
}

function serializar(l) {
  return {
    id: String(l.id),
    client_uuid: l.client_uuid,
    estado: l.estado,
    codigo_lido: l.codigo_lido,
    quantidade: Number(l.quantidade),
    tipo_entrada: l.tipo_entrada,
    lido_em: l.lido_em,
    recebida_em: l.created_at,
    usuario: { id: String(l.usuario_id), nome: l.usuario_nome },
    dispositivo_id: l.dispositivo_id,
    // O setor pode ter sido apagado: o nome que o aparelho sabia fica; `id` null diz que não existe mais.
    setor: {
      id: l.area_id ? String(l.area_id) : null,
      nome: l.area_atual_nome ?? l.area_nome ?? null,
      existe: Boolean(l.area_id),
    },
    motivo_recusa: l.motivo_recusa,
    mensagem_recusa: l.mensagem_recusa,
    resolvida_em: l.resolvido_em,
    resolvida_por: l.resolvido_por ? String(l.resolvido_por) : null,
    resolucao_setor_id: l.resolucao_area_id ? String(l.resolucao_area_id) : null,
    scan_id: l.scan_id ? String(l.scan_id) : null,
    resolucao_motivo: l.resolucao_motivo,
  };
}

/** GET — as recusadas da auditoria (escopo pelo acesso à auditoria; sem saldo nem divergência). */
export async function listar({ auditoriaId, estado, principal }) {
  const { auditoria } = await contagemService.contexto(auditoriaId, principal, { exigirAtiva: false });
  const linhas = await leituraRecusadaRepo.listar(auditoria.id, { estado });
  return {
    auditoria_id: String(auditoria.id),
    abertas: linhas.filter((l) => l.estado === 'ABERTA').length,
    data: linhas.map(serializar),
  };
}

/**
 * POST vincular — o gestor escolhe um setor existente e a leitura entra como leitura normal, pelo
 * mesmo caminho do lote, em nome de quem bipou (a autoria original é preservada; quem decidiu
 * fica na trilha). Exige contagem ABERTA: o banco recusa leitura em contagem fechada.
 */
export async function vincular({ auditoriaId, id, areaId, autor, principal }) {
  const { auditoria, contagem } = await contagemService.contexto(auditoriaId, principal, { exigirAtiva: false });
  garantirNaoEncerrada(auditoria);

  if (!contagem || contagem.status !== 'ABERTA' || !contagemService.STATUS_CONTAVEIS.includes(auditoria.status)) {
    throw new ConflitoError(
      'CONTAGEM_NAO_ABERTA',
      'Só dá para vincular a leitura enquanto a contagem está aberta. Retome a contagem ou descarte a leitura com um motivo.',
      { status: auditoria.status },
    );
  }

  const areas = await auditoriaRepo.listarAreas(auditoria.id);
  const area = areas.find((a) => String(a.id) === String(areaId));
  if (!area) throw new NaoEncontradoError('Setor');
  if (setoresService.ehSetorAtribuido(auditoria) && area.padrao) {
    throw new RegraNegocioError('SETOR_OBRIGATORIO', 'Escolha um setor da auditoria, não a área padrão.');
  }
  if (area.status === 'CONCLUIDA') {
    throw new RegraNegocioError('SETOR_CONCLUIDO', 'Este setor já foi terminado e não aceita mais leituras.');
  }

  return withTransaction(async (client) => {
    const travada = await contagemRepo.travarParaLeitura(contagem.id, client);
    if (travada?.status !== 'ABERTA') {
      throw new ConflitoError('CONTAGEM_NAO_ABERTA', 'A contagem deixou de estar aberta. Descarte a leitura com um motivo.');
    }

    const recusada = await leituraRecusadaRepo.buscarParaResolver(auditoria.id, id, { client });
    if (!recusada) throw new NaoEncontradoError('Leitura recusada');
    if (recusada.estado !== 'ABERTA') {
      throw new ConflitoError('LEITURA_JA_RESOLVIDA', `Esta leitura já foi ${recusada.estado === 'RESOLVIDA' ? 'vinculada' : 'descartada'}.`, { estado: recusada.estado });
    }

    const inseridos = await scanService.gravarLeituras(client, {
      auditoria,
      contagem,
      area,
      usuarioId: recusada.usuario_id,
      dispositivoId: recusada.dispositivo_id,
      dispositivoInfo: { plataforma: 'LEITURA_RECUSADA' },
      ip: autor.ip,
      leituras: [{
        client_uuid: recusada.client_uuid,
        codigo_lido: recusada.codigo_lido,
        quantidade: Number(recusada.quantidade),
        tipo_entrada: recusada.tipo_entrada,
        lido_em: recusada.lido_em,
      }],
    });
    // Se o mesmo `client_uuid` já era um scan desta contagem, a leitura já existe: só amarra.
    const scan = inseridos[0]
      ?? await scanRepo.buscarPorClientUuidNaAuditoria(auditoria.id, recusada.client_uuid, { client });

    await client.query(
      `UPDATE auditoria_areas SET status = 'EM_CONTAGEM', iniciada_em = COALESCE(iniciada_em, now())
        WHERE id = $1 AND status = 'PENDENTE'`,
      [area.id],
    );

    await leituraRecusadaRepo.marcarResolvida(
      recusada.id,
      { estado: 'RESOLVIDA', autorId: autor.id, areaId: area.id, scanId: scan?.id ?? null },
      { client },
    );

    await auditLogRepo.registrar({
      usuarioId: autor.id,
      usuarioNome: autor.nome,
      acao: ACAO_LOG.ATUALIZAR,
      entidade: 'auditoria_leituras_recusadas',
      entidadeId: recusada.id,
      auditoriaId: auditoria.id,
      valoresAnteriores: { estado: 'ABERTA', setor_original: recusada.area_nome, motivo_recusa: recusada.motivo_recusa },
      valoresNovos: {
        estado: 'RESOLVIDA',
        setor_id: String(area.id),
        setor_nome: area.nome,
        scan_id: scan?.id ? String(scan.id) : null,
        codigo_lido: recusada.codigo_lido,
        quantidade: Number(recusada.quantidade),
        autor_da_leitura_id: String(recusada.usuario_id),
      },
      ip: autor.ip,
      userAgent: autor.userAgent,
    }, { client });

    return { id: String(recusada.id), estado: 'RESOLVIDA', scan_id: scan?.id ? String(scan.id) : null };
  });
}

/** POST descartar — o gestor encerra a pendência sem contar a leitura; o motivo é obrigatório. */
export async function descartar({ auditoriaId, id, motivo, autor, principal }) {
  const { auditoria } = await contagemService.contexto(auditoriaId, principal, { exigirAtiva: false });
  garantirNaoEncerrada(auditoria);

  const texto = String(motivo ?? '').trim();
  if (texto.length < 10) {
    throw new RegraNegocioError('MOTIVO_OBRIGATORIO', 'Informe o motivo do descarte (mínimo de 10 caracteres).');
  }

  return withTransaction(async (client) => {
    const recusada = await leituraRecusadaRepo.buscarParaResolver(auditoria.id, id, { client });
    if (!recusada) throw new NaoEncontradoError('Leitura recusada');
    if (recusada.estado !== 'ABERTA') {
      throw new ConflitoError('LEITURA_JA_RESOLVIDA', `Esta leitura já foi ${recusada.estado === 'RESOLVIDA' ? 'vinculada' : 'descartada'}.`, { estado: recusada.estado });
    }

    await leituraRecusadaRepo.marcarResolvida(
      recusada.id, { estado: 'DESCARTADA', autorId: autor.id, motivo: texto }, { client },
    );

    await auditLogRepo.registrar({
      usuarioId: autor.id,
      usuarioNome: autor.nome,
      acao: ACAO_LOG.ATUALIZAR,
      entidade: 'auditoria_leituras_recusadas',
      entidadeId: recusada.id,
      auditoriaId: auditoria.id,
      valoresAnteriores: { estado: 'ABERTA', motivo_recusa: recusada.motivo_recusa },
      valoresNovos: {
        estado: 'DESCARTADA',
        motivo: texto,
        codigo_lido: recusada.codigo_lido,
        quantidade: Number(recusada.quantidade),
        autor_da_leitura_id: String(recusada.usuario_id),
      },
      ip: autor.ip,
      userAgent: autor.userAgent,
    }, { client });

    return { id: String(recusada.id), estado: 'DESCARTADA' };
  });
}

export default { enviar, listar, vincular, descartar };
