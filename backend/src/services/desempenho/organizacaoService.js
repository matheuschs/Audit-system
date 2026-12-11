import desempenhoRepo from '../../repositories/desempenho.repository.js';
import permissaoService from '../auth/permissaoService.js';
import { NaoEncontradoError } from '../../errors/AppError.js';
import equipeService from './equipeService.js';
import { resolverPeriodo } from '../calculo/periodo.js';

/**
 * Navegação organizacional (Diretoria/Admin): Gestor de Auditoria → Equipe →
 * Auditor → Desempenho. Correção de hierarquia de acesso — não é uma tela de
 * negócio nova, é a MESMA leitura de sempre (`equipeService.montarResumoEquipe`,
 * `equipeService.resumoDoAuditor`), só alcançável por quem PRECISA navegar
 * por qualquer gestor/equipe da rede, não só a própria (por isso a permissão
 * separada `desempenho.organizacao_visualizar` — ver `constants.js`).
 *
 * Não existe uma tabela "gestor → equipe → auditor" no sistema. As três
 * funções abaixo derivam essa hierarquia do que já existe:
 *   · "Gestores" = quem tem o vínculo GESTOR_AUDITORIA em `usuarios_perfis`.
 *   · "Equipes de um gestor" = os vínculos REGIONAL/LOJA DELE MESMO (uma
 *     regional geral tag no vínculo GLOBAL vira "todas as regionais").
 *   · "Auditores da equipe" = `equipeService.montarResumoEquipe`, sobre o
 *     escopo fixo daquela regional/loja — a MESMA leitura de sempre.
 *
 * 404 (nunca 403) quando o alvo existe mas está fora do alcance de quem
 * pergunta — mesmo critério já usado em `equipeService.garantirAuditorNoEscopo`:
 * confirmar a existência já seria informação indevida para quem está fora.
 */

/**
 * `periodo` é opcional e só afeta `metricas.no_prazo` (auditorias já
 * finalizadas) — "auditores"/"em_andamento"/"atrasadas" são sempre o estado
 * ATUAL da fila (ver `desempenho.repository.metricasPorGestor`), nunca
 * recortados. Omitido (como fazem as checagens internas de existência, que
 * não precisam do custo de calcular métricas), `metricas` vem `null`.
 */
export async function listarGestores(principal, { periodo } = {}) {
  const escopo = permissaoService.resolverEscopo(principal);
  const gestores = await desempenhoRepo.gestoresVisiveis(escopo);
  if (!periodo || !gestores.length) return gestores.map((g) => ({ ...g, metricas: null }));

  const { inicio, fim } = resolverPeriodo(periodo);
  const metricasPorId = await desempenhoRepo.metricasPorGestor(
    gestores.map((g) => g.id),
    { inicio, fim },
  );
  return gestores.map((g) => ({
    ...g,
    metricas: metricasPorId.get(String(g.id)) ?? null,
  }));
}

async function garantirGestorVisivel(principal, gestorId) {
  const gestores = await listarGestores(principal);
  const gestor = gestores.find((g) => Number(g.id) === Number(gestorId));
  if (!gestor) throw new NaoEncontradoError('Gestor de Auditoria');
  return gestor;
}

/** `gestor` vai junto (não só `equipes`) para a tela identificar de quem são as equipes sem uma segunda consulta. */
export async function listarEquipes(principal, gestorId) {
  const gestor = await garantirGestorVisivel(principal, gestorId);
  const equipes = await desempenhoRepo.equipesDoGestor(gestorId);
  return { gestor, equipes };
}

async function garantirEquipeDoGestor(principal, gestorId, tipo, equipeId) {
  const { equipes } = await listarEquipes(principal, gestorId);
  const equipe = equipes.find((e) => e.tipo === tipo && Number(e.id) === Number(equipeId));
  if (!equipe) throw new NaoEncontradoError('Equipe');
  return equipe;
}

/** Escopo fixo de UMA regional/loja específica, no mesmo formato `{sql, parametros}` de `filtroEscopoSql`. */
function escopoDaEquipe(tipo, equipeId) {
  if (tipo === 'GESTOR') return equipeService.escopoAuditoriasDoGestor(equipeId, 1);
  return tipo === 'REGIONAL'
    ? { sql: 'l.regional_id = $1::bigint', parametros: [Number(equipeId)] }
    : { sql: 'a.loja_id = $1::bigint', parametros: [Number(equipeId)] };
}

/**
 * Combina o escopo fixo da equipe com o escopo do PRÓPRIO viewer via AND —
 * defesa em profundidade: mesmo que `garantirEquipeDoGestor` já confirme que
 * a equipe pertence a um gestor alcançável, a consulta final nunca devolve
 * uma linha fora do escopo de quem pergunta (hoje sempre GLOBAL para
 * Diretoria/Admin, mas a composição vale para um escopo mais estreito no
 * futuro sem precisar reescrever nada aqui).
 */
function combinarComEscopoDoViewer(escopoFixo, escopoViewer) {
  if (escopoViewer.sql === 'TRUE') return escopoFixo;
  if (escopoViewer.sql === 'FALSE') return { sql: 'FALSE', parametros: [] };

  const deslocamento = escopoFixo.parametros.length;
  const sqlViewerReindexado = escopoViewer.sql.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + deslocamento}`);
  return {
    sql: `(${escopoFixo.sql} AND ${sqlViewerReindexado})`,
    parametros: [...escopoFixo.parametros, ...escopoViewer.parametros],
  };
}

export async function resumoDaEquipe(principal, gestorId, tipo, equipeId, filtros = {}) {
  await garantirEquipeDoGestor(principal, gestorId, tipo, equipeId);
  const escopo = combinarComEscopoDoViewer(
    escopoDaEquipe(tipo, equipeId),
    equipeService.escopoDoGestor(principal),
  );
  return equipeService.montarResumoEquipe(escopo, filtros);
}

/**
 * Um resumo por gestor visível — os MESMOS agregados da tela da equipe dele
 * (`montarResumoEquipe` com o mesmo escopo e o mesmo período), para o card da
 * Central e a tela Equipes nunca mostrarem números diferentes. Uma consulta
 * por gestor: a rede tem poucos gestores de auditoria.
 */
export async function resumoPorGestor(principal, filtros = {}) {
  const gestores = await listarGestores(principal);
  const escopoViewer = equipeService.escopoDoGestor(principal);
  const resumos = [];
  for (const gestor of gestores) {
    const escopo = combinarComEscopoDoViewer(escopoDaEquipe('GESTOR', gestor.id), escopoViewer);
    // eslint-disable-next-line no-await-in-loop
    const { agregados } = await equipeService.montarResumoEquipe(escopo, filtros);
    resumos.push({ id: String(gestor.id), nome: gestor.nome, ...agregados });
  }
  return resumos;
}

export default { listarGestores, listarEquipes, resumoDaEquipe, resumoPorGestor };
