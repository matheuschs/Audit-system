import { ufValida } from '../../utils/uf.js';

/**
 * Regra central de "loja válida" do sistema.
 *
 * Única fonte de verdade sobre quais campos uma loja precisa ter para poder
 * operar (ficar ATIVA, entrar nos selects de auditoria etc.) — usada pelo
 * schema de cadastro individual (`cadastro.schema.js`), pelo service
 * (`lojaService.js`) e pela importação em massa (`validadorLinhasLoja.js`).
 * Nunca lança: cada consumidor decide o que fazer com os campos faltantes
 * (issue de Zod, RegraNegocioError, linha ERRO na importação).
 *
 * Uma loja EM_IMPLANTACAO/INATIVA/ENCERRADA pode continuar incompleta — a
 * regra só é exigida de fato na hora de criar/manter uma loja ATIVA (ver
 * `lojaService.js`).
 */

// Cidade, CNPJ, Marca e Regional NÃO são obrigatórios (decisão de 20/10/2026).
// Informados, continuam validados: CNPJ com dígitos verificadores e único; Marca e
// Regional que existam no cadastro; Cidade com até 100 caracteres.
// Consequência a lembrar: uma loja sem Regional não é alcançada por usuário com
// vínculo REGIONAL (RN-35) — só por escopo global, pelo vínculo à própria loja ou
// como participante da auditoria.
// Responsável da loja = NOME do líder (`lider_responsavel`, texto livre;
// decisão de 22/10/2026 — antes era um usuário do sistema). Deixou de ser obrigatório
// em 01/12/2026: loja nova (pela tela ou pela planilha) pode ficar sem ele.
export const CAMPOS_OBRIGATORIOS_LOJA = Object.freeze([
  'codigo_loja',
  'nome_loja',
  'estado',
]);

/** @returns {string[]} os campos obrigatórios ausentes/vazios/inválidos, nunca duplicados. */
export function camposFaltantes(loja) {
  const faltando = [];
  for (const campo of CAMPOS_OBRIGATORIOS_LOJA) {
    const valor = loja[campo];
    if (valor === null || valor === undefined || valor === '') faltando.push(campo);
  }
  // UF presente mas fora da lista real de UFs conta como ausente para fins de completude.
  if (loja.estado && !ufValida(loja.estado) && !faltando.includes('estado')) {
    faltando.push('estado');
  }
  return faltando;
}

export function lojaCompleta(loja) {
  return camposFaltantes(loja).length === 0;
}

export default { CAMPOS_OBRIGATORIOS_LOJA, camposFaltantes, lojaCompleta };
