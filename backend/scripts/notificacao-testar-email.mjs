#!/usr/bin/env node
/**
 * Teste administrativo/CLI de SMTP (item 77 do pedido).
 *
 * Uso: npm run notificacao:testar-email -- --para alguem@example.com
 *
 * O destinatário é SEMPRE explícito — nunca dispara para todos os
 * administradores nem para lista nenhuma (item 79).
 */
import emailDriver from '../src/services/notificacao/emailDriver.js';

function argumento(nome) {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const para = argumento('para');
if (!para) {
  console.error('Uso: npm run notificacao:testar-email -- --para alguem@example.com');
  process.exit(1);
}

const resultado = await emailDriver.enviar({
  destinatario: para,
  assunto: 'Teste de configuração de e-mail',
  corpo: '<p>Teste de configuração de e-mail<br>Sistema de Auditoria — Empresa Exemplo</p>',
});

console.log(`E-mail de teste aceito pelo servidor. id_externo=${resultado?.id_externo ?? '(nenhum)'}`);
process.exit(0);
