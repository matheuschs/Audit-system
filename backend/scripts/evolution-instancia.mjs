#!/usr/bin/env node
/**
 * Cria (ou reaproveita) a instância do WhatsApp na Evolution API v2 e salva o
 * QR code para o usuário escanear com o celular corporativo — o único passo
 * manual e inevitável (item 6 do plano): sem alguém escanear o QR, nenhuma
 * mensagem de WhatsApp de verdade sai, e isso não é algo que código resolve.
 *
 * Uso: npm run evolution:instancia
 *
 * Exige EVOLUTION_API_URL, EVOLUTION_API_KEY e EVOLUTION_INSTANCE no
 * ambiente (mesmas variáveis do driver — ver .env.example).
 */
import { writeFile } from 'node:fs/promises';
import env from '../src/config/env.js';

if (!env.EVOLUTION_API_URL || !env.EVOLUTION_API_KEY || !env.EVOLUTION_INSTANCE) {
  console.error(
    'EVOLUTION_API_URL, EVOLUTION_API_KEY e EVOLUTION_INSTANCE precisam estar configuradas.',
  );
  process.exit(1);
}

const base = env.EVOLUTION_API_URL.replace(/\/$/, '');
const cabecalhos = { 'Content-Type': 'application/json', apikey: env.EVOLUTION_API_KEY };

async function instanciaExiste() {
  const resposta = await fetch(`${base}/instance/connectionState/${env.EVOLUTION_INSTANCE}`, {
    headers: cabecalhos,
  });
  return resposta.ok;
}

async function criarInstancia() {
  const resposta = await fetch(`${base}/instance/create`, {
    method: 'POST',
    headers: cabecalhos,
    body: JSON.stringify({
      instanceName: env.EVOLUTION_INSTANCE,
      integration: 'WHATSAPP-BAILEYS',
      qrcode: true,
    }),
  });
  if (!resposta.ok) {
    throw new Error(`Falha ao criar instância: HTTP ${resposta.status} — ${await resposta.text()}`);
  }
  return resposta.json();
}

async function obterQrCode() {
  const resposta = await fetch(`${base}/instance/connect/${env.EVOLUTION_INSTANCE}`, {
    headers: cabecalhos,
  });
  if (!resposta.ok) {
    throw new Error(`Falha ao obter QR code: HTTP ${resposta.status} — ${await resposta.text()}`);
  }
  return resposta.json();
}

async function main() {
  const existe = await instanciaExiste();
  if (existe) {
    console.log(`Instância "${env.EVOLUTION_INSTANCE}" já existe. Verificando conexão...`);
  } else {
    console.log(`Criando instância "${env.EVOLUTION_INSTANCE}"...`);
    await criarInstancia();
  }

  const dados = await obterQrCode();
  const base64 = dados?.base64 ?? dados?.qrcode?.base64;

  if (!base64) {
    console.log('Instância já conectada — nenhum QR code necessário.');
    console.log(JSON.stringify(dados, null, 2));
    return;
  }

  const arquivo = new URL('../evolution-qrcode.png', import.meta.url);
  const dadosPng = Buffer.from(base64.replace(/^data:image\/png;base64,/, ''), 'base64');
  await writeFile(arquivo, dadosPng);

  console.log(`QR code salvo em: ${arquivo.pathname}`);
  console.log('Abra o WhatsApp no celular corporativo > Aparelhos conectados > '
    + 'Conectar um aparelho, e escaneie o QR code salvo acima.');
  console.log(`Ou acesse o manager web: ${base}/manager`);
}

main().catch((erro) => {
  console.error(erro.message);
  process.exit(1);
});
