import { createReadStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

import env from './env.js';
import { sha256Buffer } from '../utils/hash.js';

/**
 * Abstração de armazenamento de arquivos.
 *
 * Existe desde a Fase 2 mesmo com um único driver porque o chamador —
 * importação de saldo, e depois evidências fotográficas — não pode conhecer o
 * destino. Trocar disco local por S3 vira uma implementação nova aqui, sem
 * tocar em nenhum service (risco R-15).
 */

const RAIZ = resolve(env.STORAGE_LOCAL_PATH);

const driverLocal = {
  nome: 'local',

  /**
   * @param {Buffer} conteudo
   * @param {{ pasta: string, nomeOriginal: string }} destino
   * @returns {Promise<{ caminho: string, hash: string, bytes: number }>}
   */
  async salvar(conteudo, { pasta, nomeOriginal }) {
    const extensao = (nomeOriginal.match(/\.[a-z0-9]+$/i) ?? [''])[0].toLowerCase();
    // Nome gerado, não o do usuário: nome de arquivo é entrada não confiável
    // e "..\..\config.json" não pode virar caminho.
    const relativo = join(pasta, `${randomUUID()}${extensao}`);
    const absoluto = join(RAIZ, relativo);

    await mkdir(dirname(absoluto), { recursive: true });
    await writeFile(absoluto, conteudo);

    return {
      caminho: relativo.replaceAll('\\', '/'),
      hash: sha256Buffer(conteudo),
      bytes: conteudo.length,
    };
  },

  caminhoAbsoluto(relativo) {
    const absoluto = resolve(RAIZ, relativo);
    // Defesa contra path traversal em caminho vindo do banco.
    if (!absoluto.startsWith(RAIZ)) {
      throw new Error(`Caminho fora do diretório de armazenamento: ${relativo}`);
    }
    return absoluto;
  },

  abrirLeitura(relativo) {
    return createReadStream(this.caminhoAbsoluto(relativo));
  },

  async existe(relativo) {
    try {
      await stat(this.caminhoAbsoluto(relativo));
      return true;
    } catch {
      return false;
    }
  },

  async remover(relativo) {
    await rm(this.caminhoAbsoluto(relativo), { force: true });
  },
};

const drivers = { local: driverLocal };

export const storage = drivers[env.STORAGE_DRIVER] ?? driverLocal;

export default storage;
