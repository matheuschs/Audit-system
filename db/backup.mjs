/**
 * Backup do PostgreSQL — `pg_dump` em formato custom (`-Fc`), comprimido e
 * pronto para `pg_restore` (ver `restore.mjs`, e o procedimento testado em
 * `docs/07-riscos-tecnicos.md`).
 *
 * Não agenda nada sozinho: não existe infraestrutura de cron neste projeto
 * (mesma decisão da Fase 6, doc `09-plano-de-fases.md`). Em produção, isto
 * roda por um agendador do sistema operacional — `cron` num servidor Linux,
 * ou um Scheduled Task no Windows — chamando este script uma vez por dia.
 * Documentado, não construído: um scheduler dentro da aplicação seria
 * infraestrutura nova para um problema que o SO já resolve.
 *
 *   node --env-file-if-exists=../.env db/backup.mjs
 *   node --env-file-if-exists=../.env db/backup.mjs --manter=14   # dias de retenção (padrão 14)
 */

import { spawn } from 'node:child_process';
import { mkdir, readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import env from '../backend/src/config/env.js';
import logger from '../backend/src/config/logger.js';

const PASTA_BACKUPS = join(fileURLToPath(new URL('.', import.meta.url)), 'backups');

function argumento(nome, padrao) {
  const prefixo = `--${nome}=`;
  const achado = process.argv.find((a) => a.startsWith(prefixo));
  return achado ? achado.slice(prefixo.length) : padrao;
}

/**
 * `pg_dump` só está no PATH num ambiente de produção normal (imagem Docker,
 * `apt install postgresql-client`, etc). Nesta máquina de desenvolvimento
 * específica o PostgreSQL é uma instalação portátil fora do PATH — por isso
 * `PG_BIN_DIR` existe como escape hatch opcional, não como algo que o script
 * assume por padrão.
 */
function caminhoBinario(nome) {
  // Fora do env.js validado de propósito: é um escape hatch só de máquina de
  // desenvolvimento, não um parâmetro de produção — não faz sentido submeter
  // isto às mesmas checagens de segurança do resto da configuração.
  return process.env.PG_BIN_DIR
    ? join(process.env.PG_BIN_DIR, process.platform === 'win32' ? `${nome}.exe` : nome)
    : nome;
}

function executar(comando, args, { silencioso = false } = {}) {
  return new Promise((resolve, reject) => {
    const processo = spawn(comando, args, {
      env: { ...process.env, PGPASSWORD: env.DATABASE_PASSWORD },
      stdio: silencioso ? 'ignore' : 'inherit',
    });
    processo.on('error', reject);
    processo.on('exit', (codigo) => {
      if (codigo === 0) resolve();
      else reject(new Error(`${comando} terminou com código ${codigo}`));
    });
  });
}

async function limparAntigos(diasRetencao) {
  const arquivos = await readdir(PASTA_BACKUPS).catch(() => []);
  const limite = Date.now() - diasRetencao * 24 * 60 * 60 * 1000;
  let removidos = 0;

  for (const nome of arquivos) {
    if (!nome.endsWith('.dump')) continue;
    const caminho = join(PASTA_BACKUPS, nome);
    const info = await stat(caminho);
    if (info.mtimeMs < limite) {
      await unlink(caminho);
      removidos += 1;
    }
  }
  return removidos;
}

async function main() {
  await mkdir(PASTA_BACKUPS, { recursive: true });

  const carimbo = new Date().toISOString().replace(/[:.]/g, '-');
  const arquivo = join(PASTA_BACKUPS, `${env.DATABASE_NAME}_${carimbo}.dump`);
  const diasRetencao = Number(argumento('manter', '14'));

  logger.info({ arquivo }, 'iniciando backup do PostgreSQL');

  await executar(caminhoBinario('pg_dump'), [
    '--host', env.DATABASE_HOST,
    '--port', String(env.DATABASE_PORT),
    '--username', env.DATABASE_USER,
    '--dbname', env.DATABASE_NAME,
    '--format', 'custom',
    '--compress', '9',
    '--file', arquivo,
    // Sem --no-owner/--no-privileges aqui: o dump preserva quem é dono de
    // quê. É na restauração (restore.mjs) que decidimos abrir mão disso,
    // porque o ambiente de restauração pode não ter os mesmos roles.
  ]);

  const { size } = await stat(arquivo);
  logger.info({ arquivo, bytes: size }, 'backup concluído');

  const removidos = await limparAntigos(diasRetencao);
  if (removidos) logger.info({ removidos, diasRetencao }, 'backups antigos removidos (retenção)');
}

main().catch((erro) => {
  logger.fatal({ erro }, 'falha ao gerar o backup');
  process.exit(1);
});
