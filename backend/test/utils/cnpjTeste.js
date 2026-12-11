import { createHash } from 'node:crypto';
import { cnpjValido } from '../../src/utils/cnpj.js';

/**
 * Gera um CNPJ válido (dígitos verificadores corretos) e único por teste, a
 * partir de uma semente qualquer (string alfanumérica) — usado pelos testes
 * de cadastro/importação de lojas, que agora exigem CNPJ válido em toda loja
 * completa.
 *
 * A semente passa por um hash antes de virar dígitos: sementes como
 * "ABCDUPA" e "ABCDUPB" compartilham os mesmos dígitos se só extraíssemos
 * `\d`, então duas sementes parecidas (sufixos de teste com letras) sempre
 * gerariam o mesmo CNPJ. O hash garante que sementes diferentes produzem
 * bases diferentes, mesmo quando a semente é majoritariamente texto.
 *
 * Não duplica o cálculo de dígito verificador: tenta sufixos sequenciais e
 * usa `cnpjValido` (a mesma validação da aplicação) para confirmar.
 */
export function cnpjTeste(semente) {
  const hashDecimal = createHash('sha256')
    .update(String(semente))
    .digest('hex')
    .replace(/[a-f]/g, (c) => String(c.charCodeAt(0) % 10));
  const base = hashDecimal.slice(0, 8);

  for (let sufixo = 1; sufixo < 100; sufixo += 1) {
    const raiz = `${base}${String(sufixo).padStart(4, '0')}`;
    for (let dv = 0; dv < 100; dv += 1) {
      const candidato = `${raiz}${String(dv).padStart(2, '0')}`;
      if (cnpjValido(candidato)) return candidato;
    }
  }
  throw new Error('Não foi possível gerar um CNPJ de teste válido para esta semente.');
}

export default { cnpjTeste };
