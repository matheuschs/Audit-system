import desempenhoRepo from '../../repositories/desempenho.repository.js';
import usuarioRepo from '../../repositories/usuario.repository.js';
import jornadaService from './jornadaService.js';
import permissaoService from '../auth/permissaoService.js';
import { PERFIS } from '../../config/constants.js';
import { NaoEncontradoError } from '../../errors/AppError.js';
import { resolverPeriodo } from '../calculo/periodo.js';
import { calcularRanking } from '../calculo/ranking.js';
import { agregarResumo, agregarQualidade, montarResumo } from './desempenhoService.js';

/**
 * Dashboard do Gestor — visão de equipe e ranking (Fase 9, seções 29 e 31).
 *
 * Separado de `desempenhoService.js` só por tamanho de arquivo — reaproveita
 * `agregarResumo`/`agregarQualidade` de lá, as MESMAS funções puras que "Meu
 * Desempenho" usa, para que o gestor nunca veja um número calculado por uma
 * segunda fórmula divergente.
 */

/**
 * O recorte da equipe depende do USUÁRIO (e não só do alcance de lojas)? Vale
 * para o Gestor de Auditoria que não é Admin: ele só vê as auditorias em que é
 * o gestor. Quem monta chave de cache de algo derivado de `escopoDoGestor`
 * precisa incluir o id do usuário quando isto é verdadeiro.
 */
export function recortePessoalDoGestor(principal) {
  return !permissaoService.ehAdmin(principal)
    && permissaoService.temPerfil(principal, PERFIS.GESTOR_AUDITORIA);
}

/**
 * O fragmento `{sql, parametros}` do escopo do PRINCIPAL — exportada (não só
 * usada aqui dentro) porque `organizacaoService.js` combina este MESMO
 * fragmento com o de uma equipe específica, para que uma Diretoria com
 * escopo regional (hipotético — hoje é sempre GLOBAL) nunca alcance uma
 * equipe fora do próprio escopo mesmo sabendo o id certo.
 */
export function escopoDoGestor(principal) {
  const escopo = permissaoService.filtroEscopoSql(principal, {
    colunaLoja: 'a.loja_id',
    colunaRegional: 'l.regional_id',
    proximoIndice: 1,
  });
  // A equipe do Gestor de Auditoria é quem ELE escalou: os auditores das
  // auditorias em que ele é o gestor (quem agenda entra como GESTOR na
  // criação). Sem isso, gestores com o mesmo alcance viam a mesma "equipe".
  // ADMIN e os demais perfis seguem pelo alcance de lojas (RN-35).
  if (recortePessoalDoGestor(principal)) {
    const proprias = escopoAuditoriasDoGestor(principal.sub, escopo.parametros.length + 1);
    return {
      sql: `(${escopo.sql} AND ${proprias.sql})`,
      parametros: [...escopo.parametros, ...proprias.parametros],
    };
  }
  return escopo;
}

/**
 * Fragmento `{sql, parametros}` (mesmo formato de `filtroEscopoSql`) que
 * restringe às auditorias em que `gestorId` é participante ativo com papel
 * GESTOR. `indice` é o número do primeiro placeholder livre.
 */
export function escopoAuditoriasDoGestor(gestorId, indice = 1) {
  return {
    sql: `a.id IN (SELECT gp.auditoria_id FROM auditoria_participantes gp
                    WHERE gp.usuario_id = $${indice}::bigint AND gp.papel = 'GESTOR' AND gp.ativo)`,
    parametros: [Number(gestorId)],
  };
}

/**
 * O gestor alcança este auditor? ADMIN (escopo global) sempre alcança; os
 * demais só quando o auditor participou de uma auditoria numa loja dentro
 * do próprio escopo (RN-35) — não existe vínculo direto "gestor responsável
 * por auditor X" no sistema, então a mesma noção de escopo por loja/regional
 * que já governa tudo o mais é reaproveitada, não inventada uma segunda
 * hierarquia.
 */
export async function garantirAuditorNoEscopo(principal, auditorId) {
  if (permissaoService.ehAdmin(principal)) return;

  const escopo = escopoDoGestor(principal);
  const alcanca = await desempenhoRepo.auditorNoEscopo(auditorId, escopo);
  if (!alcanca) throw new NaoEncontradoError('Auditor');
}

/**
 * O perfil de UM auditor, para quem gerencia a equipe (seção 32).
 *
 * Autorização em duas camadas, nenhuma delas opcional:
 *  1. a rota exige `desempenho.equipe_visualizar` (perfil AUDITOR não tem);
 *  2. `garantirAuditorNoEscopo` confirma que o ALVO é alcançável por este
 *     gestor (RN-35) — sem isso, a permissão sozinha deixaria um Gestor de
 *     Auditoria regional ler o perfil de um auditor de outra regional só
 *     por saber o id dele.
 *
 * 404 — não 403 — quando o alvo existe mas está fora do escopo: mesmo
 * critério de `historicoConformidadeService.lojaVisivel`, confirmar que a
 * pessoa existe já seria informação indevida para quem está fora do alcance.
 *
 * Reaproveita `montarResumo` inteiro — o gestor vê exatamente o que o
 * auditor veria de si mesmo, nunca uma segunda fórmula. `usuario_nome`/
 * `usuario_id` são acrescentados por cima só para a tela do gestor
 * identificar de quem é o perfil — "Meu Desempenho" não precisa disso, a
 * pessoa já sabe quem é.
 */
export async function resumoDoAuditor(principal, auditorId, filtros = {}) {
  await garantirAuditorNoEscopo(principal, auditorId);
  const [usuario, resumo] = await Promise.all([
    usuarioRepo.buscarPorId(auditorId),
    montarResumo(Number(auditorId), filtros),
  ]);
  if (!usuario) throw new NaoEncontradoError('Auditor');
  return { ...resumo, usuario_id: Number(auditorId), usuario_nome: usuario.nome };
}

/**
 * Resumo agregado de UMA equipe (qualquer fragmento `{sql, parametros}` de
 * escopo), com ranking — o núcleo de `resumoEquipe`, extraído para que a
 * navegação organizacional da Diretoria/Admin (`organizacaoService.js`)
 * monte o resumo de uma equipe de OUTRO gestor sem duplicar esta função:
 * mesma fórmula, sempre, não importa de quem é a equipe nem quem está
 * olhando.
 *
 * Uma consulta só (`participacoesDoEscopo`) traz as participações de TODOS
 * os auditores do escopo no período; o agrupamento por `usuario_id` e o
 * cálculo de cada resumo acontecem em memória — buscar auditor por auditor
 * seria N+1 sobre a mesma tabela que "Meu Desempenho" já lê de uma vez.
 *
 * Não passa pelo mesmo backfill de jornada por usuário de `meuResumo`
 * (`jornadaService.garantirCalculo({ usuarioId, ... })` rodaria uma vez por
 * auditor, N chamadas): aqui roda UMA vez, sem filtro de usuário, cobrindo
 * até `limite` auditorias pendentes de qualquer um. Uma equipe muito grande
 * com muito histórico não recalculado pode levar mais de uma abertura da
 * tela para colocar tudo em dia — aceitável, porque o gestor abre esta tela
 * com frequência, ao contrário de "Meu Desempenho" que precisa responder na
 * hora para uma pessoa só.
 */
export async function montarResumoEquipe(escopo, filtros = {}) {
  const periodo = resolverPeriodo(filtros.periodo ?? '30d', filtros);

  await jornadaService.garantirCalculo({ limite: 30 });

  const [linhas, evidencias] = await Promise.all([
    desempenhoRepo.participacoesDoEscopo(escopo, periodo),
    desempenhoRepo.evidenciasDoEscopo(escopo, periodo),
  ]);

  const periodoResposta = { tipo: filtros.periodo ?? '30d', inicio: periodo.inicio, fim: periodo.fim };
  if (!linhas.length) {
    return { periodo: periodoResposta, auditores: [], agregados: { total_auditores: 0 } };
  }

  const { porUsuario, evidenciasPorUsuario } = agruparPorUsuario(linhas, evidencias);

  const todasAuditoriaIds = [...new Set(linhas.map((l) => Number(l.id)))];
  const lojaIds = [...new Set(linhas.map((l) => Number(l.loja_id)))];
  const [aprovacoesRows, reaberturasRows, medianaSkusRows] = await Promise.all([
    desempenhoRepo.aprovacoesDasAuditorias(todasAuditoriaIds),
    desempenhoRepo.reaberturasDasAuditorias(todasAuditoriaIds),
    desempenhoRepo.medianaSkusPorLoja(lojaIds),
  ]);
  const { aprovacoesPorAuditoria, reaberturasPorAuditoria } =
    agruparDecisoes(aprovacoesRows, reaberturasRows);
  // Mesma mediana por loja para toda a equipe (Fase 9, complexidade) — é uma
  // propriedade da LOJA, não do auditor, então uma consulta batendo em todas
  // as lojas do escopo de uma vez, igual ao resto desta função.
  const medianasPorLoja = new Map(
    medianaSkusRows.map((r) => [Number(r.loja_id), { amostras: Number(r.amostras), mediana: Number(r.mediana) }]),
  );

  const resumosPorAuditor = [...porUsuario.entries()].map(([usuarioId, dados]) => {
    const resumoBase = agregarResumo(dados.linhas, new Date(), medianasPorLoja);
    const qualidade = agregarQualidade({
      auditoriaIds: dados.linhas.map((l) => Number(l.id)),
      linhasEvidencias: evidenciasPorUsuario.get(usuarioId) ?? [],
      aprovacoesPorAuditoria,
      reaberturasPorAuditoria,
      acuracidadeSkuMedia: resumoBase.nao_conformidades.acuracidade_sku_media,
    });
    return { usuario_id: usuarioId, usuario_nome: dados.nome, resumo: { ...resumoBase, ...qualidade } };
  });

  return {
    periodo: periodoResposta,
    auditores: calcularRanking(resumosPorAuditor),
    agregados: agregarEquipe(resumosPorAuditor),
  };
}

/** A equipe do PRÓPRIO gestor (seções 29 e 31) — `montarResumoEquipe` sobre o escopo dele. */
export async function resumoEquipe(principal, filtros = {}) {
  return montarResumoEquipe(escopoDoGestor(principal), filtros);
}

function agruparPorUsuario(linhas, evidencias) {
  const porUsuario = new Map();
  for (const linha of linhas) {
    const id = Number(linha.usuario_id);
    if (!porUsuario.has(id)) porUsuario.set(id, { nome: linha.usuario_nome, linhas: [] });
    porUsuario.get(id).linhas.push(linha);
  }

  const evidenciasPorUsuario = new Map();
  for (const ev of evidencias) {
    const id = Number(ev.enviado_por);
    if (!evidenciasPorUsuario.has(id)) evidenciasPorUsuario.set(id, []);
    evidenciasPorUsuario.get(id).push(ev);
  }

  return { porUsuario, evidenciasPorUsuario };
}

function agruparDecisoes(aprovacoesRows, reaberturasRows) {
  const aprovacoesPorAuditoria = new Map();
  for (const linha of aprovacoesRows) {
    const id = Number(linha.auditoria_id);
    if (!aprovacoesPorAuditoria.has(id)) aprovacoesPorAuditoria.set(id, []);
    aprovacoesPorAuditoria.get(id).push(linha);
  }
  const reaberturasPorAuditoria = new Map(
    reaberturasRows.map((r) => [Number(r.auditoria_id), Number(r.total)]),
  );
  return { aprovacoesPorAuditoria, reaberturasPorAuditoria };
}

/** Agregados da equipe: soma/média simples sobre o que cada auditor já calculou. */
function agregarEquipe(resumosPorAuditor) {
  const totalAuditorias = resumosPorAuditor.reduce((s, a) => s + a.resumo.auditorias.total, 0);
  const totalAtrasadas = resumosPorAuditor.reduce((s, a) => s + a.resumo.auditorias.atrasadas, 0);
  const qualidades = resumosPorAuditor.map((a) => a.resumo.qualidade).filter((v) => v !== null);

  return {
    total_auditores: resumosPorAuditor.length,
    total_auditorias: totalAuditorias,
    total_atrasadas: totalAtrasadas,
    qualidade_media: qualidades.length
      ? qualidades.reduce((a, b) => a + b, 0) / qualidades.length
      : null,
  };
}

export default {
  garantirAuditorNoEscopo, resumoDoAuditor, resumoEquipe, montarResumoEquipe, escopoDoGestor,
  escopoAuditoriasDoGestor, recortePessoalDoGestor,
};
