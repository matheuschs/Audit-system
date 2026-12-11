import { randomUUID } from 'node:crypto';
import { getLogger } from '../../../config/logger.js';
import { mascarar } from '../telefone.js';

/**
 * Driver de demonstração de WhatsApp — não envia mensagem nenhuma.
 *
 * Padrão (`WHATSAPP_DRIVER=mock`) enquanto o cliente não contrata um
 * provedor oficial. Mesmo papel do mock de e-mail: o fluxo inteiro funciona e
 * fica auditável (a fila é drenada, o status vira ENVIADA, o histórico
 * registra) sem depender de credencial nem gastar mensagem paga.
 *
 * O número vai mascarado para o log: telefone é dado pessoal, e log de
 * aplicação costuma ir parar em ferramenta de terceiro.
 */
async function enviar({ destinatario, corpo }) {
  getLogger().info(
    { destinatario: mascarar(destinatario), corpo },
    '[whatsapp mock] mensagem não enviada de verdade',
  );
  return { id_externo: `MOCK-WA-${randomUUID()}` };
}

export default { nome: 'mock', enviar };
