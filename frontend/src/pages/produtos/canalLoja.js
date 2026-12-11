const SIGLAS = {
  loja: { sigla: 'LJ', nome: 'Loja' },
  vd: { sigla: 'VD', nome: 'VD' },
  hibrida: { sigla: 'HB', nome: 'Híbrida' },
};

/**
 * `lojas.canal` é texto livre vindo da planilha de lojas, então maiúsculas e
 * acento não podem mudar o resultado. Valor desconhecido devolve null.
 */
export function siglaDoCanal(canal) {
  const chave = String(canal ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
  return Object.hasOwn(SIGLAS, chave) ? SIGLAS[chave] : null;
}
