import regraService from '../services/notificacao/regraService.js';
import emailDriver from '../services/notificacao/emailDriver.js';
import whatsappDriver from '../services/notificacao/whatsappDriver.js';
import { paraEnvio as telefoneParaEnvio, mascarar } from '../services/notificacao/telefone.js';
import notificacaoRepo from '../repositories/notificacao.repository.js';
import envioRepo from '../repositories/notificacaoEnvio.repository.js';
import { dadosValidados } from '../middlewares/validate.js';

/** Dados do autor da ação, para a trilha de auditoria (mesmo padrão de usuario.controller.js). */
function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

function serializarRegra(r) {
  return {
    id: String(r.id),
    tipoCodigo: r.tipo_codigo,
    alvoTipo: r.alvo_tipo,
    alvoValor: r.alvo_valor,
    canalPush: r.canal_push,
    canalEmail: r.canal_email,
    canalWhatsapp: r.canal_whatsapp,
    ativo: r.ativo,
  };
}

export async function listar(req, res) {
  res.json(await regraService.listarParaTela());
}

export async function criar(req, res) {
  const dados = dadosValidados(req, 'body');
  const regra = await regraService.criarRegra(dados, autorDe(req));
  res.status(201).json(serializarRegra(regra));
}

export async function atualizar(req, res) {
  const { id } = dadosValidados(req, 'params');
  const canais = dadosValidados(req, 'body');
  const regra = await regraService.atualizarRegra(id, canais, autorDe(req));
  res.json(serializarRegra(regra));
}

export async function remover(req, res) {
  const { id } = dadosValidados(req, 'params');
  await regraService.removerRegra(id, autorDe(req));
  res.status(204).end();
}

/**
 * Teste de SMTP — destinatário sempre explícito (itens 77 e 79 do pedido:
 * nunca dispara para a lista de usuários automaticamente).
 */
export async function testarEmail(req, res) {
  const { para } = dadosValidados(req, 'body');
  const resultado = await emailDriver.enviar({
    destinatario: para,
    assunto: 'Teste de configuração de e-mail',
    corpo: '<p>Teste de configuração de e-mail<br>StockLens — auditoria física de estoque</p>',
  });
  // Endereço de teste (domínio reservado) é descartado pelo driver, não enviado.
  res.json({
    enviado: !resultado?.descartar,
    id_externo: resultado?.id_externo ?? null,
    ...(resultado?.descartar ? { aviso: resultado.descartar } : {}),
  });
}

/** Teste de Evolution/WhatsApp — mesmo princípio: destino sempre explícito. */
export async function testarWhatsapp(req, res) {
  const { numero } = dadosValidados(req, 'body');
  const destino = telefoneParaEnvio(numero);
  if (!destino) {
    return res.status(422).json({
      error: { codigo: 'TELEFONE_INVALIDO', mensagem: 'Número de WhatsApp inválido.' },
    });
  }
  const resultado = await whatsappDriver.enviar({
    destinatario: destino,
    corpo: '✅ *Teste de integração*\n\nA integração da Evolution API com o Sistema de '
      + 'Auditoria da empresa está funcionando corretamente.',
  });
  res.json({
    enviado: true,
    destino: mascarar(destino),
    id_externo: resultado?.id_externo ?? null,
  });
}

function serializarEnvioAdmin(linha) {
  return {
    id: String(linha.id),
    tipo: linha.tipo_codigo,
    prioridade: linha.prioridade,
    titulo: linha.titulo,
    eventoId: linha.evento_id,
    destinatarioNome: linha.destinatario_nome,
    canal: linha.canal,
    status: linha.status,
    tentativas: linha.tentativas,
    motivoCodigo: linha.motivo_codigo ?? null,
    envioId: linha.envio_id ? String(linha.envio_id) : null,
    assunto: linha.assunto ?? null,
    mensagemErro: linha.mensagem_erro ?? null,
    destinoMascarado: linha.destino_mascarado ?? null,
    enviadaEm: linha.enviada_em,
    createdAt: linha.created_at,
  };
}

export async function listarEnvios(req, res) {
  const { tipo, ...filtros } = dadosValidados(req, 'query');
  const { linhas, total } = await notificacaoRepo.listarEnviosAdmin({ tipoCodigo: tipo, ...filtros });
  res.json({ data: linhas.map(serializarEnvioAdmin), total });
}

export async function resumoEnvios(req, res) {
  const r = await notificacaoRepo.resumoEnviosAdmin(dadosValidados(req, 'query'));
  res.json({
    porStatus: r.porStatus,
    topDestinatarios: r.topDestinatarios,
    topEventos: r.topEventos.map((e) => ({ tipo: e.tipo_codigo, total: e.total })),
  });
}

export async function reenviarEnvio(req, res) {
  const { id } = dadosValidados(req, 'params');
  const envio = await envioRepo.reenviar(id);
  if (!envio) {
    return res.status(409).json({
      error: { codigo: 'ENVIO_NAO_REENVIAVEL', mensagem: 'Só envios que falharam podem ser reenviados.' },
    });
  }
  return res.json({ data: { id: String(envio.id), status: envio.status } });
}

export default {
  listar, criar, atualizar, remover, testarEmail, testarWhatsapp, listarEnvios, resumoEnvios, reenviarEnvio,
};
