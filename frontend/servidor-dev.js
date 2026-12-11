import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';

/**
 * Servidor de desenvolvimento do front-end.
 *
 * Reproduz o que o nginx faz em produção — arquivos estáticos, proxy do
 * /api e fallback de SPA — para quem trabalha sem Docker. Zero dependências.
 *
 *   node servidor-dev.js            # porta 8080, API em http://127.0.0.1:3000
 *   PORT=9000 API=http://... node servidor-dev.js
 */

const PORTA = Number(process.env.PORT ?? 8080);
const API = process.env.API ?? 'http://127.0.0.1:3000';
const RAIZ = resolve(import.meta.dirname);

/**
 * Mesmos cabeçalhos de segurança do nginx (`nginx.conf` / `nginx.prod.conf`):
 * o servidor de desenvolvimento reproduz o que vai ao ar, e uma tela que só
 * funciona sem a CSP não pode chegar à produção sem ser notada aqui.
 */
const CABECALHOS_SEGURANCA = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob: https:; media-src 'self' blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()',
};

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const servidor = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname.startsWith('/api/')) return encaminhar(req, res, url);

  const arquivo = await resolverArquivo(url.pathname);
  if (!arquivo) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Não encontrado');
  }

  const conteudo = await readFile(arquivo);
  res.writeHead(200, {
    ...CABECALHOS_SEGURANCA,
    'Content-Type': TIPOS[extname(arquivo)] ?? 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  return res.end(conteudo);
});

/** Resolve o caminho, com fallback de SPA para o index.html. */
async function resolverArquivo(caminho) {
  // normalize + prefixo obrigatório: barra o clássico ../../etc/passwd
  const relativo = normalize(decodeURIComponent(caminho)).replace(/^(\.\.[/\\])+/, '');
  const alvo = join(RAIZ, relativo);
  if (!alvo.startsWith(RAIZ)) return null;

  try {
    const info = await stat(alvo);
    if (info.isFile()) return alvo;
  } catch {
    /* não existe: cai no fallback */
  }

  // Extensão conhecida que não existe é 404 de verdade, não index.html —
  // senão um import quebrado devolveria HTML e o erro apareceria como
  // "Unexpected token '<'", escondendo a causa.
  if (extname(relativo)) return null;
  return join(RAIZ, 'index.html');
}

async function encaminhar(req, res, url) {
  const corpo =
    req.method === 'GET' || req.method === 'HEAD'
      ? undefined
      : await new Promise((r) => {
          const partes = [];
          req.on('data', (p) => partes.push(p));
          req.on('end', () => r(Buffer.concat(partes)));
        });

  // Cabeçalhos que não podem ser repassados: são da conexão, não da mensagem.
  // `content-length` em especial precisa sair — o fetch calcula o dele a
  // partir do corpo, e um valor divergente derruba a requisição inteira com
  // um "fetch failed" que não diz nada sobre a causa.
  const HOP_BY_HOP = new Set([
    'host', 'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
    'te', 'trailer', 'transfer-encoding', 'upgrade', 'content-length', 'expect',
  ]);

  const cabecalhos = {};
  for (const [nome, valor] of Object.entries(req.headers)) {
    if (HOP_BY_HOP.has(nome.toLowerCase())) continue;
    cabecalhos[nome] = Array.isArray(valor) ? valor.join(', ') : valor;
  }

  try {
    const resposta = await fetch(`${API}${url.pathname}${url.search}`, {
      method: req.method,
      headers: cabecalhos,
      body: corpo?.length ? corpo : undefined,
    });

    const saida = Object.fromEntries(resposta.headers);
    delete saida['content-encoding'];
    delete saida['transfer-encoding'];
    delete saida['content-length'];

    res.writeHead(resposta.status, saida);
    res.end(Buffer.from(await resposta.arrayBuffer()));
  } catch (erro) {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        error: { codigo: 'API_INDISPONIVEL', mensagem: `API não respondeu em ${API}` },
      }),
    );
    // `fetch failed` sozinho não diz nada; a causa real vem em `cause`.
    console.error('[proxy]', req.method, url.pathname, '→', erro.message,
      erro.cause ? `(${erro.cause.code ?? ''} ${erro.cause.message ?? erro.cause})` : '');
  }
}

servidor.listen(PORTA, () => {
  console.log(`front-end: http://localhost:${PORTA}`);
  console.log(`proxy /api -> ${API}`);
});
