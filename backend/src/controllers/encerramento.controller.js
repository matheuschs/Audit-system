import analiseService from '../services/auditoria/analiseService.js';
import aprovacaoService from '../services/auditoria/aprovacaoService.js';
import encerramentoService from '../services/auditoria/encerramentoService.js';
import reaberturaService from '../services/auditoria/reaberturaService.js';
import { dadosValidados } from '../middlewares/validate.js';
import { serializarAuditoriaPara } from '../serializers/auditoria.serializer.js';
import { serializarAprovacao, serializarReabertura } from '../serializers/tratativa.serializer.js';

/** Análise → aprovação → encerramento, e a reabertura (Fase 5). */

function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export async function solicitarJustificativa(req, res) {
  const { id } = dadosValidados(req, 'params');
  const auditoria = await analiseService.solicitarJustificativa(id, autorDe(req), req.principal);
  res.json(serializarAuditoriaPara(req.principal, auditoria));
}

export async function finalizar(req, res) {
  const { id } = dadosValidados(req, 'params');
  const corpo = dadosValidados(req, 'body');
  const auditoria = await encerramentoService.finalizar(id, corpo, autorDe(req), req.principal);
  res.json(serializarAuditoriaPara(req.principal, auditoria));
}

export async function encaminharParaAprovacao(req, res) {
  const { id } = dadosValidados(req, 'params');
  const corpo = dadosValidados(req, 'body');
  const auditoria = await analiseService.encaminharParaAprovacao(id, corpo, autorDe(req), req.principal);
  res.json(serializarAuditoriaPara(req.principal, auditoria));
}

export async function listarAprovacoes(req, res) {
  const { id } = dadosValidados(req, 'params');
  const resultado = await aprovacaoService.listar(id, req.principal);
  res.json({
    etapas_configuradas: resultado.etapas_configuradas,
    proxima_etapa: resultado.proxima_etapa,
    data: resultado.decisoes.map(serializarAprovacao),
  });
}

export async function decidirAprovacao(req, res) {
  const { id } = dadosValidados(req, 'params');
  const resultado = await aprovacaoService.decidir(id, req.body, autorDe(req), req.principal);

  res.status(201).json({
    decisao: resultado.decisao ? serializarAprovacao(resultado.decisao) : null,
    finalizada: resultado.finalizada,
    auditoria: serializarAuditoriaPara(req.principal, resultado.auditoria),
  });
}

export async function listarReaberturas(req, res) {
  const { id } = dadosValidados(req, 'params');
  const linhas = await reaberturaService.listar(id, req.principal);
  res.json({ data: linhas.map(serializarReabertura) });
}

export async function reabrir(req, res) {
  const { id } = dadosValidados(req, 'params');
  const auditoria = await reaberturaService.reabrir(id, req.body.motivo, autorDe(req), req.principal);
  res.json(serializarAuditoriaPara(req.principal, auditoria));
}

export default {
  finalizar,
  solicitarJustificativa,
  encaminharParaAprovacao,
  listarAprovacoes,
  decidirAprovacao,
  listarReaberturas,
  reabrir,
};
