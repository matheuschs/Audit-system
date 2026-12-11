import env from '../../../config/env.js';
import { ErroPermanenteEnvioError, ServicoExternoError } from '../../../errors/AppError.js';

/**
 * Driver da Evolution API v2 — o provedor de WhatsApp escolhido pelo Grupo
 * Exemplo (item 39-41 do pedido). Ao lado de `mock` e `http` (que continua
 * servindo qualquer outro BSP via contrato genérico), não substituto.
 *
 * Contrato v2 confirmado contra a documentação oficial (não existia
 * referência nenhuma à Evolution neste repositório antes desta entrega — ver
 * `docs/notificacoes/evolution-api.md` para o registro completo):
 *
 *   POST {EVOLUTION_API_URL}/message/sendText/{EVOLUTION_INSTANCE}
 *   header: apikey: {EVOLUTION_API_KEY}
 *   body:   { number: "<DDI+DDD+numero, só dígitos>", text: "<mensagem>" }
 *   200/201 body: { key: { id: "..." }, message: {...}, status: "..." }
 *
 * O número já chega normalizado em E.164 sem o `+` (mesmo formato que
 * `telefone.js` produz para o driver `http`) — a Evolution aceita dígitos
 * puros com DDI.
 *
 * IMPORTANTE (item 40 do pedido — "não inventar endpoint"): este contrato foi
 * implementado a partir da documentação pública da Evolution API v2, sem uma
 * instância real disponível nesta máquina para confirmar respostas de erro
 * palavra por palavra. Antes de apontar `WHATSAPP_DRIVER=evolution` para uma
 * instância de produção, rode `npm run notificacao:testar-whatsapp` (ver
 * `docs/notificacoes/testes.md`) e confira o formato de erro contra a
 * instância de verdade — se divergir, ajustar só `classificarErro` abaixo,
 * nenhum outro arquivo do sistema depende do formato exato.
 */

/**
 * Reconhece respostas de erro que retry nenhum resolveria: 400 de payload
 * mal formado, 401/403 de credencial, número que a Evolution recusou por não
 * ter WhatsApp. Qualquer outra coisa (5xx, 429, timeout) é tratada como
 * transitória — o worker tenta de novo pela escada de retry.
 */
function ehPermanente(status, corpoTexto) {
  if (status === 400 || status === 401 || status === 403 || status === 404) return true;
  // A Evolution costuma devolver 400 com uma mensagem citando "not on
  // whatsapp" ou "invalid number" quando o destinatário não existe — mas
  // também já foi vista devolvendo 200 com um `status` de erro no corpo em
  // algumas versões, daí checar o texto além do status HTTP.
  return /not.?on.?whatsapp|invalid number|número inválido/i.test(corpoTexto ?? '');
}

async function enviar({ destinatario, corpo }) {
  const url = `${env.EVOLUTION_API_URL.replace(/\/$/, '')}/message/sendText/${env.EVOLUTION_INSTANCE}`;

  let resposta;
  let corpoTexto = '';
  try {
    resposta = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: env.EVOLUTION_API_KEY,
      },
      body: JSON.stringify({ number: destinatario, text: corpo }),
      signal: AbortSignal.timeout(env.EVOLUTION_TIMEOUT_MS),
    });
    // Lida uma vez só, para poder tanto logar quanto extrair o id da mensagem.
    corpoTexto = await resposta.text();
  } catch (erro) {
    throw new ServicoExternoError('WHATSAPP', `Falha de conexão com a Evolution API: ${erro.message}`);
  }

  if (!resposta.ok) {
    const ErroClasse = ehPermanente(resposta.status, corpoTexto)
      ? ErroPermanenteEnvioError
      : ServicoExternoError;
    throw new ErroClasse(
      'WHATSAPP',
      `A Evolution API respondeu ${resposta.status}.`,
      { status_http: resposta.status },
    );
  }

  let idExterno = null;
  try {
    const dados = JSON.parse(corpoTexto);
    idExterno = dados?.key?.id ?? null;
  } catch {
    idExterno = null;
  }

  return { id_externo: idExterno };
}

export default { nome: 'evolution', enviar };
