/**
 * Papéis da equipe de uma auditoria — fonte única de rótulo e ordem de
 * exibição (card da página, drawer "Ver/Gerenciar equipe" e o select do
 * modal de adicionar). A mesma ordem vem do backend (`listarParticipantes`).
 */
export const PAPEIS = Object.freeze([
  { valor: 'GESTOR', rotulo: 'Gestor', plural: 'Gestores' },
  { valor: 'RESPONSAVEL_LOJA', rotulo: 'Responsável da loja', plural: 'Responsáveis da loja' },
  { valor: 'AUDITOR', rotulo: 'Auditor', plural: 'Auditores' },
  { valor: 'OBSERVADOR', rotulo: 'Observador', plural: 'Observadores' },
]);

const POR_VALOR = new Map(PAPEIS.map((p, i) => [p.valor, { ...p, ordem: i }]));

export function rotuloPapel(papel) {
  return POR_VALOR.get(papel)?.rotulo ?? papel;
}

/** Agrupa participantes na ordem dos papéis, por nome dentro do grupo.
 * Grupos vazios não aparecem; papel desconhecido vai para o fim. */
export function agruparPorPapel(participantes) {
  const grupos = new Map();
  for (const p of participantes) {
    if (!grupos.has(p.papel)) grupos.set(p.papel, []);
    grupos.get(p.papel).push(p);
  }
  return [...grupos.entries()]
    .sort(([a], [b]) => (POR_VALOR.get(a)?.ordem ?? 99) - (POR_VALOR.get(b)?.ordem ?? 99))
    .map(([papel, membros]) => ({
      papel,
      rotulo: rotuloPapel(papel),
      plural: POR_VALOR.get(papel)?.plural ?? papel,
      membros: membros.sort((a, b) => a.usuario.nome.localeCompare(b.usuario.nome, 'pt-BR')),
    }));
}

/** "1 gestor · 4 auditores" — resumo compacto para o card. */
export function resumoPorPapel(participantes) {
  return agruparPorPapel(participantes)
    .map((g) => `${g.membros.length} ${(g.membros.length === 1 ? g.rotulo : g.plural).toLowerCase()}`)
    .join(' · ');
}
