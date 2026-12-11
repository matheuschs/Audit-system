import env from '../../../config/env.js';
import { ServicoExternoError } from '../../../errors/AppError.js';

/**
 * Driver HTTP genérico — fala com um provedor de e-mail transacional real.
 *
 * Genérico de propósito, mesmo raciocínio do driver HTTP de ERP: nenhum
 * provedor específico foi escolhido pelo cliente ainda. O contrato
 * assumido (JSON, bearer token, `to`/`from`/`subject`/`text`) é compatível
 * com a forma como a maioria dos provedores de e-mail transacional expõe a
 * própria API (SendGrid, Postmark, Mailgun, Resend...) — normalmente atrás de
 * um proxy fino que traduz para o formato específico de cada um, se
 * necessário. Trocar de provedor é ajustar este arquivo, nenhum service.
 */
async function enviar({ destinatario, assunto, corpo }) {
  let resposta;
  try {
    resposta = await fetch(env.EMAIL_HTTP_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(env.EMAIL_HTTP_API_KEY ? { Authorization: `Bearer ${env.EMAIL_HTTP_API_KEY}` } : {}),
      },
      body: JSON.stringify({
        to: destinatario, from: env.EMAIL_FROM, subject: assunto, text: corpo,
      }),
      signal: AbortSignal.timeout(env.EMAIL_TIMEOUT_MS),
    });
  } catch (erro) {
    throw new ServicoExternoError('EMAIL', `Falha de conexão com o provedor de e-mail: ${erro.message}`);
  }

  if (!resposta.ok) {
    throw new ServicoExternoError(
      'EMAIL',
      `O provedor de e-mail respondeu ${resposta.status}.`,
      { status_http: resposta.status },
    );
  }

  return { id_externo: resposta.headers.get('x-message-id') ?? null };
}

export default { nome: 'http', enviar };
