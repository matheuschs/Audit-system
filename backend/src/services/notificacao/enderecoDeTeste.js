/**
 * Endereço de e-mail que nunca é entregável: domínio reservado (RFC 2606 / 6761).
 *
 * Os testes automáticos e os usuários de demonstração usam `@exemplo.local`,
 * `@local.test` e afins. Quando o worker de e-mail roda com um servidor SMTP de
 * verdade (o do container de desenvolvimento, ligado ao mesmo banco dos testes), cada
 * notificação criada para um desses usuários virava uma tentativa real de envio: o
 * provedor devolvia "Mail Delivery Subsystem" para a caixa do remetente e, como
 * o envio falhava, ainda saía um "Falha ao entregar notificação" para os administradores.
 *
 * Esses endereços são descartados antes de falar com o provedor.
 */

const SUFIXOS_RESERVADOS = ['.local', '.test', '.invalid', '.example', '.localhost'];
const DOMINIOS_RESERVADOS = new Set(['localhost', 'example.com', 'example.net', 'example.org']);

export function enderecoDeTeste(email) {
  const texto = String(email ?? '').trim().toLowerCase();
  const arroba = texto.lastIndexOf('@');
  if (arroba < 0) return false;
  const dominio = texto.slice(arroba + 1).replace(/[>\s]+$/, '');
  return DOMINIOS_RESERVADOS.has(dominio)
    || SUFIXOS_RESERVADOS.some((sufixo) => dominio.endsWith(sufixo));
}

export default { enderecoDeTeste };
