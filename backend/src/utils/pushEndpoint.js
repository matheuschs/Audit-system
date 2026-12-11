import env from '../config/env.js';

/**
 * O endpoint de uma inscrição push é uma URL que o NAVEGADOR gera, mas que o
 * nosso servidor chama (web-push faz o POST). Sem conferir, qualquer usuário
 * autenticado cadastraria `https://servico-interno/...` e faria o backend
 * disparar requisições para dentro da rede (SSRF). Só os serviços de push dos
 * navegadores são aceitos.
 */
const SUFIXOS_PADRAO = [
  'fcm.googleapis.com', // Chrome, Edge, Opera, Brave
  'push.services.mozilla.com', // Firefox
  'push.apple.com', // Safari
  'notify.windows.com', // Edge/WNS
];

function sufixosPermitidos() {
  return [...SUFIXOS_PADRAO, ...(env.PUSH_ENDPOINT_HOSTS_EXTRA ?? [])];
}

export function endpointPushPermitido(valor) {
  let url;
  try {
    url = new URL(valor);
  } catch {
    return false;
  }

  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== '443') return false;

  const host = url.hostname.toLowerCase();
  return sufixosPermitidos().some((s) => host === s || host.endsWith(`.${s}`));
}

export default { endpointPushPermitido };
