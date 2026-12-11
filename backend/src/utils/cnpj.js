/**
 * Validação de CNPJ pelos dígitos verificadores.
 *
 * A constraint do banco garante apenas o formato (14 dígitos). Aqui checamos
 * se o número é realmente válido — evita que um erro de digitação vire uma
 * loja com CNPJ inexistente em todo relatório futuro.
 */

const PESOS_1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

export function apenasDigitos(valor) {
  return String(valor ?? '').replace(/\D/g, '');
}

export function cnpjValido(valor) {
  const cnpj = apenasDigitos(valor);
  if (cnpj.length !== 14) return false;

  // 00000000000000, 11111111111111... passam no cálculo, mas não existem.
  if (/^(\d)\1{13}$/.test(cnpj)) return false;

  const digitos = cnpj.split('').map(Number);
  return (
    digitos[12] === digitoVerificador(digitos.slice(0, 12), PESOS_1) &&
    digitos[13] === digitoVerificador(digitos.slice(0, 13), PESOS_2)
  );
}

function digitoVerificador(numeros, pesos) {
  const soma = numeros.reduce((total, numero, i) => total + numero * pesos[i], 0);
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

export function formatarCnpj(valor) {
  const cnpj = apenasDigitos(valor);
  if (cnpj.length !== 14) return valor;
  return cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

export default { cnpjValido, apenasDigitos, formatarCnpj };
