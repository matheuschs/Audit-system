import cicloVidaService from '../services/auditoria/cicloVidaService.js';
import contagemService from '../services/contagem/contagemService.js';
import pausaPessoalService from '../services/contagem/pausaPessoalService.js';
import recontagemListaService from '../services/contagem/recontagemListaService.js';
import scanService from '../services/contagem/scanService.js';
import leituraRecusadaService from '../services/contagem/leituraRecusadaService.js';
import catalogoService from '../services/contagem/catalogoService.js';
import contagemRepo from '../repositories/contagem.repository.js';
import { dadosValidados } from '../middlewares/validate.js';
import {
  serializarAreaContagem,
  serializarAreaComProgresso,
  serializarAuditorDaContagem,
  serializarAuditoriaContagem,
  serializarContagem,
  serializarItemCatalogo,
  serializarItemContado,
  serializarLeitura,
  serializarPendencia,
} from '../serializers/contagem.serializer.js';

/**
 * Rotas de contagem. Todas passam pelo `blindCountGuard` (RN-07) — nenhuma
 * resposta daqui pode conter quantidade esperada, custo ou preço.
 */

function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export async function obterContagem(req, res) {
  const { id } = dadosValidados(req, 'params');
  const { area_id: areaId } = dadosValidados(req, 'query') ?? {};
  const painel = await contagemService.obter(id, req.principal, { usuarioId: req.principal.sub, areaId });

  res.json({
    auditoria: serializarAuditoriaContagem(painel.auditoria),
    contagem: serializarContagem(painel.contagem),
    areas: painel.areas.map(serializarAreaContagem),
    progresso: painel.progresso,
    ultimas_leituras: painel.ultimas_leituras.map(serializarLeitura),
    // O que ESTE usuário bipou (unidades líquidas e SKUs), no total e no setor.
    meu_total: painel.meu_total ?? null,
    // Pausa PESSOAL deste usuário (migration 042), ou null.
    minha_pausa: painel.minha_pausa ?? null,
  });
}

/** GET /contagem/recontagem — o que recontar nos meus setores (sem saldo nem contagem anterior). */
export async function listaRecontagem(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(await recontagemListaService.listar(id, req.principal));
}

export async function progresso(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(await contagemService.progresso(id, req.principal));
}

export async function progressoPorArea(req, res) {
  const { id } = dadosValidados(req, 'params');
  const resultado = await contagemService.progressoPorArea(id, req.principal);
  res.json({
    contagem_id: resultado.contagem_id,
    areas: resultado.areas.map(serializarAreaComProgresso),
  });
}

export async function listarContagens(req, res) {
  const { id } = dadosValidados(req, 'params');
  await contagemService.contexto(id, req.principal, { exigirAtiva: false });
  const linhas = await contagemRepo.listarDaAuditoria(id);
  res.json({ data: linhas.map(serializarContagem) });
}

/**
 * Registro de lote — a rota de maior volume do sistema.
 *
 * Responde 207 sempre que houver leituras processadas: aceitar parte do lote
 * é o caso normal com três aparelhos e rede instável, não uma exceção. O
 * cliente limpa da fila o que estiver em `aceitos` ou `duplicados`.
 */
export async function registrarScans(req, res) {
  const { id } = dadosValidados(req, 'params');
  const resultado = await scanService.registrarLote({
    auditoriaId: id,
    corpo: req.body,
    autor: autorDe(req),
    principal: req.principal,
  });

  res.status(207).json(resultado);
}

export async function estornar(req, res) {
  const { id } = dadosValidados(req, 'params');
  const resultado = await scanService.estornar({
    auditoriaId: id,
    scanId: req.body.scan_id,
    motivo: req.body.motivo,
    dispositivoId: req.body.dispositivo_id,
    autor: autorDe(req),
    principal: req.principal,
  });

  res.json(resultado);
}

/** POST /contagem/estornar-lote — "Apagar histórico" de um setor. */
export async function estornarLote(req, res) {
  const { id } = dadosValidados(req, 'params');
  const resultado = await scanService.estornarLote({
    auditoriaId: id,
    areaId: req.body.area_id,
    usuarioId: req.body.usuario_id,
    todos: req.body.todos,
    motivo: req.body.motivo,
    dispositivoId: req.body.dispositivo_id,
    autor: autorDe(req),
    principal: req.principal,
  });

  res.json(resultado);
}

export async function pausar(req, res) {
  const { id } = dadosValidados(req, 'params');
  const contagem = await contagemService.pausar(
    id, autorDe(req), req.principal, { observacao: req.body?.observacao },
  );
  res.json(serializarContagem(contagem));
}

/** POST /contagem/minha-pausa — pausa só quem pediu. */
export async function pausarEu(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(await pausaPessoalService.pausar(id, autorDe(req), req.principal));
}

/** DELETE /contagem/minha-pausa */
export async function retomarEu(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(await pausaPessoalService.retomar(id, autorDe(req), req.principal));
}

export async function retomar(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(serializarContagem(await contagemService.retomar(id, autorDe(req), req.principal)));
}

export async function meusItens(req, res) {
  const { id } = dadosValidados(req, 'params');
  const filtros = dadosValidados(req, 'query');
  const { contagem } = await contagemService.contexto(id, req.principal);

  const resultado = await contagemRepo.listarItens(contagem.id, {
    cursor: filtros.cursor,
    limite: filtros.limit,
    q: filtros.q,
    areaId: filtros.area_id,
    usuarioId: filtros.apenas_meus ? req.principal.sub : undefined,
  });

  res.json({ data: resultado.data.map(serializarItemContado), meta: resultado.meta });
}

export async function auditores(req, res) {
  const { id } = dadosValidados(req, 'params');
  const { contagem } = await contagemService.contexto(id, req.principal);
  const linhas = await contagemRepo.resumoPorAuditor(contagem.id);
  res.json({ data: linhas.map(serializarAuditorDaContagem) });
}

// --- pendências ------------------------------------------------------------

export async function listarPendencias(req, res) {
  const { id } = dadosValidados(req, 'params');
  const resultado = await scanService.listarPendencias(id, req.principal);
  res.json({
    contagem_id: resultado.contagem_id,
    loja_id: resultado.loja_id,
    data: resultado.data.map(serializarPendencia),
  });
}

export async function vincularPendencia(req, res) {
  const { id, scanId } = dadosValidados(req, 'params');
  res.json(
    await scanService.vincularPendencia({
      auditoriaId: id,
      scanId,
      produtoId: req.body.produto_id,
      todosDoCodigo: req.body.aplicar_a_todos_do_codigo,
      autor: autorDe(req),
      principal: req.principal,
    }),
  );
}

export async function descartarPendencia(req, res) {
  const { id, scanId } = dadosValidados(req, 'params');
  res.json(
    await scanService.descartarPendencia({
      auditoriaId: id,
      scanId,
      motivo: req.body.motivo,
      todosDoCodigo: req.body.aplicar_a_todos_do_codigo,
      autor: autorDe(req),
      principal: req.principal,
    }),
  );
}

export async function anexarFotoPendencia(req, res) {
  const { id, clientUuid } = dadosValidados(req, 'params');
  const resultado = await scanService.anexarFotoPendencia({
    auditoriaId: id,
    clientUuid,
    arquivo: req.file,
    observacao: req.body?.observacao,
    autor: autorDe(req),
    principal: req.principal,
  });
  res.status(resultado.ignorada || resultado.duplicada ? 200 : 201).json(resultado);
}

export async function registrarNotaPendencia(req, res) {
  const { id, clientUuid } = dadosValidados(req, 'params');
  const resultado = await scanService.registrarNotaPendencia({
    auditoriaId: id,
    clientUuid,
    observacao: req.body.observacao,
    produtoSugeridoId: req.body.produto_sugerido_id,
    autor: autorDe(req),
    principal: req.principal,
  });
  res.status(resultado.ignorada ? 200 : 201).json(resultado);
}

// --- leituras recusadas pelo aparelho (RN-70) --------------------------------

export async function enviarLeiturasRecusadas(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.status(201).json(
    await leituraRecusadaService.enviar({
      auditoriaId: id, corpo: req.body, autor: autorDe(req), principal: req.principal,
    }),
  );
}

export async function listarLeiturasRecusadas(req, res) {
  const { id } = dadosValidados(req, 'params');
  const { estado } = dadosValidados(req, 'query') ?? {};
  res.json(await leituraRecusadaService.listar({ auditoriaId: id, estado, principal: req.principal }));
}

export async function vincularLeituraRecusada(req, res) {
  const { id, leituraId } = dadosValidados(req, 'params');
  res.json(
    await leituraRecusadaService.vincular({
      auditoriaId: id, id: leituraId, areaId: req.body.area_id, autor: autorDe(req), principal: req.principal,
    }),
  );
}

export async function descartarLeituraRecusada(req, res) {
  const { id, leituraId } = dadosValidados(req, 'params');
  res.json(
    await leituraRecusadaService.descartar({
      auditoriaId: id, id: leituraId, motivo: req.body.motivo, autor: autorDe(req), principal: req.principal,
    }),
  );
}

// --- catálogo offline ------------------------------------------------------

export async function catalogo(req, res) {
  const { id } = dadosValidados(req, 'params');
  const filtros = dadosValidados(req, 'query');

  const resultado = await catalogoService.pagina(id, req.principal, {
    cursor: filtros.cursor,
    limite: filtros.limit,
    // `If-None-Match` é o caminho padrão; `?desde=` existe porque nem todo
    // cliente offline consegue controlar o header ao retomar um download.
    etagCliente: req.get('if-none-match') ?? filtros.desde,
  });

  res.set('ETag', resultado.etag);
  res.set('Cache-Control', 'private, max-age=0, must-revalidate');

  if (resultado.naoModificado) return res.status(304).end();

  return res.json({
    etag: resultado.etag,
    total_produtos: resultado.total_produtos,
    prefixos_ean: resultado.prefixos_ean,
    data: resultado.data.map(serializarItemCatalogo),
    meta: resultado.meta,
  });
}

export async function buscarNoCatalogo(req, res) {
  const { id } = dadosValidados(req, 'params');
  const { q } = dadosValidados(req, 'query');
  const linhas = await catalogoService.buscar(id, req.principal, q);
  res.json({ data: linhas.map(serializarItemCatalogo) });
}

// --- encerramento ----------------------------------------------------------

export async function finalizarContagem(req, res) {
  const { id } = dadosValidados(req, 'params');
  const resultado = await cicloVidaService.finalizarContagem(
    id,
    {
      scansNaoSincronizados: req.body?.scans_pendentes_no_dispositivo ?? 0,
      fecharSetoresAbertos: req.body?.fechar_setores_abertos === true,
    },
    autorDe(req),
    req.principal,
  );

  res.json({
    auditoria: serializarAuditoriaContagem(resultado.auditoria),
    contagem: serializarContagem(resultado.contagem),
    resumo: resultado.resumo,
    // Contadores agregados da apuração — quantos itens divergiram, quantos
    // voltam para a recontagem. Nenhum número por produto, e esta rota exige
    // `auditoria.finalizar_contagem`, que o perfil AUDITOR não tem (RN-07).
    apuracao: resultado.apuracao,
    // Contagem encerrada sem saldo: aguarda a importação do saldo, que apura as divergências.
    aguardando_saldo: resultado.aguardando_saldo === true,
    recontagem_gerada: resultado.recontagem_gerada,
  });
}

export default {
  obterContagem,
  progresso,
  progressoPorArea,
  listarContagens,
  registrarScans,
  estornar,
  estornarLote,
  pausar,
  retomar,
  pausarEu,
  retomarEu,
  listaRecontagem,
  meusItens,
  auditores,
  listarPendencias,
  vincularPendencia,
  descartarPendencia,
  anexarFotoPendencia,
  registrarNotaPendencia,
  enviarLeiturasRecusadas,
  listarLeiturasRecusadas,
  vincularLeituraRecusada,
  descartarLeituraRecusada,
  catalogo,
  buscarNoCatalogo,
  finalizarContagem,
};
