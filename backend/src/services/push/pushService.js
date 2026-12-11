import webpush from 'web-push';
import env from '../../config/env.js';
import pushRepo from '../../repositories/pushSubscricao.repository.js';
import { RegraNegocioError } from '../../errors/AppError.js';
import { endpointPushPermitido } from '../../utils/pushEndpoint.js';

/**
 * Push web (VAPID) — segundo canal de "auditoria pendente", ao lado do
 * e-mail. Diferente de ERP/e-mail/Redis, não existe driver mock/http aqui:
 * o Push API fala direto com o serviço do navegador (Chrome → FCM, Firefox →
 * Mozilla…), não com infraestrutura própria da empresa — então dá
 * para testar de ponta a ponta com uma inscrição de verdade, sem precisar
 * simular nada.
 */

let configurado = false;

export function habilitado() {
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

function garantirConfigurado() {
  if (configurado) return;
  webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  configurado = true;
}

export async function inscrever({ usuarioId, subscription, userAgent }) {
  if (!habilitado()) {
    throw new RegraNegocioError('PUSH_DESABILITADO', 'Notificação push não está configurada neste ambiente.');
  }
  return pushRepo.criar({
    usuarioId,
    endpoint: subscription.endpoint,
    chaveP256dh: subscription.keys?.p256dh,
    chaveAuth: subscription.keys?.auth,
    userAgent: userAgent?.slice(0, 255) ?? null,
  });
}

export async function cancelar({ usuarioId, endpoint }) {
  await pushRepo.remover({ usuarioId, endpoint });
}

/**
 * Envia para TODAS as inscrições do usuário (um por navegador/dispositivo) —
 * best-effort por inscrição: uma falha não derruba as outras. 404/410 do
 * serviço de push significa "o navegador cancelou e não te avisou" (perfil
 * removido, dados limpos, storage expirado) — não é erro operacional, é
 * limpeza: a inscrição morta sai do banco na hora, sem esperar o usuário
 * notar que parou de receber.
 */
export async function enviarParaUsuario(usuarioId, { titulo, corpo, url }) {
  if (!habilitado()) return { totalInscricoes: 0, enviadas: 0 };
  garantirConfigurado();

  const inscricoes = await pushRepo.listarPorUsuario(usuarioId);
  let enviadas = 0;

  for (const inscricao of inscricoes) {
    // Inscrição gravada antes da validação existir (ou por outro caminho):
    // nunca chama um endpoint fora dos serviços de push conhecidos.
    if (!endpointPushPermitido(inscricao.endpoint)) {
      await pushRepo.removerPorEndpoint(inscricao.endpoint);
      continue;
    }

    try {
      await webpush.sendNotification(
        {
          endpoint: inscricao.endpoint,
          keys: { p256dh: inscricao.chave_p256dh, auth: inscricao.chave_auth },
        },
        JSON.stringify({ titulo, corpo, url }),
      );
      enviadas += 1;
    } catch (erro) {
      if (erro.statusCode === 404 || erro.statusCode === 410) {
        await pushRepo.removerPorEndpoint(inscricao.endpoint);
      }
      // Qualquer outro erro (payload rejeitado, chave inválida, timeout):
      // fica só como "não enviou" para esta inscrição — o chamador decide o
      // que fazer com enviadas < totalInscricoes.
    }
  }

  return { totalInscricoes: inscricoes.length, enviadas };
}

export default { habilitado, inscrever, cancelar, enviarParaUsuario };
