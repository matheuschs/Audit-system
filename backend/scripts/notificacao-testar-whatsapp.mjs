#!/usr/bin/env node
/**
 * Teste administrativo/CLI de WhatsApp/Evolution (item 78 do pedido).
 *
 * Uso: npm run notificacao:testar-whatsapp -- --numero "(85) 99999-8888"
 *
 * O destinatário é SEMPRE explícito — nunca dispara para todos os
 * administradores nem para lista nenhuma (item 79).
 */
import whatsappDriver from '../src/services/notificacao/whatsappDriver.js';
import { paraEnvio, mascarar } from '../src/services/notificacao/telefone.js';

function argumento(nome) {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const numero = argumento('numero');
if (!numero) {
  console.error('Uso: npm run notificacao:testar-whatsapp -- --numero "(85) 99999-8888"');
  process.exit(1);
}

const destino = paraEnvio(numero);
if (!destino) {
  console.error(`Número inválido: ${numero}`);
  process.exit(1);
}

const resultado = await whatsappDriver.enviar({
  destinatario: destino,
  corpo: '✅ *Teste de integração*\n\nA integração da Evolution API com o Sistema de '
    + 'Auditoria da empresa está funcionando corretamente.',
});

console.log(`WhatsApp de teste aceito para ${mascarar(destino)}. id_externo=${resultado?.id_externo ?? '(nenhum)'}`);
process.exit(0);
