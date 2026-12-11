import nodemailer from 'nodemailer';
import env from '../../../config/env.js';
import { ServicoExternoError } from '../../../errors/AppError.js';

/**
 * Driver SMTP — envia e-mail por um servidor de e-mail de verdade.
 *
 * Terceira opção ao lado de `mock` e `http`, não substituta: o driver HTTP
 * continua servindo provedores transacionais com API REST (SendGrid, Postmark,
 * Resend). SMTP existe porque é o que uma empresa que já tem domínio próprio
 * costuma ter à mão — não exige contratar mais nada, só a caixa que já usam.
 *
 * O transporte é criado uma vez e reaproveitado. Nodemailer mantém um pool de
 * conexões; recriar o transporte a cada mensagem faria um handshake TLS
 * completo por e-mail, o que é lento e é o tipo de coisa que servidor de
 * e-mail interpreta como abuso.
 *
 * Nenhuma credencial no código: tudo vem de `env` (`MAIL_*`), validado na
 * subida em `config/env.js`.
 */

let transporte = null;

function obterTransporte() {
  if (transporte) return transporte;

  transporte = nodemailer.createTransport({
    host: env.MAIL_HOST,
    port: env.MAIL_PORT,
    // 465 é TLS implícito por padrão; 587 e 25 começam em claro e sobem para
    // TLS com STARTTLS, que o nodemailer faz sozinho quando `secure` é falso.
    // MAIL_SECURE, quando definida, tem prioridade sobre esse padrão — alguns
    // provedores expõem TLS implícito numa porta não-465.
    secure: env.MAIL_SECURE ?? env.MAIL_PORT === 465,
    auth: env.MAIL_USER ? { user: env.MAIL_USER, pass: env.MAIL_PASSWORD } : undefined,
    pool: true,
    maxConnections: 3,
    connectionTimeout: env.EMAIL_TIMEOUT_MS,
    greetingTimeout: env.EMAIL_TIMEOUT_MS,
  });

  return transporte;
}

/**
 * Falha que repetir não resolve: destinatário inexistente/inválido (5xx de
 * caixa) ou ambiente sem remetente. Erro de conexão, timeout e 4xx (greylist,
 * limite de envio) continuam passando pela escada de retry.
 */
function erroPermanente(erro) {
  const codigo = Number(erro?.responseCode);
  if (erro?.code === 'EENVELOPE') return true;
  return codigo >= 500 && codigo < 600;
}

function remetente() {
  const endereco = env.MAIL_FROM;
  if (!endereco) return null;
  // MAIL_FROM já pode vir como `Nome <end@dominio>`; o nome separado só vale
  // quando MAIL_FROM é um endereço puro.
  if (env.MAIL_FROM_NAME && !endereco.includes('<')) {
    return { name: env.MAIL_FROM_NAME, address: endereco };
  }
  return endereco;
}

async function enviar({ destinatario, assunto, corpo, texto, anexos }) {
  const from = remetente();
  if (!from) {
    const erro = new ServicoExternoError('EMAIL', 'MAIL_FROM não configurado: canal de e-mail indisponível.');
    erro.permanente = true;
    throw erro;
  }

  try {
    const resultado = await obterTransporte().sendMail({
      from,
      to: destinatario,
      // Nodemailer rejeita quebra de linha em header; remover aqui garante que
      // dado dinâmico no assunto nunca vire injeção de header.
      subject: String(assunto ?? '').replace(/[\r\n]+/g, ' ').trim(),
      html: corpo,
      text: texto || undefined,
      attachments: anexos?.length ? anexos : undefined,
      replyTo: env.MAIL_REPLY_TO || undefined,
    });
    return { id_externo: resultado?.messageId ?? null };
  } catch (erro) {
    const falha = new ServicoExternoError('EMAIL', `Falha ao enviar e-mail por SMTP: ${erro.message}`);
    falha.permanente = erroPermanente(erro);
    throw falha;
  }
}

/** Só para teste: descarta o transporte em cache. */
export function _redefinirTransporte(novo = null) {
  transporte = novo;
}

export default { nome: 'smtp', enviar };
