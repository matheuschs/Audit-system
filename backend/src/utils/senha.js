import { randomInt } from 'node:crypto';

/**
 * Gera senha provisória legível.
 *
 * Alfabeto sem caracteres ambíguos (0/O, 1/l/I): a senha costuma ser ditada
 * por telefone ou copiada de um papel para um tablet no estoque, e um "0" lido
 * como "O" vira chamado de suporte.
 */
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

export function gerarSenhaProvisoria(tamanho = 12) {
  let senha = '';
  for (let i = 0; i < tamanho; i += 1) {
    senha += ALFABETO[randomInt(ALFABETO.length)];
  }
  // Garante que a senha gerada satisfaz a própria política (letra + dígito).
  if (!/[a-zA-Z]/.test(senha) || !/\d/.test(senha)) return gerarSenhaProvisoria(tamanho);
  return senha;
}

export default { gerarSenhaProvisoria };
