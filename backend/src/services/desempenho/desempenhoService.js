import desempenhoRepo from '../../repositories/desempenho.repository.js';
import jornadaRepo from '../../repositories/jornada.repository.js';
import jornadaService from './jornadaService.js';
import { resolverPeriodo, periodoAnterior } from '../calculo/periodo.js';
import { produtividade, aproveitamento } from '../calculo/jornada.js';
import { resumirEvidencias, resumirRevisoes, qualidadeGeral } from '../calculo/qualidade.js';
import { classificarComplexidade, NIVEIS_COMPLEXIDADE } from '../calculo/complexidade.js';
import metaService from './metaService.js';
import feedbackService from './feedbackService.js';
import { compararResumos, gerarInsights } from './insights.js';

/**
 * "Meu Desempenho" (Fase 9, seções 2-4, 8, 16-19, 24, 26). O dashboard do
 * Gestor (seções 29, 31, 32) mora em `equipeService.js`, que importa
 * `montarResumo`/`agregarResumo`/`agregarQualidade` daqui — nunca o inverso,
 * para não criar import circular.
 *
 * ## A regra de segurança que existe em UM lugar
 *
 * `meuResumo` nunca recebe um id de auditor como parâmetro — recebe
 * `principal` e lê `principal.sub`. Não há um segundo caminho, com outro
 * nome de campo, por onde um id de terceiro possa entrar. É a resposta direta
 * à seção 33: "nunca permitir acesso apenas alterando ?auditor_id=123" não é
 * uma validação a mais, é a ausência do parâmetro que tornaria isso possível.
 *
 * A visão de equipe e o perfil individual de outra pessoa vivem em
 * `equipeService.js` exatamente por serem uma exceção a essa regra — separar
 * os dois arquivos também separa visualmente "nunca aceita id de terceiro"
 * de "aceita id de terceiro, mas só depois de validar escopo".
 *
 * ## Honestidade nos números (seção 53)
 *
 * Qualidade, evidências, revisões, metas, feedback, complexidade e replay já
 * são reais — a Fase 9 fechou o último gap (complexidade, seção 20,
 * `calculo/complexidade.js`). `PENDENTE` continua existindo, vazio hoje, para
 * o dia em que surgir um indicador de verdade sem infraestrutura ainda: o
 * frontend já sabe renderizar "em construção" a partir dele, em vez de
 * inventar um cartão com dado que não existe.
 */

export const PENDENTE = Object.freeze([]);

function numeroOuNulo(v) {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function media(valores) {
  const validos = valores.filter((v) => v !== null && v !== undefined && Number.isFinite(v));
  if (!validos.length) return null;
  return validos.reduce((a, b) => a + b, 0) / validos.length;
}

const EM_ANDAMENTO = Object.freeze([
  'PREPARANDO', 'EM_CONTAGEM', 'EM_RECONTAGEM', 'CONTAGEM_FINALIZADA',
  'EM_ANALISE', 'AGUARDANDO_JUSTIFICATIVA', 'AGUARDANDO_APROVACAO',
]);

/**
 * Classifica a complexidade de UMA linha e acumula distribuição e
 * produtividade por nível (Fase 9). Extraída de `agregarResumo` só para
 * manter a complexidade ciclomática do laço principal baixa — a lógica em si
 * não é reaproveitada em nenhum outro lugar.
 */
function acumularComplexidade(linha, medianasPorLoja, acumulador) {
  const complexidade = classificarComplexidade(
    { totalSkus: numeroOuNulo(linha.total_skus), areas: numeroOuNulo(linha.areas), lojaId: linha.loja_id },
    medianasPorLoja,
  );
  if (!complexidade) return;

  acumulador.classificadas += 1;
  acumulador.distribuicao[complexidade.nivel] += 1;

  // Produtividade por nível só entra quando a sessão de jornada deste
  // usuário também existe — sem ela não há itens/tempo ativo para somar,
  // mesmo que a auditoria já esteja apurada.
  if (!linha.sessao_id) return;
  const porNivel = acumulador.produtividadePorNivel.get(complexidade.nivel);
  // Bipagens, não produtos distintos: bipar o mesmo produto duas vezes conta duas vezes (01/12/2026).
  porNivel.itens += Number(linha.scans ?? 0);
  porNivel.segundosAtivo += numeroOuNulo(linha.segundos_ativo) ?? 0;
  porNivel.auditorias += 1;
}

/** Fecha a agregação de complexidade em nível médio e produtividade por nível. */
function resumirComplexidade(acumulador) {
  const nivelMedio = acumulador.classificadas > 0
    ? NIVEIS_COMPLEXIDADE[Math.round(
      NIVEIS_COMPLEXIDADE.reduce((soma, nivel, indice) => soma + indice * acumulador.distribuicao[nivel], 0)
        / acumulador.classificadas,
    )]
    : null;

  // `itens_por_hora` pode vir `null` mesmo com sessão (tempo ativo zerado —
  // ex. um único evento, sem intervalo nenhum para medir): sem número real
  // para mostrar, o nível fica de fora, não aparece com `null` (honestidade,
  // seção 53, mesmo padrão de `produtividade.itens_por_hora` no resumo geral).
  const produtividadePorNivel = NIVEIS_COMPLEXIDADE
    .map((nivel) => {
      const porNivel = acumulador.produtividadePorNivel.get(nivel);
      if (!porNivel.auditorias) return null;
      const itensPorHora = produtividade(porNivel.itens, porNivel.segundosAtivo);
      return itensPorHora === null ? null : { nivel, auditorias: porNivel.auditorias, itens_por_hora: itensPorHora };
    })
    .filter(Boolean);

  return {
    classificadas: acumulador.classificadas,
    distribuicao: acumulador.distribuicao,
    nivel_medio: nivelMedio,
    produtividade_por_nivel: produtividadePorNivel,
  };
}

/**
 * Agrega as linhas de participação em indicadores.
 *
 * Função pura de propósito — testável sem banco, no mesmo espírito de
 * `conformidade.js`. `medianasPorLoja` (Fase 9, complexidade — opcional,
 * `null` fora de `montarResumo`) é o único dado externo que entra por
 * parâmetro em vez de ser lido da própria linha: são medianas HISTÓRICAS de
 * outras auditorias da mesma loja, não algo que pertença a uma auditoria
 * isolada, então não faz sentido vir dentro de `linha`.
 */
export function agregarResumo(linhas, hoje = new Date(), medianasPorLoja = null) {
  const hojeISO = hoje.toISOString().slice(0, 10);

  let concluidas = 0;
  let andamento = 0;
  let atrasadas = 0;
  let ncTotal = 0;
  let ncAtribuivel = 0; // só quando total_auditores = 1 — ver nota do repositório.
  let auditoriasComIndicador = 0;

  const temposTotal = [];
  const temposAtivo = [];
  const temposInativo = [];
  let somaAcuracidade = 0;
  let baseAcuracidade = 0;
  let itensAvaliados = 0;
  let scans = 0;
  let sessoesComTempo = 0;
  let versaoDesatualizada = 0;

  const acumuladorComplexidade = {
    classificadas: 0,
    distribuicao: { BAIXA: 0, MEDIA: 0, ALTA: 0 },
    produtividadePorNivel: new Map(
      NIVEIS_COMPLEXIDADE.map((nivel) => [nivel, { itens: 0, segundosAtivo: 0, auditorias: 0 }]),
    ),
  };

  for (const linha of linhas) {
    if (linha.status === 'FINALIZADA') concluidas += 1;
    else if (EM_ANDAMENTO.includes(linha.status)) andamento += 1;

    // `data_prevista` chega como string 'AAAA-MM-DD', não Date: a coluna é
    // DATE, e o driver está deliberadamente configurado para não convertê-la
    // (config/database.js) — um dia de calendário não tem fuso horário, e
    // parseá-lo para Date reintroduziria a ambiguidade que essa configuração
    // existe para evitar.
    if (
      linha.status !== 'FINALIZADA' && linha.status !== 'CANCELADA'
      && linha.data_prevista && linha.data_prevista < hojeISO
    ) {
      atrasadas += 1;
    }

    if (linha.sessao_id) {
      sessoesComTempo += 1;
      temposTotal.push(numeroOuNulo(linha.segundos_total));
      temposAtivo.push(numeroOuNulo(linha.segundos_ativo));
      temposInativo.push(numeroOuNulo(linha.segundos_inativo));
      itensAvaliados += Number(linha.produtos_distintos ?? 0);
      scans += Number(linha.scans ?? 0);
      if (Number(linha.versao_calculo) < jornadaService.VERSAO_CALCULO) versaoDesatualizada += 1;
    }

    if (linha.skus_divergentes !== null && linha.skus_divergentes !== undefined) {
      auditoriasComIndicador += 1;
      ncTotal += Number(linha.skus_divergentes);
      if (Number(linha.total_auditores) === 1) ncAtribuivel += Number(linha.skus_divergentes);
      // RN-23: ponderada pela base de unidades; sem base gravada a auditoria fica fora da média.
      const acc = numeroOuNulo(linha.acuracidade_sku);
      const base = numeroOuNulo(linha.unidades_base);
      if (acc !== null && base !== null && base > 0) {
        somaAcuracidade += acc * base;
        baseAcuracidade += base;
      }
    }

    acumularComplexidade(linha, medianasPorLoja, acumuladorComplexidade);
  }

  const tempoAtivoTotal = temposAtivo.reduce((a, b) => a + (b ?? 0), 0);

  return {
    auditorias: {
      total: linhas.length,
      concluidas,
      em_andamento: andamento,
      atrasadas,
    },
    tempo: {
      medio_total_seg: media(temposTotal),
      medio_ativo_seg: media(temposAtivo),
      medio_inativo_seg: media(temposInativo),
      aproveitamento_medio: media(
        temposTotal.map((t, i) => (t ? aproveitamento({ segundos_total: t, segundos_ativo: temposAtivo[i] ?? 0 }) : null)),
      ),
      sessoes_calculadas: sessoesComTempo,
      sessoes_desatualizadas: versaoDesatualizada,
    },
    produtividade: {
      itens_avaliados: itensAvaliados,
      scans,
      // Itens por hora = bipagens (repetidas contam) ÷ tempo ativo. `itens_avaliados` segue sendo
      // de produtos distintos: é outra informação (quantos produtos diferentes ele viu).
      itens_por_hora: produtividade(scans, tempoAtivoTotal),
    },
    // "Nas auditorias em que atuei", não "que eu encontrei" — ver nota do
    // repositório sobre por que a distinção existe.
    nao_conformidades: {
      total_nas_auditorias: ncTotal,
      atribuiveis_individualmente: ncAtribuivel,
      auditorias_com_indicador: auditoriasComIndicador,
      acuracidade_sku_media: baseAcuracidade > 0 ? somaAcuracidade / baseAcuracidade : null,
    },
    // Fase 9 — ver `calculo/complexidade.js`. `classificadas` conta menos que
    // `auditorias.total` sempre que faltar apuração (RN-31) ou histórico
    // suficiente da mesma loja — não é erro, é honestidade sobre o que ainda
    // não dá para comparar.
    complexidade: resumirComplexidade(acumuladorComplexidade),
  };
}

/**
 * Agrega evidências, revisões e qualidade (seções 16, 17, 19).
 *
 * Recebe as peças já buscadas separadamente (evidências do usuário,
 * decisões de aprovação e reaberturas das auditorias em que ele atuou) e as
 * funções puras de `calculo/qualidade.js` fazem a leitura. Função também
 * pura — os `Map`s de entrada são dados, não conexões.
 */
export function agregarQualidade({
  auditoriaIds, linhasEvidencias, aprovacoesPorAuditoria, reaberturasPorAuditoria,
  acuracidadeSkuMedia,
}) {
  const evidencias = resumirEvidencias(linhasEvidencias);
  const revisoes = resumirRevisoes(auditoriaIds, aprovacoesPorAuditoria, reaberturasPorAuditoria);
  const qualidade = qualidadeGeral({
    acuracidadeSkuMedia,
    taxaAprovacaoInicial: revisoes.taxa_aprovacao_inicial,
  });
  return { evidencias, revisoes, qualidade };
}

/**
 * O resumo completo de UM usuário — o núcleo que tanto "Meu Desempenho"
 * quanto o perfil individual do Gestor (`resumoDoAuditor`) usam.
 *
 * Esta função NÃO checa permissão nem escopo — quem chama já decidiu que
 * `usuarioId` pode ser lido (`meuResumo` porque é a própria pessoa,
 * `resumoDoAuditor` porque validou RN-35 antes de chegar aqui). Centralizar
 * o cálculo aqui, em vez de duas implementações quase iguais, é o que
 * garante que o gestor vê exatamente os mesmos números que o auditor veria
 * de si mesmo — nunca uma segunda fórmula que diverge silenciosamente.
 */
async function montarResumo(usuarioId, filtros = {}) {
  const periodo = resolverPeriodo(filtros.periodo ?? '30d', filtros);
  const anterior = periodoAnterior(periodo);

  // Backfill sob demanda: cobre tanto auditorias antigas (Fase 1) quanto uma
  // sincronização que acabou de chegar. Limite curto — o objetivo é a tela
  // responder rápido, não zerar o backlog inteiro numa única abertura.
  await jornadaService.garantirCalculo({ usuarioId, limite: 20 });

  const [linhasAtual, linhasAnterior, etapas, evolucao, evidenciasAtual, evidenciasAnterior] =
    await Promise.all([
      desempenhoRepo.participacoesNoPeriodo(usuarioId, periodo),
      desempenhoRepo.participacoesNoPeriodo(usuarioId, anterior),
      desempenhoRepo.etapasNoPeriodo(usuarioId, periodo),
      desempenhoRepo.evolucaoMensal(usuarioId, { meses: 12 }),
      desempenhoRepo.evidenciasNoPeriodo(usuarioId, periodo),
      desempenhoRepo.evidenciasNoPeriodo(usuarioId, anterior),
    ]);

  // Aprovações, reaberturas e medianas de SKU por loja dos dois períodos,
  // buscadas juntas: são poucas linhas cada (uma por decisão/reabertura, uma
  // por loja distinta), e ler os três recortes separadamente duplicaria a
  // viagem ao banco por pouco ganho.
  const auditoriaIdsAtual = linhasAtual.map((l) => Number(l.id));
  const auditoriaIdsAnterior = linhasAnterior.map((l) => Number(l.id));
  const todasAuditoriaIds = [...new Set([...auditoriaIdsAtual, ...auditoriaIdsAnterior])];
  const lojaIds = [...new Set([...linhasAtual, ...linhasAnterior].map((l) => Number(l.loja_id)))];

  const [aprovacoesRows, reaberturasRows, medianaSkusRows] = await Promise.all([
    desempenhoRepo.aprovacoesDasAuditorias(todasAuditoriaIds),
    desempenhoRepo.reaberturasDasAuditorias(todasAuditoriaIds),
    desempenhoRepo.medianaSkusPorLoja(lojaIds),
  ]);

  const aprovacoesPorAuditoria = new Map();
  for (const linha of aprovacoesRows) {
    const id = Number(linha.auditoria_id);
    if (!aprovacoesPorAuditoria.has(id)) aprovacoesPorAuditoria.set(id, []);
    aprovacoesPorAuditoria.get(id).push(linha);
  }
  const reaberturasPorAuditoria = new Map(
    reaberturasRows.map((r) => [Number(r.auditoria_id), Number(r.total)]),
  );
  const medianasPorLoja = new Map(
    medianaSkusRows.map((r) => [Number(r.loja_id), { amostras: Number(r.amostras), mediana: Number(r.mediana) }]),
  );

  const resumoAtual = agregarResumo(linhasAtual, new Date(), medianasPorLoja);
  const resumoAnterior = agregarResumo(linhasAnterior, new Date(), medianasPorLoja);

  const qualidadeAtual = agregarQualidade({
    auditoriaIds: auditoriaIdsAtual,
    linhasEvidencias: evidenciasAtual,
    aprovacoesPorAuditoria,
    reaberturasPorAuditoria,
    acuracidadeSkuMedia: resumoAtual.nao_conformidades.acuracidade_sku_media,
  });
  const qualidadeAnterior = agregarQualidade({
    auditoriaIds: auditoriaIdsAnterior,
    linhasEvidencias: evidenciasAnterior,
    aprovacoesPorAuditoria,
    reaberturasPorAuditoria,
    acuracidadeSkuMedia: resumoAnterior.nao_conformidades.acuracidade_sku_media,
  });

  const comparacao = compararResumos(resumoAtual, resumoAnterior, qualidadeAtual, qualidadeAnterior);

  const resumoCompleto = { ...resumoAtual, ...qualidadeAtual };

  // Metas e feedback são lidos DEPOIS do resumo estar pronto: o progresso de
  // uma meta é calculado em cima do mesmo `resumo` que a tela mostra acima —
  // nunca uma segunda consulta que poderia divergir do número já exibido.
  const [metas, feedbacks] = await Promise.all([
    metaService.comProgresso(usuarioId, resumoCompleto),
    feedbackService.meusFeedbacks(usuarioId),
  ]);

  return {
    periodo: {
      tipo: filtros.periodo ?? '30d',
      inicio: periodo.inicio,
      fim: periodo.fim,
    },
    resumo: resumoCompleto,
    comparacao_periodo_anterior: comparacao,
    etapas: etapas.map((e) => ({
      escopo: e.escopo,
      chave: e.chave,
      rotulo: e.rotulo,
      segundos_total: Number(e.segundos_total),
      segundos_ativo: Number(e.segundos_ativo),
      auditorias: Number(e.auditorias),
    })),
    evolucao_mensal: evolucao.map((m) => ({
      mes: m.mes,
      auditorias: Number(m.auditorias),
      tempo_medio_seg: numeroOuNulo(m.tempo_medio_seg),
      tempo_ativo_medio_seg: numeroOuNulo(m.tempo_ativo_medio_seg),
      itens_por_hora: produtividade(Number(m.itens ?? 0), Number(m.segundos_ativo_total ?? 0)),
      acuracidade_sku_media: numeroOuNulo(m.acuracidade_media),
    })),
    insights: gerarInsights(resumoAtual, comparacao, etapas, qualidadeAtual),
    metas,
    feedbacks: feedbacks.map((f) => ({
      id: f.id,
      tipo: f.tipo,
      conteudo: f.conteudo,
      gestor_nome: f.gestor_nome,
      auditoria_numero: f.auditoria_numero,
      lido_em: f.lido_em,
      created_at: f.created_at,
    })),
    pendente: PENDENTE,
  };
}

/**
 * Monta o resumo do PRÓPRIO usuário. `principal` é a única fonte do "quem" —
 * ver a nota de segurança no topo do arquivo. Nunca aceita um id de terceiro.
 */
export async function meuResumo(principal, filtros = {}) {
  return montarResumo(Number(principal.sub), filtros);
}

/**
 * Conta os dias de calendário distintos em que houve ao menos uma sessão de
 * jornada com tempo ativo — o denominador de "produtividade diária". Usa a
 * data em UTC de `primeiro_evento_em` (mesmo padrão de `hojeISO` acima, sem
 * reabrir a discussão de fuso horário para um número que já é aproximado por
 * natureza).
 */
function diasComAtividade(linhas) {
  const dias = new Set();
  for (const linha of linhas) {
    if (!linha.sessao_id || !linha.primeiro_evento_em) continue;
    dias.add(new Date(linha.primeiro_evento_em).toISOString().slice(0, 10));
  }
  return dias.size;
}

/**
 * Resumo simplificado para a HOME do Auditor (8 KPIs, sem gráfico — ver o
 * pedido de implementação do perfil Auditor). Reaproveita `montarResumo` em
 * vez de recalcular: os números aqui nunca podem divergir dos que a mesma
 * pessoa veria em "Meu Desempenho" se esse detalhe voltasse a existir no
 * futuro — mesma razão documentada no cabeçalho de `montarResumo`.
 *
 * Honestidade nos vazios (seção 53): cada campo que não tem base suficiente
 * vem `null`, nunca `0` — é o frontend quem decide mostrar "—" para `null` e
 * um número real para `0`.
 */
export async function meuResumoHome(principal, filtros = {}) {
  const usuarioId = Number(principal.sub);
  const periodo = resolverPeriodo(filtros.periodo ?? '30d', filtros);

  await jornadaService.garantirCalculo({ usuarioId, limite: 20 });
  const linhas = await desempenhoRepo.participacoesNoPeriodo(usuarioId, periodo);
  const resumo = agregarResumo(linhas, new Date());

  const { total, concluidas, em_andamento: emAndamento, atrasadas } = resumo.auditorias;
  const { auditorias_com_indicador: auditoriasComIndicador, total_nas_auditorias: divergenciasEncontradas } =
    resumo.nao_conformidades;

  return {
    periodo: { tipo: filtros.periodo ?? '30d', inicio: periodo.inicio, fim: periodo.fim },
    kpis: {
      auditorias_periodo: total,
      em_andamento: emAndamento,
      concluidas,
      conformidade_pct: resumo.nao_conformidades.acuracidade_sku_media,
      divergencias_encontradas: auditoriasComIndicador > 0 ? divergenciasEncontradas : null,
      divergencias_base_auditorias: auditoriasComIndicador,
      auditorias_no_prazo_pct: total > 0 ? (1 - atrasadas / total) * 100 : null,
      tempo_medio_seg: resumo.tempo.medio_total_seg,
      produtividade_diaria: (() => {
        const dias = diasComAtividade(linhas);
        return dias > 0 ? resumo.produtividade.itens_avaliados / dias : null;
      })(),
    },
  };
}

/**
 * Exportada (não default) só para `equipeService.js` montar o perfil
 * individual do auditor (`resumoDoAuditor`, Fase 7, seção 32) sem duplicar
 * este cálculo inteiro — depois de validar escopo, que é responsabilidade
 * de quem chama, nunca desta função.
 */
export { montarResumo };

/**
 * A jornada de UMA auditoria — todos os participantes, para a tela de
 * detalhe da auditoria (seção 53, bloco final) e para o Gestor (Fase 7).
 *
 * Autorização de quem pode ver: reaproveita a mesma regra de quem pode ver a
 * auditoria em si (participante, ou escopo de gestão) — este serviço não
 * reimplementa isso, é papel do controller compor com `auditoriaService`.
 */
export async function jornadaDaAuditoria(auditoriaId) {
  await jornadaService.recalcularAuditoria(auditoriaId);
  const sessoes = await jornadaRepo.sessoesDaAuditoria(auditoriaId);
  const etapas = await jornadaRepo.etapasDasSessoes(sessoes.map((s) => s.id));

  const etapasPorSessao = new Map();
  for (const etapa of etapas) {
    if (!etapasPorSessao.has(etapa.sessao_id)) etapasPorSessao.set(etapa.sessao_id, []);
    etapasPorSessao.get(etapa.sessao_id).push(etapa);
  }

  return sessoes.map((s) => ({
    usuario_id: s.usuario_id,
    usuario_nome: s.usuario_nome,
    primeiro_evento_em: s.primeiro_evento_em,
    ultimo_evento_em: s.ultimo_evento_em,
    segundos_total: s.segundos_total,
    segundos_ativo: s.segundos_ativo,
    segundos_inativo: s.segundos_inativo,
    segundos_pausa: s.segundos_pausa,
    eventos: s.eventos,
    scans: s.scans,
    produtos_distintos: s.produtos_distintos,
    eventos_descartados: s.eventos_descartados,
    janela_inatividade_seg: s.janela_inatividade_seg,
    etapas: (etapasPorSessao.get(s.id) ?? []).map((e) => ({
      escopo: e.escopo,
      chave: e.chave,
      rotulo: e.rotulo,
      segundos_total: e.segundos_total,
      segundos_ativo: e.segundos_ativo,
    })),
  }));
}

export default {
  meuResumo, meuResumoHome, montarResumo, jornadaDaAuditoria,
  agregarResumo, agregarQualidade, PENDENTE,
};
