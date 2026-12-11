// Apoio do roteiro: Chromium, massa de teste (usuários, loja livre, produtos) e limpeza.
//
// A massa nasce pelo banco/API e some no fim. O FLUXO da auditoria, esse sim, é feito
// só pela interface (ver fluxo-completo.mjs). Precisa de `node --env-file=../.env` para
// o banco; sem usuários prontos no ambiente, cria dois descartáveis e remove ao terminar.
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';

export const BASE = process.env.E2E_URL ?? 'http://localhost:8080';
export const API = `${BASE}/api/v1`;
export const SENHA = 'SenhaE2E-12345';

/** Chromium já baixado pelo Playwright (ms-playwright), ou o caminho em E2E_CHROME. */
export function caminhoDoChromium() {
  if (process.env.E2E_CHROME) return process.env.E2E_CHROME;
  const raiz = process.env.PLAYWRIGHT_BROWSERS_PATH
    ?? `${process.env.LOCALAPPDATA ?? process.env.HOME}/${process.env.LOCALAPPDATA ? 'ms-playwright' : '.cache/ms-playwright'}`;
  const pastas = fs.readdirSync(raiz).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
  for (const pasta of pastas) {
    for (const sub of fs.readdirSync(`${raiz}/${pasta}`)) {
      for (const exe of ['chrome.exe', 'chrome', 'chrome-linux/chrome']) {
        const p = `${raiz}/${pasta}/${sub}/${exe}`;
        if (fs.existsSync(p)) return p;
      }
    }
  }
  throw new Error('Chromium não encontrado. Rode "npx playwright-core install chromium" ou defina E2E_CHROME.');
}

export const abrirNavegador = (opcoes = {}) => chromium.launch({
  executablePath: caminhoDoChromium(), headless: process.env.E2E_VISIVEL !== '1', ...opcoes,
});

/** Dígito verificador do EAN-13 (os produtos de teste precisam de EAN válido). */
export function ean13(base12) {
  let soma = 0;
  for (let i = 0; i < 12; i += 1) soma += Number(base12[i]) * (i % 2 ? 3 : 1);
  return base12 + ((10 - (soma % 10)) % 10);
}

/** Módulos do backend, só para a massa de teste (não para o fluxo). */
async function backend() {
  const bd = await import('../backend/src/config/database.js');
  const { hashSenha } = await import('../backend/src/utils/hash.js');
  const { limparMassaDeTeste } = await import('../backend/test/limpeza.js');
  return { ...bd, hashSenha, limparMassaDeTeste };
}

export async function criarMassa() {
  const { query, hashSenha } = await backend();
  const sufixo = randomUUID().slice(0, 6);
  const criados = { usuarios: [], produtos: [], auditorias: [] };

  /**
   * As telas de nova auditoria e de equipe carregam só os 200 primeiros usuários (por id).
   * Com mais de 200 ativos, um usuário novo não aparece para ser escolhido. Por isso a massa
   * usa IDs livres e baixos, que ficam dentro desses 200 (a sequência do banco não é tocada).
   */
  async function idBaixoLivre() {
    const { rows } = await query(
      `SELECT g AS id FROM generate_series(100, 5000) g
        WHERE NOT EXISTS (SELECT 1 FROM usuarios u WHERE u.id = g) ORDER BY g LIMIT 1`,
    );
    if (!rows[0]) throw new Error('Sem ID baixo livre para o usuário de teste.');
    return rows[0].id;
  }

  async function usuario(apelido, perfil) {
    const email = `e2e.${apelido}.${sufixo}@exemplo.local`;
    const { rows } = await query(
      `INSERT INTO usuarios (id, nome, email, senha_hash, ativo, deve_trocar_senha)
       VALUES ($1, $2, $3, $4, TRUE, FALSE) RETURNING id`,
      [await idBaixoLivre(), `E2E ${apelido} ${sufixo}`, email, await hashSenha(SENHA)],
    );
    await query(
      `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo)
       SELECT $1, id, 'GLOBAL' FROM perfis WHERE codigo = $2`,
      [rows[0].id, perfil],
    );
    criados.usuarios.push(rows[0].id);
    return { id: String(rows[0].id), email, nome: `E2E ${apelido} ${sufixo}`, senha: SENHA };
  }

  /**
   * Uma loja ativa SEM auditoria aberta (só existe uma aberta por loja). A tela de nova
   * auditoria lista só as 200 primeiras lojas (por id), então a escolha segue essa ordem.
   * E2E_LOJA (código da loja) força uma loja específica.
   */
  async function lojaLivre() {
    if (process.env.E2E_LOJA) {
      const { rows } = await query('SELECT id, codigo_loja, nome_loja FROM lojas WHERE codigo_loja = $1', [process.env.E2E_LOJA]);
      if (!rows[0]) throw new Error(`Loja ${process.env.E2E_LOJA} não encontrada.`);
      return { id: String(rows[0].id), codigo: rows[0].codigo_loja, nome: rows[0].nome_loja };
    }
    const { rows } = await query(
      `SELECT id, codigo_loja, nome_loja FROM lojas
        WHERE status = 'ATIVA' AND deleted_at IS NULL AND (canal IS NULL OR canal NOT ILIKE 'VD%')
          AND codigo_loja ~ '^[0-9]+$'
          AND id NOT IN (SELECT loja_id FROM auditorias WHERE status NOT IN ('FINALIZADA', 'CANCELADA'))
        ORDER BY id LIMIT 1`,
    );
    if (!rows[0]) throw new Error('Nenhuma loja ativa livre (sem auditoria aberta) para o teste.');
    return { id: String(rows[0].id), codigo: rows[0].codigo_loja, nome: rows[0].nome_loja };
  }

  /** Três produtos novos (SKU curta + EAN-13 válido), para o saldo e a contagem. */
  async function produtos() {
    const semente = String(Date.now()).slice(-8);
    const lista = [];
    for (const [i, descricao] of ['Perfume E2E A', 'Hidratante E2E B', 'Sabonete E2E C'].entries()) {
      const sku = `E2E${sufixo}${i + 1}`.toUpperCase();
      const ean = ean13(`789${semente}${i}`.padEnd(12, '0').slice(0, 12));
      const { rows } = await query(
        `INSERT INTO produtos (codigo_produto, descricao) VALUES ($1, $2) RETURNING id`, [sku, descricao],
      );
      await query(
        `INSERT INTO produtos_codigos_barras (produto_id, codigo_barras, tipo, principal) VALUES ($1, $2, 'EAN13', TRUE)`,
        [rows[0].id, ean],
      );
      criados.produtos.push(rows[0].id);
      lista.push({ id: String(rows[0].id), sku, ean, descricao });
    }
    return lista;
  }

  /** Remove tudo o que o roteiro criou, inclusive a auditoria (se houve). */
  async function limpar() {
    const { limparMassaDeTeste, pool } = await backend();
    await limparMassaDeTeste(criados);
    await pool.end();
  }

  return { sufixo, criados, usuario, lojaLivre, produtos, limpar };
}
