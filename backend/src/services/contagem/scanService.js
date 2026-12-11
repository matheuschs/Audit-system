import { randomUUID } from 'node:crypto';

import { ACAO_LOG, PERM } from '../../config/constants.js';
import { withTransaction } from '../../config/database.js';
import { getLogger } from '../../config/logger.js';
import {
  ConflitoError,
  NaoAutorizadoError,
  NaoEncontradoError,
  RegraNegocioError,
} from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import evidenciaRepo from '../../repositories/evidencia.repository.js';
import storage from '../../config/storage.js';
import eventoService from '../notificacao/eventoService.js';
import { contextoDaAuditoria } from '../notificacao/contextoAuditoria.js';
import catalogoRepo from '../../repositories/catalogo.repository.js';
import contagemRepo from '../../repositories/contagem.repository.js';
import produtoRepo from '../../repositories/produto.repository.js';
import lojaRepo from '../../repositories/loja.repository.js';
import scanRepo from '../../repositories/scan.repository.js';
import permissaoService from '../auth/permissaoService.js';
import contagemService from './contagemService.js';
import setoresService from '../auditoria/setoresService.js';
import {
  codigosParaConsulta,
  deduplicarLote,
  ehCodigoDeBarras,
  resolverLeituras,
} from './resolvedorCodigo.js';

/**
 * Registro de leituras — o endpoint de maior volume do sistema.
 *
 * Três garantias que este módulo precisa entregar, nesta ordem de importância:
 *
 *   1. Nenhuma leitura se perde. Código desconhecido vira pendência, não erro.
 *   2. Nenhuma leitura conta duas vezes. O `client_uuid` nasce no dispositivo
 *      e o banco recusa o segundo (RN-09).
 *   3. Correção nunca apaga: estorno é leitura nova, negativa (RN-13).
 *
 * A resposta é sempre 207: aceitar parte do lote é a norma numa contagem com
 * três aparelhos e rede intermitente, não a exceção.
 */

export const LIMITE_LOTE = 500;

/** Códigos de rejeição que o cliente precisa distinguir para decidir o que fazer. */
const REJEICAO = {
  CONTAGEM_FECHADA: 'CONTAGEM_FECHADA',
  CONTAGEM_PAUSADA: 'CONTAGEM_PAUSADA',
  CONTAGEM_DIVERGENTE: 'CONTAGEM_DIVERGENTE',
};

export async function registrarLote({ auditoriaId, corpo, autor, principal }) {
  if (corpo.scans.length > LIMITE_LOTE) {
    throw new RegraNegocioError(
      'LOTE_GRANDE_DEMAIS',
      `O lote tem ${corpo.scans.length} leituras; o máximo é ${LIMITE_LOTE}.`,
      { limite: LIMITE_LOTE },
    );
  }

  const { auditoria, contagem } = await contagemService.contextoContavel(auditoriaId, principal);

  // O dispositivo pode ter ficado offline até depois do encerramento da
  // contagem. Devolver "rejeitado" com um código claro é melhor que gravar
  // numa contagem que já virou prova — e melhor que um 409 opaco, que faria
  // o cliente reenviar para sempre.
  if (corpo.contagem_id && String(corpo.contagem_id) !== String(contagem.id)) {
    return rejeitarLoteInteiro(
      corpo.scans,
      REJEICAO.CONTAGEM_DIVERGENTE,
      contagem,
      'Este lote pertence a outra contagem, já encerrada.',
    );
  }

  const { unicas: lidas, repetidas } = deduplicarLote(corpo.scans);
  // QR code é ignorado em silêncio (03/11/2026): não grava, não vira
  // pendência, e o aparelho tira da fila (`ignorados`). O aparelho já filtra;
  // isto cobre o cliente antigo ou o que escapar do filtro de lá.
  const unicas = lidas.filter((l) => ehCodigoDeBarras(l.codigo_lido));
  const ignorados = lidas.filter((l) => !ehCodigoDeBarras(l.codigo_lido)).map((l) => l.client_uuid);
  if (!unicas.length) {
    return {
      contagem_id: String(contagem.id),
      aceitos: [],
      duplicados: repetidas,
      ignorados,
      nao_encontrados: [],
      rejeitados: [],
      progresso: null,
    };
  }
  const validos = new Set(unicas.map((l) => l.client_uuid));
  const scansValidos = corpo.scans.filter((s) => validos.has(s.client_uuid));
  const areas = await auditoriaRepo.listarAreas(auditoriaId);
  const area = contagemService.resolverArea(areas, corpo.area_id);

  const resultado = await comRetentativa(() =>
    withTransaction(async (client) => {
      const travada = await contagemRepo.travarParaLeitura(contagem.id, client);
      if (!travada) throw new NaoEncontradoError('Contagem');

      if (travada.status === 'PAUSADA') {
        return {
          pausada: true,
          aceitos: [],
          naoEncontrados: [],
          jaExistentes: [],
        };
      }
      if (travada.status !== 'ABERTA') {
        return { fechada: true, aceitos: [], naoEncontrados: [], jaExistentes: [] };
      }

      // Setores atribuídos: só quem tem parte ativa no setor bipa nele, e
      // setor (ou parte) terminado não aceita leitura — nunca reabre.
      let parte = null;
      if (setoresService.ehSetorAtribuido(auditoria)) {
        const v = await setoresService.validarSetorParaLeitura(client, { auditoria, area, usuarioId: autor.id, principal });
        if (v.recusa) return { recusa: v.recusa, mensagem: v.mensagem, aceitos: [], naoEncontrados: [], jaExistentes: [] };
        parte = v.parte;
      }

      const inseridos = await gravarLeituras(client, {
        auditoria,
        contagem,
        area,
        usuarioId: autor.id,
        dispositivoId: corpo.dispositivo_id,
        dispositivoInfo: corpo.dispositivo_info,
        ip: autor.ip,
        leituras: unicas,
      });

      const jaExistentes = await scanRepo.existentesNoLote(
        contagem.id, unicas.map((l) => l.client_uuid), { client },
      );

      // A área passa a "em contagem" na primeira leitura que recebe. Marcar
      // no momento do bip evita depender de o auditor lembrar de abrir a área.
      await client.query(
        `UPDATE auditoria_areas SET status = 'EM_CONTAGEM', iniciada_em = COALESCE(iniciada_em, now())
          WHERE id = $1 AND status = 'PENDENTE'`,
        [area.id],
      );
      if (parte) await auditoriaRepo.iniciarParte(parte.id, { client });

      const bruto = await contagemRepo.progresso(contagem.id, { client });

      return {
        aceitos: inseridos,
        jaExistentes,
        progresso: contagemService.montarProgresso(travada, bruto),
      };
    }),
  );

  if (resultado.pausada) {
    return comIgnorados(rejeitarLoteInteiro(
      scansValidos, REJEICAO.CONTAGEM_PAUSADA, contagem,
      'A contagem está pausada. Retome para continuar bipando.',
    ), ignorados);
  }
  if (resultado.fechada) {
    return comIgnorados(rejeitarLoteInteiro(
      scansValidos, REJEICAO.CONTAGEM_FECHADA, contagem,
      'A contagem já foi encerrada.',
    ), ignorados);
  }
  if (resultado.recusa) {
    return comIgnorados(
      rejeitarLoteInteiro(scansValidos, resultado.recusa, contagem, resultado.mensagem), ignorados,
    );
  }

  return comIgnorados(montarResposta({ resultado, unicas, repetidas, contagem, area }), ignorados);
}

/**
 * O miolo canônico de gravar leituras num setor: resolve o código (SKU, EAN, prefixo da loja),
 * marca o que está ou não no saldo (RN-11) e grava com o agregado, idempotente por `client_uuid`
 * (RN-09). Quem chama já travou a contagem e validou o setor. É usado pelo lote do aparelho e
 * pela resolução de uma leitura recusada (RN-70), para as duas gravarem exatamente igual.
 */
export async function gravarLeituras(client, {
  auditoria, contagem, area, usuarioId, dispositivoId, dispositivoInfo, ip, leituras,
}) {
  // Prefixos de EAN da loja: o bip de um EAN com a SKU embutida resolve pela SKU.
  const prefixosEan = await lojaRepo.prefixosEan(auditoria.loja_id, { client });
  const mapa = await produtoRepo.resolverCodigosEmLote(
    codigosParaConsulta(leituras, prefixosEan), { client },
  );
  const resolvidas = resolverLeituras(leituras, mapa, prefixosEan);

  const produtoIds = [
    ...new Set(resolvidas.filter((l) => l.produto_id).map((l) => String(l.produto_id))),
  ];
  const esperados = await catalogoRepo.esperadosNoSnapshot(
    auditoria.snapshot_id, produtoIds, { client },
  );

  const paraGravar = resolvidas.map((l) => ({
    ...l,
    // Produto fora do snapshot é contado normalmente e marcado como
    // inesperado (RN-11). Não é erro: é achado de auditoria.
    // Sem saldo ainda (contagem às cegas), nada é "inesperado": isso é decidido
    // quando o saldo entra.
    esperado: l.produto_id && auditoria.snapshot_id ? esperados.has(String(l.produto_id)) : true,
  }));

  return scanRepo.registrarLote(
    {
      auditoriaId: auditoria.id,
      contagemId: contagem.id,
      areaId: area.id,
      usuarioId,
      dispositivoId,
      dispositivoInfo,
      ip,
    },
    paraGravar,
    { client },
  );
}

/** Leituras de QR code descartadas: o aparelho as tira da fila sem aviso. */
function comIgnorados(resposta, ignorados) {
  return { ...resposta, ignorados };
}

/**
 * Monta a resposta 207.
 *
 * Detalhe que parece pequeno e não é: leituras de código desconhecido entram
 * em `aceitos` E em `nao_encontrados`. O cliente limpa a fila pelo primeiro
 * campo — se a pendência aparecesse só no segundo, o dispositivo reenviaria
 * o mesmo código para sempre. `nao_encontrados` é o aviso na tela, não a
 * instrução de retentativa.
 */
function montarResposta({ resultado, unicas, repetidas, contagem, area }) {
  const aceitos = resultado.aceitos.map((l) => l.client_uuid);
  const inseridosSet = new Set(aceitos);

  const naoEncontrados = resultado.aceitos
    .filter((l) => l.status === 'PRODUTO_NAO_ENCONTRADO')
    .map((l) => ({
      client_uuid: l.client_uuid,
      codigo_lido: unicas.find((u) => u.client_uuid === l.client_uuid)?.codigo_lido ?? null,
    }));

  // Já estava gravado e não foi inserido agora: reenvio. O cliente pode
  // limpar a fila com a mesma tranquilidade de um aceite.
  const duplicados = resultado.jaExistentes
    .map((l) => l.client_uuid)
    .filter((uuid) => !inseridosSet.has(uuid));

  return {
    contagem_id: String(contagem.id),
    area: { id: String(area.id), codigo: area.codigo, nome: area.nome },
    aceitos,
    duplicados: [...new Set([...duplicados, ...repetidas])],
    nao_encontrados: naoEncontrados,
    rejeitados: [],
    progresso: resultado.progresso,
  };
}

function rejeitarLoteInteiro(scans, codigo, contagem, mensagem) {
  return {
    contagem_id: String(contagem.id),
    aceitos: [],
    duplicados: [],
    nao_encontrados: [],
    rejeitados: scans.map((s) => ({ client_uuid: s.client_uuid, codigo, mensagem })),
    progresso: null,
  };
}

// --- estorno (RN-13) -------------------------------------------------------

export async function estornar({ auditoriaId, scanId, motivo, dispositivoId, autor, principal }) {
  const { contagem } = await contagemService.contextoContavel(auditoriaId, principal);

  return withTransaction(async (client) => {
    const travada = await contagemRepo.travarParaLeitura(contagem.id, client);
    if (travada?.status !== 'ABERTA') {
      throw new ConflitoError(
        'CONTAGEM_NAO_ABERTA',
        'O estorno registra uma nova leitura, e por isso exige a contagem em curso. Retome a contagem.',
      );
    }

    const original = await scanRepo.buscarParaEstorno(scanId, contagem.id, { client });
    if (!original) throw new NaoEncontradoError('Leitura');

    // O auditor corrige o próprio erro; estornar a leitura de outra pessoa é
    // decisão de gestão, e fica com quem responde pela contagem. Sem esta
    // separação, um auditor poderia zerar em silêncio o trabalho do colega.
    const ehGestorDaContagem = permissaoService.temAlgumaPermissao(principal, [
      PERM.AUDITORIA_FINALIZAR_CONTAGEM,
    ]);
    if (!ehGestorDaContagem && String(original.usuario_id) !== String(autor.id)) {
      throw new NaoAutorizadoError('Você só pode estornar as leituras que você mesmo registrou.');
    }

    if (original.status !== 'APLICADO') {
      throw new ConflitoError(
        'LEITURA_NAO_ESTORNAVEL',
        original.status === 'ESTORNADO'
          ? 'Esta leitura já foi estornada.'
          : `Leitura em ${original.status} não pode ser estornada.`,
        { status: original.status },
      );
    }

    let estorno;
    try {
      estorno = await scanRepo.registrarEstorno(
        {
          original,
          clientUuid: randomUUID(),
          usuarioId: autor.id,
          dispositivoId,
          motivo,
          ip: autor.ip,
        },
        { client },
      );
    } catch (erro) {
      // CHECK (quantidade >= 0) no agregado: alguém já estornou o suficiente,
      // ou o item foi contado em outra área. A mensagem precisa dizer isso —
      // "erro de restrição" não ajuda ninguém em pé no corredor da loja.
      //
      // A restrição é conferida pelo nome: outros triggers desta tabela também
      // usam 23514, e traduzir todos como "estorno além do contado" mandaria o
      // auditor procurar um problema que não existe.
      if (erro.code === '23514' && erro.constraint === 'contagem_item_qtd_valida') {
        throw new RegraNegocioError(
          'ESTORNO_ALEM_DO_CONTADO',
          'O estorno deixaria a quantidade contada negativa. Confira o que já foi estornado deste produto.',
        );
      }
      if (erro.code === '23505') {
        throw new ConflitoError('LEITURA_JA_ESTORNADA', 'Esta leitura já foi estornada.');
      }
      throw erro;
    }

    // Cinto de segurança: o agregado tem de ter sido ajustado. Se a linha não
    // existisse, o estorno ficaria gravado sem descontar nada — uma correção
    // que não corrige, e que ninguém perceberia até a conferência final.
    if (estorno.itens_ajustados === 0) {
      throw new ConflitoError(
        'AGREGADO_INCONSISTENTE',
        'A leitura não tem contagem acumulada correspondente. Nada foi alterado.',
      );
    }

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ESTORNAR,
        entidade: 'auditoria_scans',
        entidadeId: original.id,
        auditoriaId,
        valoresAnteriores: {
          codigo_lido: original.codigo_lido,
          quantidade: original.quantidade,
          status: 'APLICADO',
        },
        valoresNovos: { status: 'ESTORNADO', estorno_scan_id: String(estorno.id) },
        contexto: { motivo },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    const bruto = await contagemRepo.progresso(contagem.id, { client });

    return {
      estorno: { id: String(estorno.id), scan_estornado_id: String(original.id) },
      progresso: contagemService.montarProgresso(travada, bruto),
    };
  });
}

/**
 * "Apagar histórico" da tela de contagem (03/11/2026): estorna de uma vez as
 * leituras ainda valendo de um setor. Nada é apagado de verdade — cada leitura
 * ganha o seu lançamento negativo, como no estorno unitário (RN-13).
 *
 * O auditor apaga só o que ele bipou; apagar o de outra pessoa (ou o setor
 * inteiro, `todos`) é de quem responde pela contagem — a mesma separação de
 * `estornar`.
 */
export async function estornarLote({
  auditoriaId, areaId, usuarioId = null, todos = false, motivo, dispositivoId, autor, principal,
}) {
  const { auditoria, contagem } = await contagemService.contextoContavel(auditoriaId, principal);
  const areas = await auditoriaRepo.listarAreas(auditoriaId);
  const area = areas.find((a) => String(a.id) === String(areaId));
  if (!area || (setoresService.ehSetorAtribuido(auditoria) && area.padrao)) {
    throw new NaoEncontradoError('Setor');
  }

  const alvo = todos ? null : String(usuarioId ?? autor.id);
  const ehGestorDaContagem = permissaoService.temAlgumaPermissao(principal, [
    PERM.AUDITORIA_FINALIZAR_CONTAGEM,
  ]);
  if (!ehGestorDaContagem && alvo !== String(autor.id)) {
    throw new NaoAutorizadoError('Você só pode apagar as leituras que você mesmo registrou.');
  }

  return withTransaction(async (client) => {
    const travada = await contagemRepo.travarParaLeitura(contagem.id, client);
    if (travada?.status !== 'ABERTA') {
      throw new ConflitoError(
        'CONTAGEM_NAO_ABERTA',
        'Apagar o histórico registra estornos, e por isso exige a contagem em curso. Retome a contagem.',
      );
    }

    const leituras = await scanRepo.aplicadasParaEstornoEmLote(
      contagem.id, { areaId: area.id, usuarioId: alvo }, { client },
    );

    for (const original of leituras) {
      const estorno = await scanRepo.registrarEstorno(
        { original, clientUuid: randomUUID(), usuarioId: autor.id, dispositivoId, motivo, ip: autor.ip },
        { client },
      );
      if (estorno.itens_ajustados === 0) {
        throw new ConflitoError(
          'AGREGADO_INCONSISTENTE',
          'Uma das leituras não tem contagem acumulada correspondente. Nada foi alterado.',
        );
      }
    }

    if (leituras.length) {
      await auditLogRepo.registrar(
        {
          usuarioId: autor.id,
          usuarioNome: autor.nome,
          acao: ACAO_LOG.ESTORNAR,
          entidade: 'auditoria_scans',
          entidadeId: contagem.id,
          auditoriaId,
          valoresAnteriores: { leituras: leituras.length, status: 'APLICADO' },
          valoresNovos: { status: 'ESTORNADO' },
          contexto: {
            motivo,
            lote: true,
            setor: area.nome,
            de_usuario_id: alvo,
            scan_ids: leituras.slice(0, 200).map((l) => String(l.id)),
          },
          ip: autor.ip,
          userAgent: autor.userAgent,
        },
        { client },
      );
    }

    const bruto = await contagemRepo.progresso(contagem.id, { client });
    return {
      estornadas: leituras.length,
      progresso: contagemService.montarProgresso(travada, bruto),
    };
  });
}

// --- pendências (RN-10/RN-30) -----------------------------------------------
//
// Escopo por AUDITORIA, não por contagem ativa — de propósito (ver a mesma
// nota em scan.repository.js). Um código não reconhecido costuma ser
// resolvido depois que a contagem que o gerou já fechou, na fase de análise.

export async function listarPendencias(auditoriaId, principal) {
  const { auditoria } = await contagemService.contextoTratativa(auditoriaId, principal);
  const grupos = await scanRepo.pendenciasAgrupadas(auditoria.id);
  // `loja_id`: o gestor pode cadastrar o SKU desconhecido direto daqui, no
  // catálogo da loja desta auditoria.
  return { auditoria_id: String(auditoria.id), loja_id: String(auditoria.loja_id), data: grupos };
}

export async function vincularPendencia({
  auditoriaId, scanId, produtoId, todosDoCodigo, autor, principal,
}) {
  const { auditoria } = await contagemService.contextoTratativa(auditoriaId, principal);

  const produto = await produtoRepo.buscarPorId(produtoId);
  if (!produto || !produto.ativo) {
    throw new NaoEncontradoError('Produto ativo');
  }

  return withTransaction(async (client) => {
    const pendencia = await scanRepo.buscarPendencia(scanId, auditoria.id, { client });
    if (!pendencia) throw new NaoEncontradoError('Leitura pendente');

    const esperados = await catalogoRepo.esperadosNoSnapshot(
      auditoria.snapshot_id, [String(produtoId)], { client },
    );

    const escopo = todosDoCodigo
      ? { codigo: pendencia.codigo_lido }
      : { scanId: pendencia.id };

    const resolvidas = await scanRepo.vincularPendencias(
      auditoria.id,
      escopo,
      { produtoId, autorId: autor.id, esperado: !auditoria.snapshot_id || esperados.has(String(produtoId)) },
      { client },
    );

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_scans',
        entidadeId: pendencia.id,
        auditoriaId,
        valoresAnteriores: { status: 'PRODUTO_NAO_ENCONTRADO', codigo_lido: pendencia.codigo_lido },
        valoresNovos: {
          status: 'APLICADO',
          produto: produto.codigo_produto,
          leituras_afetadas: resolvidas.length,
        },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return {
      leituras_resolvidas: resolvidas.length,
      codigo_lido: pendencia.codigo_lido,
      produto: {
        id: String(produto.id),
        codigo_produto: produto.codigo_produto,
        descricao: produto.descricao,
      },
      progresso: await progressoAtualOuNulo(auditoria.id, { client }),
    };
  });
}

export async function descartarPendencia({
  auditoriaId, scanId, motivo, todosDoCodigo, autor, principal,
}) {
  const { auditoria } = await contagemService.contextoTratativa(auditoriaId, principal);

  return withTransaction(async (client) => {
    const pendencia = await scanRepo.buscarPendencia(scanId, auditoria.id, { client });
    if (!pendencia) throw new NaoEncontradoError('Leitura pendente');

    const escopo = todosDoCodigo ? { codigo: pendencia.codigo_lido } : { scanId: pendencia.id };
    const descartadas = await scanRepo.descartarPendencias(
      auditoria.id, escopo, { motivo, autorId: autor.id }, { client },
    );

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_scans',
        entidadeId: pendencia.id,
        auditoriaId,
        valoresAnteriores: { status: 'PRODUTO_NAO_ENCONTRADO' },
        valoresNovos: {
          status: 'DESCARTADO',
          motivo,
          leituras_afetadas: descartadas.length,
        },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return {
      leituras_descartadas: descartadas.length,
      codigo_lido: pendencia.codigo_lido,
      progresso: await progressoAtualOuNulo(auditoria.id, { client }),
    };
  });
}

/**
 * Foto do produto bipado com código desconhecido.
 *
 * Quando o auditor bipa um código que não está no cadastro da loja, a tela
 * exige uma foto do produto antes de seguir. A foto vira evidência de escopo
 * SCAN da própria leitura — o gestor da auditoria a vê na tela de pendências e
 * decide: vincular a um produto, cadastrar o SKU na loja ou descartar.
 *
 * · Idempotente por leitura: o aparelho reenvia a foto se a rede cair no meio,
 *   e a segunda chegada devolve a mesma evidência em vez de duplicar.
 * · Só o auditor que bipou anexa a foto da leitura dele.
 * · Leitura já resolvida (o gestor vinculou antes de a foto subir) não recebe
 *   foto: a resposta diz `ignorada` e o aparelho apaga a foto local.
 * · O gestor é avisado UMA vez por código na auditoria (`ocorrencia` por
 *   código), não a cada foto — 30 bipes do mesmo produto são 1 aviso.
 */
export async function anexarFotoPendencia({
  auditoriaId, clientUuid, arquivo, observacao, autor, principal,
}) {
  const { auditoria } = await contagemService.contextoTratativa(auditoriaId, principal);

  const scan = await scanRepo.buscarPorClientUuidNaAuditoria(auditoria.id, clientUuid);
  if (!scan) throw new NaoEncontradoError('Leitura');
  if (String(scan.usuario_id) !== String(autor.id)) {
    throw new NaoAutorizadoError('Só quem bipou a leitura pode enviar a foto dela.');
  }
  if (scan.status !== 'PRODUTO_NAO_ENCONTRADO') {
    return { ignorada: true, motivo: 'LEITURA_JA_RESOLVIDA', scan_status: scan.status };
  }

  const existente = await evidenciaRepo.fotoDoScan(scan.id);
  if (existente) return { ignorada: false, evidencia_id: String(existente.id), duplicada: true };

  const salvo = await storage.salvar(arquivo.buffer, {
    pasta: `evidencias/auditoria-${auditoria.id}/codigos-desconhecidos`,
    nomeOriginal: arquivo.originalname || `codigo-${scan.codigo_lido}.jpg`,
  });

  try {
    return await withTransaction(async (client) => {
      const evidencia = await evidenciaRepo.criar(
        {
          auditoria_id: auditoria.id,
          escopo: 'SCAN',
          scan_id: scan.id,
          arquivo_nome: arquivo.originalname || `codigo-${scan.codigo_lido}.jpg`,
          arquivo_path: salvo.caminho,
          mime_type: arquivo.mimetype,
          tamanho_bytes: salvo.bytes,
          hash_sha256: salvo.hash,
          descricao: observacao?.trim() || null,
          autor_id: autor.id,
        },
        { client },
      );

      await auditLogRepo.registrar(
        {
          usuarioId: autor.id,
          usuarioNome: autor.nome,
          acao: ACAO_LOG.CRIAR,
          entidade: 'auditoria_evidencias',
          entidadeId: evidencia.id,
          auditoriaId: auditoria.id,
          valoresNovos: {
            escopo: 'SCAN', codigo_lido: scan.codigo_lido, hash: salvo.hash, observacao: observacao ?? null,
          },
          ip: autor.ip,
          userAgent: autor.userAgent,
        },
        { client },
      );

      const contexto = await contextoDaAuditoria(
        auditoria,
        {
          autor: { id: autor.id, nome: autor.nome },
          leitura: { codigo: scan.codigo_lido, observacao: observacao?.trim() || null },
        },
        { client },
      );
      await eventoService.emitir(client, {
        tipoCodigo: 'AUDITORIA_CODIGO_NAO_IDENTIFICADO',
        contexto,
        // Um aviso por código na auditoria — ver o cabeçalho desta função.
        ocorrencia: `codigo-desconhecido:${auditoria.id}:${scan.codigo_lido}`,
      });

      return { ignorada: false, evidencia_id: String(evidencia.id), duplicada: false };
    });
  } catch (erro) {
    await storage.remover(salvo.caminho).catch(() => {});
    throw erro;
  }
}

/**
 * Observação e sugestão de produto do auditor sobre uma leitura sem cadastro,
 * com ou sem foto. Sugerir não vincula: a leitura continua pendente até o gestor
 * confirmar na fila, porque um vínculo errado somaria estoque no produto errado.
 * O aviso ao gestor é o mesmo da foto, um por código na auditoria.
 */
export async function registrarNotaPendencia({
  auditoriaId, clientUuid, observacao, produtoSugeridoId, autor, principal,
}) {
  const { auditoria } = await contagemService.contextoTratativa(auditoriaId, principal);

  const scan = await scanRepo.buscarPorClientUuidNaAuditoria(auditoria.id, clientUuid);
  if (!scan) throw new NaoEncontradoError('Leitura');
  if (String(scan.usuario_id) !== String(autor.id)) {
    throw new NaoAutorizadoError('Só quem bipou a leitura pode comentar sobre ela.');
  }
  if (scan.status !== 'PRODUTO_NAO_ENCONTRADO') {
    return { ignorada: true, motivo: 'LEITURA_JA_RESOLVIDA', scan_status: scan.status };
  }

  if (produtoSugeridoId) {
    const produto = await produtoRepo.buscarPorId(produtoSugeridoId);
    if (!produto || !produto.ativo) {
      throw new NaoEncontradoError('Produto ativo');
    }
  }

  return withTransaction(async (client) => {
    const nota = await scanRepo.gravarNotaLeitura({
      auditoriaId: auditoria.id,
      scanId: scan.id,
      observacao: observacao?.trim() || null,
      produtoSugeridoId,
      usuarioId: autor.id,
    }, { client });

    await auditLogRepo.registrar({
      usuarioId: autor.id,
      usuarioNome: autor.nome,
      acao: ACAO_LOG.CRIAR,
      entidade: 'auditoria_leitura_notas',
      entidadeId: nota.id,
      auditoriaId: auditoria.id,
      valoresNovos: {
        codigo_lido: scan.codigo_lido,
        observacao: observacao?.trim() || null,
        produto_sugerido_id: produtoSugeridoId ?? null,
      },
      ip: autor.ip,
      userAgent: autor.userAgent,
    }, { client });

    const contexto = await contextoDaAuditoria(
      auditoria,
      {
        autor: { id: autor.id, nome: autor.nome },
        leitura: { codigo: scan.codigo_lido, observacao: observacao?.trim() || null },
      },
      { client },
    );
    await eventoService.emitir(client, {
      tipoCodigo: 'AUDITORIA_CODIGO_NAO_IDENTIFICADO',
      contexto,
      ocorrencia: `codigo-desconhecido:${auditoria.id}:${scan.codigo_lido}`,
    });

    return { ignorada: false, nota_id: String(nota.id) };
  });
}

/**
 * Progresso da contagem ativa, se existir uma.
 *
 * Depois que a contagem fecha, resolver uma pendência não tem mais um
 * "progresso" ao vivo para mostrar — a auditoria já está na fase de análise.
 * Devolver `null` é a resposta honesta; inventar um número de uma contagem
 * que não existe mais seria pior que não mostrar nada.
 */
async function progressoAtualOuNulo(auditoriaId, { client }) {
  // Leitura simples, sem FOR UPDATE: não há escrita no agregado da contagem
  // ativa aqui, então travar a linha só disputaria lock com um lote de scans
  // em voo à toa.
  const ativa = await contagemRepo.ativaDaAuditoria(auditoriaId, { client });
  if (!ativa) return null;
  const bruto = await contagemRepo.progresso(ativa.id, { client });
  return contagemService.montarProgresso(ativa, bruto);
}

// ---------------------------------------------------------------------------

/**
 * Repete uma vez em caso de deadlock ou falha de serialização.
 *
 * Três aparelhos bipando os mesmos produtos em ordens diferentes travam um ao
 * outro de vez em quando — é comportamento normal do PostgreSQL, não defeito.
 * O SQL já ordena por produto para tornar o caso raro; esta retentativa cobre
 * o resto. Sem ela, o auditor veria "erro ao sincronizar" sem motivo aparente.
 */
async function comRetentativa(fn, tentativas = 2) {
  for (let tentativa = 1; ; tentativa += 1) {
    try {
      return await fn();
    } catch (erro) {
      const recuperavel = erro.code === '40P01' || erro.code === '40001';
      if (!recuperavel || tentativa >= tentativas) throw erro;
      getLogger().warn({ code: erro.code, tentativa }, 'conflito ao gravar lote; repetindo');
    }
  }
}

export default {
  LIMITE_LOTE,
  gravarLeituras,
  registrarLote,
  estornar,
  estornarLote,
  listarPendencias,
  vincularPendencia,
  descartarPendencia,
  anexarFotoPendencia,
  registrarNotaPendencia,
};
