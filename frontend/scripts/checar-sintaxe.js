/**
 * `npm run check` — confere a sintaxe de todo módulo JS do frontend.
 *
 * O script antigo chamava `node --check-all-modules`, opção que não existe
 * no Node (falhava com "bad option" antes de olhar qualquer arquivo).
 * `node --check` só aceita um arquivo por vez, então este script percorre
 * `src/`, `test/` e os arquivos da raiz e chama um por um. Zero dependências.
 */
import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const RAIZ = resolve(import.meta.dirname, '..');
const PASTAS = ['src', 'test', 'scripts'];
const AVULSOS = ['servidor-dev.js', 'service-worker.js'];

function listar(pasta) {
  return readdirSync(pasta).flatMap((nome) => {
    const caminho = join(pasta, nome);
    if (statSync(caminho).isDirectory()) return listar(caminho);
    return nome.endsWith('.js') ? [caminho] : [];
  });
}

const arquivos = [
  ...PASTAS.flatMap((p) => listar(join(RAIZ, p))),
  ...AVULSOS.map((a) => join(RAIZ, a)),
];

let falhas = 0;
for (const arquivo of arquivos) {
  const r = spawnSync(process.execPath, ['--check', arquivo], { encoding: 'utf8' });
  if (r.status !== 0) {
    falhas += 1;
    process.stderr.write(`✗ ${arquivo}\n${r.stderr}\n`);
  }
}

console.log(`${arquivos.length - falhas}/${arquivos.length} módulos sem erro de sintaxe.`);
process.exit(falhas ? 1 : 0);
