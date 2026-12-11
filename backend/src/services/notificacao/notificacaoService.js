import { NaoEncontradoError } from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import notificacaoRepo from '../../repositories/notificacao.repository.js';
import auditoriaService from '../auditoria/auditoriaService.js';
import eventoService from './eventoService.js';
import canalWorker from './canalWorker.js';

/**
 * Caixa de entrada de notificações — o que a central do usuário consome.
 *
 * A emissão mora em `eventoService`, a entrega em `canalWorker`, o catálogo em
 * `catalogoEventos`. Aqui fica só a leitura e a marcação de leitura, que é o
 * que a interface pede.
 *
 * Uma regra atravessa tudo neste arquivo: o destinatário é SEMPRE
 * `principal.sub`, nunca um parâmetro da requisição. Não existe "listar as
 * notificações do usuário X" — a pergunta que o sistema responde é "quais são
 * as minhas". Isso elimina por construção a classe inteira de bug em que
 * alguém troca um id na URL e lê o aviso de outra pessoa.
 */

/** Abas da central. Cada uma é um recorte, não uma consulta diferente. */
const ABAS = {
  NAO_LIDAS: { situacao: 'NAO_LIDAS' },
  LIDAS: { situacao: 'LIDAS' },
  TODAS: { situacao: 'TODAS' },
  CRITICAS: { situacao: 'TODAS', prioridade: 'CRITICA' },
  AUDITORIAS: { situacao: 'TODAS', categoria: 'AUDITORIA' },
  ESTOQUE: { situacao: 'TODAS', categoria: 'ESTOQUE' },
  USUARIOS: { situacao: 'TODAS', categoria: 'USUARIO' },
  SISTEMA: { situacao: 'TODAS', categoria: 'SISTEMA' },
};

export async function listar(principal, { aba = 'NAO_LIDAS', limite, offset } = {}) {
  const recorte = ABAS[aba] ?? ABAS.NAO_LIDAS;
  const filtros = { ...recorte, limite, offset };

  const [itens, total, contadores] = await Promise.all([
    notificacaoRepo.listarInbox(principal.sub, filtros),
    notificacaoRepo.contarInbox(principal.sub, filtros),
    notificacaoRepo.contadores(principal.sub),
  ]);

  return { data: itens, total, contadores, aba };
}

/**
 * Só os contadores — o que o sino consulta periodicamente. Separado da
 * listagem de propósito: o badge é consultado com frequência e não precisa
 * trazer o conteúdo das notificações junto.
 */
export function contadores(principal) {
  return notificacaoRepo.contadores(principal.sub);
}

export async function marcarLida(principal, id) {
  const notificacao = await notificacaoRepo.marcarLida(id, principal.sub);
  if (notificacao) return notificacao;

  // Já lida devolve a linha como está; inexistente (ou de outra pessoa, que
  // daqui é indistinguível de inexistente, e deve ser mesmo) é 404.
  const existente = await notificacaoRepo.obterPorId(id, principal.sub);
  if (!existente) throw new NaoEncontradoError('Notificação');
  return existente;
}

export async function marcarTodasLidas(principal) {
  const total = await notificacaoRepo.marcarTodasLidas(principal.sub);
  return { marcadas: total };
}

/**
 * Histórico administrativo por auditoria (`notificacao.visualizar`): o que foi
 * avisado sobre esta auditoria, para quem, por qual canal e com que resultado.
 * Diferente da caixa de entrada — aqui se vê o aviso dos outros, e por isso
 * passa pelo controle de acesso da própria auditoria.
 */
export async function listarDaAuditoria(auditoriaId, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  return notificacaoRepo.listarDaAuditoria(auditoriaId);
}

/**
 * Ciclo completo sob demanda (só ADMIN): detecta condições pendentes e drena a
 * fila na hora, sem esperar o worker. Existe para diagnóstico — é como se
 * confirma, em produção, que o provedor está configurado e entregando.
 */
export async function verificarPendencias(opcoes = {}) {
  const deteccao = await eventoService.verificarPendencias(opcoes);
  const entrega = await canalWorker.processarPendentes(opcoes);
  return { deteccao, entrega };
}

export default {
  listar,
  contadores,
  marcarLida,
  marcarTodasLidas,
  listarDaAuditoria,
  verificarPendencias,
};
