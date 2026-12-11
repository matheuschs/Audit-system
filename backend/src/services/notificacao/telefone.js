/**
 * Normalização de telefone para envio por WhatsApp.
 *
 * `usuarios.telefone` é um `VARCHAR(20)` livre desde a Fase 1 — o cadastro
 * nunca exigiu formato, e o que existe lá é o que as pessoas digitaram:
 * `(85) 99999-8888`, `85999998888`, `+55 85 99999-8888`. Provedor de WhatsApp
 * espera E.164 (só dígitos, com código do país). Esta é a ponte entre os dois.
 *
 * A conversão é deliberadamente conservadora: na dúvida devolve `null`, e o
 * motor registra a entrega como DESCARTADA com o motivo. Mandar mensagem para
 * um número adivinhado é pior que não mandar — pode alcançar um estranho.
 */

const DDI_BRASIL = '55';

/**
 * @param {string|null|undefined} bruto
 * @returns {string|null} dígitos em E.164 sem o `+` (ex.: `5585999998888`)
 */
export function paraEnvio(bruto) {
  const digitos = String(bruto ?? '').replace(/\D/g, '');
  if (!digitos) return null;

  // Já veio com o código do país: 55 + DDD (2) + número (8 ou 9).
  if (digitos.startsWith(DDI_BRASIL) && (digitos.length === 12 || digitos.length === 13)) {
    return digitos;
  }

  // DDD + número, sem país — o caso mais comum no cadastro.
  if (digitos.length === 10 || digitos.length === 11) return DDI_BRASIL + digitos;

  // Número internacional já completo, fora do Brasil.
  if (digitos.length >= 11 && digitos.length <= 15) return digitos;

  // Curto demais para ser um telefone com DDD: provavelmente um ramal ou um
  // cadastro pela metade. Não há como completar sem inventar.
  return null;
}

/** Formato legível para telas e logs, sem expor o número inteiro em log. */
export function mascarar(bruto) {
  const digitos = String(bruto ?? '').replace(/\D/g, '');
  if (digitos.length < 4) return '***';
  return `***${digitos.slice(-4)}`;
}

export default { paraEnvio, mascarar };
