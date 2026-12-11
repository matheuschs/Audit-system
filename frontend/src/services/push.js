import pushApi from './api/pushApi.js';

/**
 * Push web (VAPID) — o segundo canal de "auditoria pendente" (o primeiro é
 * e-mail, Fase 8+). Autosserviço: cada usuário ativa/desativa a própria
 * inscrição pelo menu do próprio usuário (`AppShell.js`), sem tela nova.
 *
 * Não pede permissão sozinho ao carregar a página — só quando o usuário
 * clica em "Ativar notificações". Pedir permissão sem gesto do usuário é
 * o motivo nº 1 de o navegador aprender a ignorar o prompt do site inteiro.
 */

export function suportado() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function estaInscrito() {
  if (!suportado()) return false;
  const registro = await navigator.serviceWorker.ready;
  const inscricao = await registro.pushManager.getSubscription();
  return Boolean(inscricao);
}

export async function ativar() {
  const { habilitado, chave_publica: chavePublica } = await pushApi.chavePublica();
  if (!habilitado || !chavePublica) {
    throw new Error('Notificação push não está configurada neste ambiente.');
  }

  const permissao = await Notification.requestPermission();
  if (permissao !== 'granted') {
    throw new Error('Permissão de notificação negada.');
  }

  const registro = await navigator.serviceWorker.ready;
  const inscricao = await registro.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: base64UrlParaUint8Array(chavePublica),
  });

  await pushApi.inscrever(inscricao.toJSON());
  return inscricao;
}

export async function desativar() {
  if (!suportado()) return;
  const registro = await navigator.serviceWorker.ready;
  const inscricao = await registro.pushManager.getSubscription();
  if (!inscricao) return;

  const endpoint = inscricao.endpoint;
  await inscricao.unsubscribe();
  await pushApi.cancelar(endpoint).catch(() => {
    // O navegador já cancelou do lado dele; se o servidor não confirmar
    // (rede caiu bem nessa hora), a inscrição morta é limpa sozinha na
    // próxima tentativa de envio (404/410 do serviço de push).
  });
}

function base64UrlParaUint8Array(base64Url) {
  const preenchimento = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + preenchimento).replace(/-/g, '+').replace(/_/g, '/');
  const bruto = atob(base64);
  return Uint8Array.from([...bruto].map((c) => c.charCodeAt(0)));
}

export default { suportado, estaInscrito, ativar, desativar };
