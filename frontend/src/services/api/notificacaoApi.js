import http, { comQuery } from '../http.js';

/**
 * Cliente da central de notificações e das preferências pessoais.
 *
 * Nenhuma função aqui aceita "de quem" — o destinatário é sempre quem está
 * logado, resolvido pelo servidor a partir do token (ver
 * `notificacaoService.js` do backend). Não existe "notificações do usuário X".
 */

export const listar = (filtros = {}) => http.get(comQuery('/notificacoes', filtros));

export const contador = () => http.get('/notificacoes/contador');

export const marcarLida = (id) => http.post(`/notificacoes/${id}/lida`);

export const marcarTodasLidas = () => http.post('/notificacoes/marcar-todas-lidas');

export const preferencias = () => http.get('/notificacoes/preferencias');

export const definirPreferenciaCanal = (canal, habilitado) =>
  http.put(`/notificacoes/preferencias/canal/${canal}`, { habilitado });

export const definirPreferenciaEvento = (tipoCodigo, canal, habilitado) =>
  http.put(`/notificacoes/preferencias/evento/${tipoCodigo}/${canal}`, { habilitado });

/** Histórico administrativo de uma auditoria (permissão `notificacao.visualizar`). */
export const listarDaAuditoria = (auditoriaId) => http.get(`/auditorias/${auditoriaId}/notificacoes`);

/** Força um ciclo do worker agora (só ADMIN — `notificacao.verificar`). */
export const verificarAgora = () => http.post('/notificacoes/verificar');

// --- Regras de envio (admin — `notificacao.regras_gerenciar`) --------------
//
// A fonte de verdade de "evento -> quem recebe -> canal". Nada aqui aceita
// "meu próprio dado": é a tela administrativa, gated por permissão no
// backend (authorize()), não por escopo do próprio usuário.

export const listarRegras = () => http.get('/notificacoes/regras');

export const criarRegra = (dados) => http.post('/notificacoes/regras', dados);

export const atualizarRegra = (id, canais) => http.patch(`/notificacoes/regras/${id}`, canais);

export const removerRegra = (id) => http.delete(`/notificacoes/regras/${id}`);

export const testarEmail = (para) => http.post('/notificacoes/testes/email', { para });

export const testarWhatsapp = (numero) => http.post('/notificacoes/testes/whatsapp', { numero });

export const listarEnvios = (filtros = {}) => http.get(comQuery('/notificacoes/envios', filtros));

export const resumoEnvios = (filtros = {}) => http.get(comQuery('/notificacoes/envios/resumo', filtros));

export const reenviarEnvio = (id) => http.post(`/notificacoes/envios/${id}/reenviar`);

export default {
  resumoEnvios,
  reenviarEnvio,
  listar,
  contador,
  marcarLida,
  marcarTodasLidas,
  preferencias,
  definirPreferenciaCanal,
  definirPreferenciaEvento,
  listarDaAuditoria,
  verificarAgora,
  listarRegras,
  criarRegra,
  atualizarRegra,
  removerRegra,
  testarEmail,
  testarWhatsapp,
  listarEnvios,
};
