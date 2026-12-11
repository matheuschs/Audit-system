/**
 * Pool de conexões PostgreSQL e helpers transacionais.
 *
 * Duas decisões deliberadas:
 *
 * 1. NUMERIC continua chegando como string (comportamento padrão do driver).
 *    Não convertemos para Number: `parseFloat` em valor monetário reintroduz
 *    erro de ponto flutuante, exatamente o risco R-04. A conversão acontece
 *    apenas na borda de apresentação.
 *
 * 2. Nenhuma camada acima chama `pool.connect()` diretamente. Toda operação
 *    multi-statement passa por `withTransaction`, que garante COMMIT/ROLLBACK
 *    e a liberação do client mesmo em erro.
 */
import pg from 'pg';
import env from './env.js';
import { getLogger } from './logger.js';

const { Pool, types } = pg;

// INT8 (bigint) como string por padrão; IDs são serializados como string na API
// para não estourar Number.MAX_SAFE_INTEGER no cliente.
types.setTypeParser(types.builtins.INT8, (v) => (v === null ? null : v));

// DATE sem fuso: devolve 'YYYY-MM-DD' cru, sem criar um Date em UTC que
// "volta um dia" dependendo do timezone do processo.
types.setTypeParser(types.builtins.DATE, (v) => v);

export const pool = new Pool({
  host: env.DATABASE_HOST,
  port: env.DATABASE_PORT,
  database: env.DATABASE_NAME,
  user: env.DATABASE_USER,
  password: env.DATABASE_PASSWORD,
  ssl: env.DATABASE_SSL ? { rejectUnauthorized: false } : false,
  max: env.DATABASE_POOL_MAX,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  statement_timeout: env.DATABASE_STATEMENT_TIMEOUT_MS,
  application_name: 'stocklens-api',
});

pool.on('error', (erro) => {
  getLogger().error({ erro }, 'erro inesperado em client ocioso do pool');
});

/**
 * Executa uma query no pool (fora de transação).
 * Loga queries lentas — a rede de segurança contra o risco R-09.
 */
export async function query(texto, parametros) {
  const inicio = process.hrtime.bigint();
  try {
    return await pool.query(texto, parametros);
  } finally {
    const ms = Number(process.hrtime.bigint() - inicio) / 1e6;
    if (ms > 500) {
      getLogger().warn({ ms: Math.round(ms), sql: texto.slice(0, 200) }, 'query lenta');
    }
  }
}

/**
 * Executa `fn` dentro de uma transação. Commit no sucesso, rollback em
 * qualquer erro. O client é sempre liberado.
 * `client.aposCommit(chave, fn)` agenda `fn` para depois do COMMIT (best-effort, só se confirmou).
 *
 *   await withTransaction(async (client) => {
 *     await client.query('...');
 *   });
 */
export async function withTransaction(fn) {
  const client = await pool.connect();
  // Efeitos que só fazem sentido depois do COMMIT (ex.: invalidar cache): quem escreve dentro da
  // transação registra com `client.aposCommit(chave, fn)`; a mesma chave só roda uma vez.
  const aposCommit = new Map();
  client.aposCommit = (chave, acao) => { aposCommit.set(chave, acao); };
  let confirmou = false;
  try {
    await client.query('BEGIN');
    const resultado = await fn(client);
    await client.query('COMMIT');
    confirmou = true;
    return resultado;
  } catch (erro) {
    try {
      await client.query('ROLLBACK');
    } catch (erroRollback) {
      getLogger().error({ erroRollback }, 'falha no ROLLBACK');
    }
    throw erro;
  } finally {
    delete client.aposCommit;
    client.release();
    if (confirmou) {
      await Promise.allSettled([...aposCommit.values()].map((acao) => acao()));
    }
  }
}

/**
 * Transação com advisory lock por chave textual. O lock é liberado
 * automaticamente no fim da transação.
 *
 * Usado onde duas execuções simultâneas produziriam resultado incoerente:
 * cálculo de divergências, encerramento de auditoria (riscos R-13 e concorrência).
 */
export async function withAdvisoryLock(chave, fn) {
  return withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [chave]);
    return fn(client);
  });
}

export async function verificarConexao() {
  const { rows } = await pool.query('SELECT 1 AS ok');
  return rows[0]?.ok === 1;
}

export async function migrationsAplicadas() {
  const { rows } = await pool.query(
    `SELECT to_regclass('public.pgmigrations') IS NOT NULL AS existe`,
  );
  if (!rows[0]?.existe) return { ok: false, total: 0 };
  const { rows: contagem } = await pool.query('SELECT count(*)::int AS total FROM pgmigrations');
  return { ok: contagem[0].total > 0, total: contagem[0].total };
}

export async function encerrarPool() {
  await pool.end();
}

export default { pool, query, withTransaction, withAdvisoryLock };
