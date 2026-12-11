import env from '../../../config/env.js';
import { ServicoExternoError } from '../../../errors/AppError.js';

/**
 * Driver HTTP de WhatsApp — fala com um provedor oficial de WhatsApp Business.
 *
 * Genérico de propósito, mesmo raciocínio do driver HTTP de e-mail e do de ERP:
 * o cliente ainda não escolheu entre Meta Cloud API, Twilio ou um BSP
 * local, e essas três têm formatos de payload diferentes. Amarrar o sistema a
 * um deles agora significaria reescrever service e testes quando a escolha
 * mudasse.
 *
 * O contrato assumido — `POST` com JSON `{ to, from, message }` e `Bearer` —
 * é o denominador comum: qualquer provedor é alcançável assim, direto ou
 * através de um proxy fino que traduza para o formato específico dele. Trocar
 * de provedor é ajustar ESTE arquivo, nenhum service.
 *
 * Para a Meta Cloud API, por exemplo, o proxy converteria para
 * `{ messaging_product: 'whatsapp', to, type: 'text', text: { body } }` — e
 * nada mais no sistema precisaria saber.
 *
 * Nenhuma credencial aparece aqui: `WHATSAPP_HTTP_API_KEY` vem do ambiente, e
 * o corpo da mensagem nunca é registrado em log por este driver (o worker
 * registra o resultado, não o conteúdo).
 */
async function enviar({ destinatario, corpo }) {
  let resposta;
  try {
    resposta = await fetch(env.WHATSAPP_HTTP_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(env.WHATSAPP_HTTP_API_KEY
          ? { Authorization: `Bearer ${env.WHATSAPP_HTTP_API_KEY}` }
          : {}),
      },
      body: JSON.stringify({
        to: destinatario,
        from: env.WHATSAPP_FROM || undefined,
        message: corpo,
      }),
      signal: AbortSignal.timeout(env.WHATSAPP_TIMEOUT_MS),
    });
  } catch (erro) {
    throw new ServicoExternoError(
      'WHATSAPP', `Falha de conexão com o provedor de WhatsApp: ${erro.message}`,
    );
  }

  if (!resposta.ok) {
    throw new ServicoExternoError(
      'WHATSAPP',
      `O provedor de WhatsApp respondeu ${resposta.status}.`,
      { status_http: resposta.status },
    );
  }

  // Provedores devolvem o id da mensagem de formas diferentes; tenta o corpo
  // JSON e cai para o cabeçalho. Não achar id não é erro — a mensagem foi
  // aceita, apenas não dá para rastreá-la no painel do provedor depois.
  let idExterno = null;
  try {
    const dados = await resposta.json();
    idExterno = dados?.id ?? dados?.message_id ?? dados?.messages?.[0]?.id ?? null;
  } catch {
    idExterno = resposta.headers.get('x-message-id') ?? null;
  }

  return { id_externo: idExterno };
}

export default { nome: 'http', enviar };
