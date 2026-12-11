import { createHash } from 'node:crypto';
import bcrypt from 'bcrypt';

import env from '../config/env.js';

/** Hash de senha. Único ponto do sistema que decide o custo do bcrypt. */
export function hashSenha(senha) {
  return bcrypt.hash(senha, env.BCRYPT_ROUNDS);
}

export function conferirSenha(senha, hash) {
  return bcrypt.compare(senha, hash);
}

/** SHA-256 hexadecimal — tokens opacos, integridade de arquivo e snapshot. */
export function sha256(valor) {
  return createHash('sha256').update(valor).digest('hex');
}

export function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export default { hashSenha, conferirSenha, sha256, sha256Buffer };
