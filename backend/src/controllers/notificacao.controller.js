import notificacaoService from '../services/notificacao/notificacaoService.js';
import preferenciaService from '../services/notificacao/preferenciaService.js';
import { dadosValidados } from '../middlewares/validate.js';

/**
 * Central de notificações e preferências.
 *
 * Nenhuma rota aqui aceita "de quem" — o destinatário vem sempre de
 * `req.principal`. Ver `notificacaoService` para o porquê.
 */

function serializar(n) {
  return {
    id: String(n.id),
    tipo: n.tipo_codigo,
    categoria: n.categoria,
    prioridade: n.prioridade,
    titulo: n.titulo,
    resumo: n.resumo,
    entidade_tipo: n.entidade_tipo,
    entidade_id: n.entidade_id === null ? null : String(n.entidade_id),
    auditoria_id: n.auditoria_id === null ? null : String(n.auditoria_id),
    url: n.url,
    lida: n.lida,
    lida_em: n.lida_em,
    created_at: n.created_at,
  };
}

function serializarEnvio(linha) {
  return {
    id: String(linha.id),
    tipo: linha.tipo_codigo,
    prioridade: linha.prioridade,
    titulo: linha.titulo,
    destinatario_nome: linha.destinatario_nome,
    canal: linha.canal,
    status: linha.status,
    tentativas: linha.tentativas,
    mensagem_erro: linha.mensagem_erro ?? null,
    id_externo: linha.id_externo ?? null,
    enviada_em: linha.enviada_em,
    created_at: linha.created_at,
  };
}

export async function listar(req, res) {
  const filtros = dadosValidados(req, 'query');
  const resultado = await notificacaoService.listar(req.principal, filtros);
  res.json({
    data: resultado.data.map(serializar),
    total: resultado.total,
    contadores: resultado.contadores,
    aba: resultado.aba,
  });
}

export async function contadores(req, res) {
  res.json(await notificacaoService.contadores(req.principal));
}

export async function marcarLida(req, res) {
  const { id } = dadosValidados(req, 'params');
  const notificacao = await notificacaoService.marcarLida(req.principal, id);
  res.json(serializar(notificacao));
}

export async function marcarTodasLidas(req, res) {
  res.json(await notificacaoService.marcarTodasLidas(req.principal));
}

export async function obterPreferencias(req, res) {
  res.json(await preferenciaService.obterPreferencias(req.principal.sub));
}

export async function definirPreferenciaCanal(req, res) {
  const { canal } = dadosValidados(req, 'params');
  const { habilitado } = dadosValidados(req, 'body');
  res.json(await preferenciaService.definirCanal(req.principal.sub, canal, habilitado));
}

export async function definirPreferenciaEvento(req, res) {
  const { tipo, canal } = dadosValidados(req, 'params');
  const { habilitado } = dadosValidados(req, 'body');
  res.json(await preferenciaService.definirEvento(req.principal.sub, tipo, canal, habilitado));
}

export async function listarDaAuditoria(req, res) {
  const { id } = dadosValidados(req, 'params');
  const linhas = await notificacaoService.listarDaAuditoria(id, req.principal);
  res.json({ data: linhas.map(serializarEnvio) });
}

/** Força um ciclo agora, fora do intervalo do worker — só ADMIN (ver constants.js). */
export async function verificarAgora(req, res) {
  res.json(await notificacaoService.verificarPendencias());
}

export default {
  listar,
  contadores,
  marcarLida,
  marcarTodasLidas,
  obterPreferencias,
  definirPreferenciaCanal,
  definirPreferenciaEvento,
  listarDaAuditoria,
  verificarAgora,
};
