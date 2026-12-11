import justificativaService from '../services/tratativa/justificativaService.js';
import evidenciaService from '../services/tratativa/evidenciaService.js';
import resultadoService from '../services/calculo/resultadoService.js';
import auditLogService from '../services/log/auditLogService.js';
import { dadosValidados } from '../middlewares/validate.js';
import { serializarItemResultado } from '../serializers/resultado.serializer.js';
import { serializarEvidencia, serializarJustificativa } from '../serializers/tratativa.serializer.js';

/** Justificativas, evidências e validação manual de item (Fase 5). */

function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

// --- justificativas ----------------------------------------------------------

export async function listarJustificativas(req, res) {
  const { id, produtoId } = dadosValidados(req, 'params');
  const linhas = await justificativaService.listarPorItem(id, produtoId, req.principal);
  res.json({ data: linhas.map(serializarJustificativa) });
}

export async function registrarJustificativa(req, res) {
  const { id, produtoId } = dadosValidados(req, 'params');
  const justificativa = await justificativaService.registrar(
    id, produtoId, req.body, autorDe(req), req.principal,
  );
  res.status(201).json(serializarJustificativa(justificativa));
}

export async function justificarEmLote(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(await justificativaService.registrarEmLote(id, req.body, autorDe(req), req.principal));
}

export async function editarJustificativa(req, res) {
  // O :id da rota fica só para o acesso ser óbvio na URL — o service
  // verifica a auditoria a partir da própria justificativa.
  const { justificativaId } = dadosValidados(req, 'params');
  const justificativa = await justificativaService.editar(
    justificativaId, req.body, autorDe(req), req.principal,
  );
  res.json(serializarJustificativa(justificativa));
}

export async function pendentesDeAvaliacao(req, res) {
  const { id } = dadosValidados(req, 'params');
  const linhas = await justificativaService.listarPendentes(id, req.principal);
  res.json({
    data: linhas.map((j) => ({
      ...serializarJustificativa(j),
      produto: { id: String(j.produto_id), codigo: j.codigo_produto, descricao: j.produto_descricao },
    })),
  });
}

export async function avaliarEmLote(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(await justificativaService.avaliarEmLote(id, req.body, autorDe(req), req.principal));
}

export async function avaliarJustificativa(req, res) {
  const { justificativaId } = dadosValidados(req, 'params');
  const justificativa = await justificativaService.avaliar(
    justificativaId, req.body, autorDe(req), req.principal,
  );
  res.json(serializarJustificativa(justificativa));
}

// --- evidências ----------------------------------------------------------------

export async function listarEvidencias(req, res) {
  const { id } = dadosValidados(req, 'params');
  const filtros = dadosValidados(req, 'query');
  const linhas = await evidenciaService.listar(id, req.principal, {
    itemResultadoId: filtros.item_resultado_id,
    escopo: filtros.escopo,
  });
  res.json({ data: linhas.map(serializarEvidencia) });
}

function enviarEvidencia(escopo) {
  return async (req, res) => {
    const params = dadosValidados(req, 'params');
    const evidencia = await evidenciaService.enviar({
      escopo,
      auditoriaId: params.id,
      produtoId: params.produtoId,
      justificativaId: params.justificativaId,
      arquivo: req.file,
      descricao: req.body?.descricao,
      autor: autorDe(req),
      principal: req.principal,
    });
    res.status(201).json(serializarEvidencia(evidencia));
  };
}

export const enviarEvidenciaAuditoria = enviarEvidencia('AUDITORIA');
export const enviarEvidenciaItem = enviarEvidencia('ITEM');
export const enviarEvidenciaJustificativa = enviarEvidencia('JUSTIFICATIVA');

export async function baixarEvidencia(req, res) {
  const { evidenciaId } = dadosValidados(req, 'params');
  const { evidencia, stream } = await evidenciaService.baixar(evidenciaId, req.principal);

  res.set('Content-Type', evidencia.mime_type);
  res.set('Content-Disposition', `inline; filename="${encodeURIComponent(evidencia.arquivo_nome)}"`);
  res.set('X-Conteudo-Sha256', evidencia.hash_sha256);
  stream.on('error', () => res.status(404).end());
  stream.pipe(res);
}

export async function baixarEvidenciasZip(req, res) {
  const { id } = dadosValidados(req, 'params');
  const { buffer, total, nomeArquivo } = await evidenciaService.baixarZip(id, req.principal);

  await auditLogService.registrarExportacao({
    recurso: `evidências da auditoria ${id}`,
    formato: 'zip',
    autor: autorDe(req),
    auditoriaId: id,
    total,
  });

  res.set('Content-Type', 'application/zip');
  res.set('Content-Disposition', `attachment; filename="${encodeURIComponent(nomeArquivo)}"`);
  res.send(buffer);
}

export async function excluirEvidencia(req, res) {
  const { evidenciaId } = dadosValidados(req, 'params');
  const excluida = await evidenciaService.excluir(
    evidenciaId, req.body.motivo, autorDe(req), req.principal,
  );
  res.json({ id: String(excluida.id), excluida: true });
}

// --- validação manual (RN-20) ---------------------------------------------

export async function validarItem(req, res) {
  const { id, produtoId } = dadosValidados(req, 'params');
  const item = await resultadoService.validarItem(
    id, produtoId, req.body, autorDe(req), req.principal,
  );
  res.json(serializarItemResultado(item));
}

export default {
  listarJustificativas,
  registrarJustificativa,
  justificarEmLote,
  editarJustificativa,
  avaliarJustificativa,
  pendentesDeAvaliacao,
  avaliarEmLote,
  listarEvidencias,
  enviarEvidenciaAuditoria,
  enviarEvidenciaItem,
  enviarEvidenciaJustificativa,
  baixarEvidencia,
  baixarEvidenciasZip,
  excluirEvidencia,
  validarItem,
};
