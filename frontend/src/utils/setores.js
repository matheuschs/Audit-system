/**
 * Regra de sequência da Contagem por Setores.
 *
 * Setor N+1 só libera depois que o setor N está CONCLUIDA — mas a regra fica
 * isolada aqui (não espalhada em cada tela) porque o pedido de negócio já
 * avisa que pode virar parametrizável por auditoria no futuro. `setores`
 * precisa já vir ordenado por `ordem`.
 */
export function podeIniciarSetor(setores, index, { exigirSequencia = true } = {}) {
  if (!exigirSequencia || index === 0) return true;
  return setores[index - 1]?.status === 'CONCLUIDA';
}

/** Índice do setor "atual": o primeiro EM_CONTAGEM, senão o primeiro PENDENTE liberado. */
export function indiceSetorAtual(setores) {
  const emContagem = setores.findIndex((s) => s.status === 'EM_CONTAGEM');
  if (emContagem !== -1) return emContagem;
  return setores.findIndex((s, i) => s.status === 'PENDENTE' && podeIniciarSetor(setores, i));
}

export function todosSetoresConcluidos(setores) {
  return setores.length > 0 && setores.every((s) => s.status === 'CONCLUIDA');
}

/**
 * O setor tem um nome só (24/11/2026): livre, com qualquer caractere e sem limite de tamanho,
 * mostrado exatamente como foi digitado. Caixa leva "Caixa " na frente. Rack e linha separados
 * eram de antes (a migration 060 os juntou ao nome); se algum ainda vier da API, é anexado.
 */
export function rotuloSetor(setor) {
  if (!setor) return '';
  const nome = String(setor.nome ?? '').trim();
  if (setor.tipo === 'CAIXA') return `Caixa ${nome}`;
  const comRack = setor.rack ? `Rack ${setor.rack} · ${nome}` : nome;
  return setor.linha ? `${comRack} · Linha ${setor.linha}` : comRack;
}

/**
 * Nome do PRÓXIMO setor ou caixa a partir do atual (23/11/2026, letra em 01/12/2026).
 *
 * 1) Termina numa LETRA isolada e há número antes: avança a LETRA e mantém o resto, na mesma caixa
 *    ("1A" → "1B", "Corredor 3c" → "Corredor 3d", "Rack 2 - B" → "Rack 2 - C"). Depois do Z não há
 *    sugestão (`null`): a pessoa digita o nome. "Isolada" quer dizer que o caractere antes dela não
 *    é letra — assim "Caixa 12 azul" (termina em "l", depois de "u") não conta como letra.
 * 2) Senão, acha o número escrito no nome e soma 1, mantendo o resto igual. Não precisa estar no
 *    fim: "estoque fechado 188" vira "estoque fechado 189" e "Caixa 12 azul" vira "Caixa 13 azul".
 *    Com mais de um número, aumenta o ÚLTIMO. Zeros à esquerda são mantidos ("CX-009" → "CX-010").
 *
 * Sem número no nome, devolve `null`: não há o que aumentar, e quem conta cria a caixa digitando o
 * nome. Uma letra sozinha sem número antes ("Estoque A") também não gera sugestão.
 */
export function proximoNome(nome) {
  const texto = String(nome ?? '').trim();

  const ultimo = texto.at(-1);
  const antes = texto.at(-2);
  const letraIsolada = /^[A-Za-z]$/.test(ultimo ?? '') && !(antes && /\p{L}/u.test(antes));
  if (letraIsolada && /\d/.test(texto.slice(0, -1))) {
    if (ultimo === 'Z' || ultimo === 'z') return null;
    return texto.slice(0, -1) + String.fromCharCode(ultimo.charCodeAt(0) + 1);
  }

  const numeros = [...texto.matchAll(/\d+/g)];
  if (!numeros.length) return null;
  const ultimoNumero = numeros.at(-1);
  const digitos = ultimoNumero[0];
  const novo = String(BigInt(digitos) + 1n).padStart(digitos.length, '0');
  return texto.slice(0, ultimoNumero.index) + novo + texto.slice(ultimoNumero.index + digitos.length);
}

/** Mesmo nome? Compara sem diferenciar maiúsculas, acentos nem espaços repetidos (como o servidor). */
export function mesmaCaixa(a, b) {
  const normal = (t) => String(t ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
    .normalize('NFD').replace(/\p{Diacritic}/gu, '');
  return normal(a) === normal(b);
}

/** Só a loja VD divide o espaço em racks; as demais seguem com coluna e linha. */
export const ehLojaVD = (canal) => String(canal ?? '').toUpperCase() === 'VD';

/** Status da auditoria em que setores ainda podem ser criados, editados e removidos. */
export const STATUS_SETORES_EDITAVEIS = [
  'RASCUNHO', 'AGENDADA', 'PREPARANDO', 'EM_CONTAGEM',
  'CONTAGEM_FINALIZADA', 'EM_RECONTAGEM', 'EM_ANALISE',
];

export default {
  podeIniciarSetor, indiceSetorAtual, todosSetoresConcluidos, rotuloSetor, ehLojaVD, STATUS_SETORES_EDITAVEIS,
  proximoNome, mesmaCaixa,
};
