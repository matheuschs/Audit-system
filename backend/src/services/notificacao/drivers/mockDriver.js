import { randomUUID } from 'node:crypto';
import { getLogger } from '../../../config/logger.js';

/**
 * Driver de demonstração — não envia e-mail nenhum de verdade.
 *
 * Padrão default (`EMAIL_DRIVER=mock`) enquanto o cliente não decide
 * um provedor real: a notificação é gravada em `auditoria_notificacoes`
 * (isso já acontece no service, não aqui) e só o envio em si vira log — dá
 * para acompanhar quem *teria* recebido o quê sem depender de credencial
 * nenhuma.
 */
async function enviar({ assunto }) {
  // Só metadados: o endereço e o corpo são dado pessoal e não ajudam a rastrear a entrega.
  getLogger().info({ assunto }, '[EMAIL MOCK] notificação não enviada de verdade');
  return { id_externo: `MOCK-${randomUUID()}` };
}

export default { nome: 'mock', enviar };
