/**
 * Resolve texto livre de planilha contra um cadastro real (Regional, Marca,
 * Loja, Unidade...), sem nunca adivinhar. Extraído de
 * `usuario/importacao/validadorLinhas.js` (onde nasceu resolvendo Regional e
 * Loja a partir do texto digitado na planilha de usuários) porque o mesmo
 * problema se repete identico na importação de Lojas (resolver Regional e
 * Marca por texto) — é lógica pura, sem efeito colateral, então a extração é
 * segura; a UI de upload/stepper desses fluxos continua duplicada de
 * propósito (ver comentário em `LojasImportarPage.js`).
 */

/**
 * Casa um texto livre contra uma lista de registros, tentando cada campo
 * candidato (código primeiro, depois nome). Nunca escolhe por adivinhação:
 * mais de um resultado é AMBÍGUO, não "o primeiro que achar".
 *
 * @param {string} texto texto digitado na planilha
 * @param {Array<object>} registros cadastro real a resolver contra
 * @param {(registro: object) => Array<string>} camposCandidatos primeiro
 *   item é o código (decide sozinho mesmo se o nome de outro bater por
 *   coincidência); os demais são nomes/sinônimos.
 * @returns {object|'AMBIGUO'|null} o registro casado, 'AMBIGUO' se mais de
 *   um bateu, ou null se nenhum bateu.
 */
export function casarUnico(texto, registros, camposCandidatos) {
  const normalizado = normalizarComparavel(texto);

  // Prioridade 1: código exato (mais específico, decide sozinho mesmo se o
  // nome de outro registro também bater por coincidência).
  const porCodigo = registros.filter((r) => normalizarComparavel(camposCandidatos(r)[0]) === normalizado);
  if (porCodigo.length === 1) return porCodigo[0];
  if (porCodigo.length > 1) return 'AMBIGUO';

  // Prioridade 2: qualquer nome candidato, exato.
  const porNome = registros.filter((r) =>
    camposCandidatos(r).slice(1).some((c) => c && normalizarComparavel(c) === normalizado));
  if (porNome.length === 1) return porNome[0];
  if (porNome.length > 1) return 'AMBIGUO';

  return null;
}

export function normalizarComparavel(valor) {
  return String(valor ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();
}

export default { casarUnico, normalizarComparavel };
