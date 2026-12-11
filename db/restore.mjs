/**
 * Restauração de um backup gerado por `backup.mjs`.
 *
 * Exige `--para=<nome-do-banco>` explícito — de propósito, sem valor padrão.
 * Um `restore.mjs` que assumisse o banco de `DATABASE_NAME` por padrão seria
 * um script capaz de sobrescrever produção com um único Enter sem querer.
 * Restaurar por cima do banco configurado é um ato deliberado, digitado por
 * extenso (ver `--eu-sei-o-que-estou-fazendo` abaixo).
 *
 *   node --env-file-if-exists=../.env db/restore.mjs --arquivo=db/backups/stocklens_2026-08-26.dump --para=stocklens_teste_restore
 *   node --env-file-if-exists=../.env db/restore.mjs --arquivo=... --para=stocklens --eu-sei-o-que-estou-fazendo
 */

import { spawn } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import env from '../backend/src/config/env.js';
import logger from '../backend/src/config/logger.js';

const PASTA_BACKUPS = join(fileURLToPath(new URL('.', import.meta.url)), 'backups');

function argumento(nome) {
  const prefixo = `--${nome}=`;
  const achado = process.argv.find((a) => a.startsWith(prefixo));
  return achado ? achado.slice(prefixo.length) : undefined;
}
function flag(nome) {
  return process.argv.includes(`--${nome}`);
}

function caminhoBinario(nome) {
  return process.env.PG_BIN_DIR
    ? join(process.env.PG_BIN_DIR, process.platform === 'win32' ? `${nome}.exe` : nome)
    : nome;
}

function executar(comando, args, { permitirFalha = false } = {}) {
  return new Promise((resolve, reject) => {
    const processo = spawn(comando, args, {
      env: { ...process.env, PGPASSWORD: env.DATABASE_PASSWORD },
      stdio: 'inherit',
    });
    processo.on('error', reject);
    processo.on('exit', (codigo) => {
      if (codigo === 0 || permitirFalha) resolve(codigo);
      else reject(new Error(`${comando} terminou com código ${codigo}`));
    });
  });
}

async function arquivoMaisRecente() {
  const arquivos = (await readdir(PASTA_BACKUPS).catch(() => []))
    .filter((n) => n.endsWith('.dump'));
  if (!arquivos.length) return null;

  const comData = await Promise.all(arquivos.map(async (nome) => {
    const caminho = join(PASTA_BACKUPS, nome);
    return { caminho, mtime: (await stat(caminho)).mtimeMs };
  }));
  comData.sort((a, b) => b.mtime - a.mtime);
  return comData[0].caminho;
}

async function main() {
  const bancoDestino = argumento('para');
  if (!bancoDestino) {
    throw new Error(
      '--para=<nome-do-banco> é obrigatório. Restaurar sem escolher o destino '
      + 'explicitamente é exatamente o erro que este script existe para não permitir.',
    );
  }

  if (bancoDestino === env.DATABASE_NAME && !flag('eu-sei-o-que-estou-fazendo')) {
    throw new Error(
      `--para=${bancoDestino} é o mesmo banco configurado em DATABASE_NAME — isto vai `
      + 'APAGAR o conteúdo atual dele. Se é isso mesmo que você quer, repita o comando '
      + 'com --eu-sei-o-que-estou-fazendo.',
    );
  }

  const arquivo = argumento('arquivo') ?? await arquivoMaisRecente();
  if (!arquivo) throw new Error('Nenhum arquivo de backup encontrado em db/backups/, e nenhum --arquivo= informado.');

  logger.info({ arquivo, bancoDestino }, 'iniciando restauração');

  // dropdb/createdb toleram "não existe" — o alvo pode ser um banco de teste
  // criado na hora, não necessariamente algo que já existia.
  await executar(caminhoBinario('dropdb'), [
    '--host', env.DATABASE_HOST, '--port', String(env.DATABASE_PORT),
    '--username', env.DATABASE_USER, '--if-exists', bancoDestino,
  ]);
  await executar(caminhoBinario('createdb'), [
    '--host', env.DATABASE_HOST, '--port', String(env.DATABASE_PORT),
    '--username', env.DATABASE_USER, '--owner', env.DATABASE_USER, bancoDestino,
  ]);

  await executar(caminhoBinario('pg_restore'), [
    '--host', env.DATABASE_HOST,
    '--port', String(env.DATABASE_PORT),
    '--username', env.DATABASE_USER,
    '--dbname', bancoDestino,
    '--no-owner',       // o role de quem restaura pode não ser o role do backup
    '--no-privileges',
    '--jobs', '4',
    arquivo,
  ]);

  logger.info({ arquivo, bancoDestino }, 'restauração concluída');
}

main().catch((erro) => {
  logger.fatal({ erro: erro.message }, 'falha ao restaurar');
  process.exit(1);
});
