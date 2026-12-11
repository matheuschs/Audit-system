import desempenhoRepo from '../../repositories/desempenho.repository.js';
import equipeService from './equipeService.js';
import jornadaService from './jornadaService.js';
import organizacaoService from './organizacaoService.js';
import { agregarResumo } from './desempenhoService.js';
import { resolverPeriodo, periodoAnterior } from '../calculo/periodo.js';
import {
  MINIMO_AUDITORIAS, PERFIL_AUDITOR, PERFIL_GESTOR, SELOS, avaliar, media, motivoDe,
} from '../calculo/avaliacaoDesempenho.js';

/**
 * Avaliação de desempenho de auditores e gestores de auditoria (Admin/Diretoria, 01/12/2026).
 *
 * Alimenta a aba "Equipes": uma lista única de pessoas, cada uma com nota 0–100, selo, o
 * motivo em uma frase, os critérios e a evolução nos últimos 6 períodos. As regras da nota
 * estão em `calculo/avaliacaoDesempenho.js`; aqui só se juntam os dados.
 *
 * Reaproveita as mesmas leituras de "Meu Desempenho" (`participacoesDoEscopo`,
 * `agregarResumo`): o número de produtividade e acuracidade que a pessoa vê de si mesma é o
 * que entra na nota dela.
 *
 * O GRUPO de comparação é o conjunto de pessoas do mesmo perfil que a janela alcança: a
 * "média do grupo" de cada período é calculada só entre quem tem o mínimo de auditorias.
 */

const JANELAS = 6; // o período escolhido + 5 anteriores, para a evolução da nota
const dia = (data) => (data instanceof Date ? data.toISOString().slice(0, 10) : String(data).slice(0, 10));
const numero = (v) => (v === null || v === undefined ? null : Number(v));
const pct = (parte, todo) => (todo > 0 ? (parte / todo) * 100 : null);

function maisFrequente(valores) {
  const contagem = new Map();
  for (const v of valores.filter(Boolean)) contagem.set(v, (contagem.get(v) ?? 0) + 1);
  return [...contagem.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'))[0]?.[0] ?? null;
}

function agruparPorAuditor(linhas) {
  const mapa = new Map();
  for (const linha of linhas) {
    const id = Number(linha.usuario_id);
    if (!mapa.has(id)) mapa.set(id, { nome: linha.usuario_nome, linhas: [] });
    mapa.get(id).linhas.push(linha);
  }
  return mapa;
}

/** Valores crus dos critérios de um auditor, a partir das linhas dele no período. */
function valoresDoAuditor(linhas, recontagemPorAuditoria) {
  const resumo = agregarResumo(linhas);

  const concluidasComInicio = linhas.filter((l) => l.status === 'FINALIZADA' && l.iniciada_em);
  const noPrazo = concluidasComInicio.filter((l) => dia(l.iniciada_em) <= dia(l.data_prevista)).length;

  let skus = 0;
  let recontados = 0;
  for (const l of linhas) {
    if (!l.total_skus) continue;
    skus += Number(l.total_skus);
    recontados += recontagemPorAuditoria.get(Number(l.id)) ?? 0;
  }

  return {
    produtividade: resumo.produtividade.itens_por_hora,
    acuracidade: resumo.nao_conformidades.acuracidade_sku_media,
    recontagens: pct(recontados, skus),
    constancia: pct(noPrazo, concluidasComInicio.length + resumo.auditorias.atrasadas),
  };
}

/** Todos os auditores e gestores avaliados numa janela de tempo. */
async function avaliarJanela(principal, gestores, janela) {
  const escopo = equipeService.escopoDoGestor(principal);
  const [linhas, linhasGestores] = await Promise.all([
    desempenhoRepo.participacoesDoEscopo(escopo, janela),
    desempenhoRepo.avaliacaoPorGestor(gestores.map((g) => g.id), janela),
  ]);

  const recontagens = await desempenhoRepo.recontagensPorAuditoria([...new Set(linhas.map((l) => Number(l.id)))]);
  const recontagemPorAuditoria = new Map(recontagens.map((r) => [Number(r.auditoria_id), Number(r.itens_recontados)]));

  // --- auditores -------------------------------------------------------------
  const brutosAuditores = [...agruparPorAuditor(linhas).entries()].map(([id, dados]) => ({
    id,
    nome: dados.nome,
    perfil: PERFIL_AUDITOR,
    regional: maisFrequente(dados.linhas.map((l) => l.regional_nome)),
    auditorias: dados.linhas.length,
    finalizadas: dados.linhas.filter((l) => l.status === 'FINALIZADA').length,
    valores: valoresDoAuditor(dados.linhas, recontagemPorAuditoria),
  }));
  const avaliadosAuditores = brutosAuditores.filter((p) => p.finalizadas >= MINIMO_AUDITORIAS);
  const refsAuditor = {};
  for (const chave of ['produtividade', 'acuracidade', 'recontagens', 'constancia']) {
    refsAuditor[chave] = media(avaliadosAuditores.map((p) => p.valores[chave]));
  }
  const auditores = brutosAuditores.map((p) => ({ ...p, ...avaliar({ ...p, referencias: refsAuditor }) }));
  const notaPorAuditor = new Map(auditores.filter((p) => p.nota !== null).map((p) => [p.id, p.nota]));

  // --- gestores --------------------------------------------------------------
  const nomePorGestor = new Map(gestores.map((g) => [Number(g.id), g.nome]));
  const brutosGestores = linhasGestores.map((r) => {
    const comInicio = Number(r.concluidas_com_inicio);
    const auditorias = Number(r.auditorias);
    return {
      id: Number(r.gestor_id),
      nome: nomePorGestor.get(Number(r.gestor_id)),
      perfil: PERFIL_GESTOR,
      regional: r.regional_nome ?? null,
      auditorias,
      finalizadas: Number(r.finalizadas),
      valores: {
        cobertura: pct(Number(r.concluidas_no_prazo), comInicio + Number(r.atrasadas)),
        ciclo: numero(r.ciclo_medio_dias),
        resultado: numero(r.acuracidade_media),
        equipe: media((r.auditor_ids ?? []).map((id) => notaPorAuditor.get(Number(id)) ?? null)),
      },
    };
  });
  const avaliadosGestores = brutosGestores.filter((p) => p.finalizadas >= MINIMO_AUDITORIAS);
  const refsGestor = {};
  for (const chave of ['cobertura', 'ciclo', 'resultado', 'equipe']) {
    refsGestor[chave] = media(avaliadosGestores.map((p) => p.valores[chave]));
  }
  const gestoresAvaliados = brutosGestores.map((p) => ({ ...p, ...avaliar({ ...p, referencias: refsGestor }) }));

  return [...auditores, ...gestoresAvaliados];
}

const chave = (p) => `${p.perfil}:${p.id}`;

/**
 * Lista de pessoas avaliadas no período, com a variação contra o período anterior e a
 * evolução da nota nos últimos `JANELAS` períodos de mesma duração.
 */
export async function listarPessoas(principal, filtros = {}) {
  const periodo = resolverPeriodo(filtros.periodo ?? '30d', filtros);
  const gestores = await organizacaoService.listarGestores(principal);

  await jornadaService.garantirCalculo({ limite: 30 });

  const janelas = [periodo];
  for (let i = 1; i < JANELAS; i += 1) janelas.unshift(periodoAnterior(janelas[0]));

  // Em sequência para não ocupar o pool com 6 janelas × várias consultas de uma vez.
  const porJanela = [];
  for (const janela of janelas) {
    // eslint-disable-next-line no-await-in-loop
    porJanela.push(await avaliarJanela(principal, gestores, janela));
  }
  const atual = porJanela[porJanela.length - 1];
  const notaNaJanela = porJanela.map((lista) => new Map(lista.map((p) => [chave(p), p.nota])));

  // Quem não teve nenhuma auditoria no período não tem o que avaliar: fica fora da lista.
  const pessoas = atual.filter((p) => p.auditorias > 0).map((p) => {
    const historico = notaNaJanela.map((m) => m.get(chave(p)) ?? null);
    const anterior = historico[historico.length - 2];
    return {
      id: String(p.id),
      nome: p.nome,
      perfil: p.perfil,
      regional: p.regional,
      auditorias: p.auditorias,
      nota: p.nota,
      selo: p.selo,
      variacao: p.nota !== null && anterior !== null ? p.nota - anterior : null,
      historico,
      motivo: motivoDe(p),
      criterios: p.criterios.map((c) => ({
        chave: c.chave, nome: c.nome, peso: c.peso, ajuda: c.ajuda,
        valor_texto: c.valor_texto, referencia_texto: c.referencia_texto, nota: c.nota, selo: c.selo,
      })),
    };
  });

  return {
    periodo: { tipo: filtros.periodo ?? '30d', inicio: periodo.inicio, fim: periodo.fim },
    minimo_auditorias: MINIMO_AUDITORIAS,
    selos: SELOS.map(({ chave: c, rotulo, minimo }) => ({ chave: c, rotulo, minimo })),
    pessoas,
  };
}

export default { listarPessoas };
