import env from '../../config/env.js';

/**
 * URL pública do sistema, usada nos links dos e-mails.
 *
 * `APP_PUBLIC_URL` tem precedência; `FRONTEND_URL` é o fallback para quem já
 * tinha só ela configurada. Nenhum host fixo no código: em produção com
 * `EMAIL_DRIVER=smtp`, `config/env.js` recusa subir sem uma das duas apontando
 * para fora de localhost.
 */
export function baseUrlPublica() {
  return String(env.APP_PUBLIC_URL || env.FRONTEND_URL || '').replace(/\/$/, '');
}

/** Rota do frontend vira URL absoluta — e-mail não tem origem para resolver caminho relativo. */
export function urlAbsoluta(rota) {
  if (!rota) return null;
  if (/^https?:\/\//i.test(rota)) return rota;
  return `${baseUrlPublica()}${rota.startsWith('/') ? '' : '/'}${rota}`;
}

export default { baseUrlPublica, urlAbsoluta };
