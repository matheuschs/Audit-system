import { PERFIS, PERM } from '../../config/constants.js';
import { AppError } from '../../errors/AppError.js';
import permissaoService from '../auth/permissaoService.js';

/**
 * Quem pode ver o saldo (quantidade teórica, custo, preço e totais de valor)
 * de uma auditoria — a decisão canônica da contagem cega (RN-07).
 *
 * Enquanto a auditoria está em contagem ou recontagem, o AUDITOR vê só QUANTOS
 * SKUs deve haver no estoque (`total_skus`), nunca unidades, custo, preço nem
 * totais. A quantidade de unidades chega a ele depois, nas divergências (RN-49).
 *
 * "Cego" é o auditor puro: quem não tem `auditoria.importar` (Gestor de Loja) ou
 * tem o perfil AUDITOR sem ser Administrador nem Gestor de Auditoria. Quem
 * acumula AUDITOR com Gestor de Auditoria vê, porque gere a auditoria; a
 * barreira de resposta das rotas de contagem (`blindCountGuard`) continua
 * valendo para ele na tela de contagem.
 *
 * Fora de EM_CONTAGEM e EM_RECONTAGEM o saldo é de quem tem acesso à auditoria.
 */
export const STATUS_CONTAGEM_CEGA = Object.freeze(['EM_CONTAGEM', 'EM_RECONTAGEM']);

export function podeVerSaldo(principal, auditoria) {
  if (!STATUS_CONTAGEM_CEGA.includes(auditoria?.status)) return true;
  if (permissaoService.ehAdmin(principal)) return true;
  if (!permissaoService.temPermissao(principal, PERM.AUDITORIA_IMPORTAR)) return false;
  return !permissaoService.temPerfil(principal, PERFIS.AUDITOR)
    || permissaoService.temPerfil(principal, PERFIS.GESTOR_AUDITORIA);
}

/** Para rotas que só existem para mostrar saldo: 403 quando quem pede é cego. */
export function exigirSaldoVisivel(principal, auditoria) {
  if (podeVerSaldo(principal, auditoria)) return;
  throw new AppError(
    'SALDO_OCULTO',
    'Durante a contagem o saldo não é exibido: o auditor vê só o número de SKUs.',
    403,
  );
}

export default { STATUS_CONTAGEM_CEGA, podeVerSaldo, exigirSaldoVisivel };
