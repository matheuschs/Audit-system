/**
 * Jornada do auditor — funções puras (Fase 9, seções 5 a 9).
 *
 * Recebe uma lista ordenada de eventos já normalizados e devolve quanto tempo
 * a pessoa esteve trabalhando, parada e em pausa. Nenhum acesso a banco,
 * nenhuma dependência de `req` — mesmo espírito de `acuracidade.js` e
 * `conformidade.js`.
 *
 * ## O problema, e por que ele não é "fim menos início"
 *
 * A seção 6 é explícita: não considerar todo o período entre início e
 * conclusão como trabalho. Um auditor que bipou às 08:42 e voltou a bipar às
 * 10:14 não trabalhou 1h32 — ele trabalhou um pouco, parou, e voltou.
 *
 * Mas o sistema não sabe quando ele parou. Sabe apenas *quando ele agiu*. O
 * intervalo entre duas ações é ambíguo por natureza:
 *
 *   · 40 segundos entre dois bipes → ele estava trabalhando (andando até a
 *     próxima prateleira, conferindo a etiqueta).
 *   · 90 minutos entre dois bipes → ele não estava.
 *
 * Em algum ponto entre 40 segundos e 90 minutos a interpretação vira. Esse
 * ponto é a **janela de inatividade** — um parâmetro, não uma constante, e
 * por isso ele entra por argumento e fica gravado junto do resultado
 * (`janela_inatividade_seg` na tabela). Mudar a janela muda todos os números;
 * um indicador que não diz sob que regra foi produzido não é auditável.
 *
 * ## Por que a pausa explícita é tratada à parte
 *
 * Quando o auditor pausa a contagem de verdade (status `PAUSADA`), não há
 * ambiguidade nenhuma: ele declarou que parou. Esse intervalo sai do ativo
 * inteiro, independente do seu tamanho — uma pausa de 3 minutos é pausa, não
 * "trabalho dentro da janela". Tratar as duas coisas com a mesma régua
 * apagaria a única informação de intenção que existe no dado.
 *
 * ## A identidade que fecha
 *
 * `total = ativo + inativo + pausa`, sempre, sem sobra de arredondamento. É
 * um CHECK no banco, não uma expectativa. Isso obriga o cálculo a particionar
 * a linha do tempo em vez de somar três medidas independentes — três somas
 * independentes divergiriam na terceira casa e o CHECK estouraria em
 * produção, num dado que ninguém conseguiria reproduzir.
 *
 * ## O que este módulo deliberadamente NÃO mede
 *
 * Nada que não seja ação de execução da auditoria (seção 49). Não há foco de
 * janela, movimento de mouse, tecla ou heartbeat de aba aberta. Um auditor
 * com o sistema aberto e sem bipar nada aparece como inativo — e deve
 * aparecer, porque é o que aconteceu.
 */

/**
 * Versão da regra de cálculo.
 *
 * Gravada em cada linha derivada. Quando a regra mudar (nova classe de
 * evento, tratamento diferente de pausa), este número sobe e as linhas
 * antigas ficam identificáveis como "calculadas pela regra anterior" — dá
 * para recalcular o que ficou para trás sem adivinhar o que já foi.
 */
export const VERSAO_CALCULO = 1;

/**
 * Tipos de evento da jornada.
 *
 * São os tipos NORMALIZADOS, não os das tabelas de origem: o repositório
 * traduz `auditoria_scans`, `audit_logs` e `auditoria_status_historico` para
 * este vocabulário único. A lista é curta de propósito — só entra aqui o que
 * é ação de execução da auditoria.
 */
export const EVENTO = Object.freeze({
  /** Leitura de um produto. É a ação atômica de trabalho do auditor. */
  SCAN: 'SCAN',
  /** Abertura/fechamento de contagem. */
  CONTAGEM_INICIADA: 'CONTAGEM_INICIADA',
  CONTAGEM_FINALIZADA: 'CONTAGEM_FINALIZADA',
  /** Pausa declarada e retomada. Delimitam intervalo, não são "trabalho". */
  CONTAGEM_PAUSADA: 'CONTAGEM_PAUSADA',
  CONTAGEM_RETOMADA: 'CONTAGEM_RETOMADA',
  /** Conclusão de uma área física. */
  AREA_CONCLUIDA: 'AREA_CONCLUIDA',
  /** Transição de macro-etapa da auditoria. */
  STATUS_ALTERADO: 'STATUS_ALTERADO',
  /** Tratativa: justificar uma divergência, anexar evidência, decidir. */
  JUSTIFICATIVA: 'JUSTIFICATIVA',
  EVIDENCIA: 'EVIDENCIA',
  APROVACAO: 'APROVACAO',
  /** Resolução de código não identificado (RN-10/RN-30). */
  PENDENCIA_RESOLVIDA: 'PENDENCIA_RESOLVIDA',
});

/** Eventos que abrem e fecham um intervalo de pausa declarada. */
const ABRE_PAUSA = EVENTO.CONTAGEM_PAUSADA;
const FECHA_PAUSA = new Set([EVENTO.CONTAGEM_RETOMADA, EVENTO.CONTAGEM_FINALIZADA]);

/** Padrão da janela de inatividade, se ninguém parametrizar. Seção 6. */
export const JANELA_INATIVIDADE_PADRAO_SEG = 600;

/**
 * Macro-etapas do ciclo de vida, na ordem em que acontecem.
 *
 * Não é a lista de status da auditoria (são onze) — é o agrupamento em que a
 * pergunta "onde o auditor gasta o tempo dele?" faz sentido. `EM_RECONTAGEM`
 * cai em CONTAGEM porque recontar é contar; `AGUARDANDO_*` caem em ANALISE
 * porque do ponto de vista do trabalho humano é a mesma fase de tratativa.
 */
export const FASES = Object.freeze([
  { chave: 'PREPARACAO', rotulo: 'Preparação', ordem: 1,
    status: ['RASCUNHO', 'AGENDADA', 'PREPARANDO'] },
  { chave: 'CONTAGEM', rotulo: 'Contagem', ordem: 2,
    status: ['EM_CONTAGEM', 'EM_RECONTAGEM'] },
  { chave: 'ANALISE', rotulo: 'Análise e tratativa', ordem: 3,
    status: ['CONTAGEM_FINALIZADA', 'EM_ANALISE', 'AGUARDANDO_JUSTIFICATIVA'] },
  { chave: 'APROVACAO', rotulo: 'Aprovação', ordem: 4,
    status: ['AGUARDANDO_APROVACAO'] },
  { chave: 'ENCERRAMENTO', rotulo: 'Encerramento', ordem: 5,
    status: ['FINALIZADA', 'CANCELADA'] },
]);

const FASE_POR_STATUS = new Map(
  FASES.flatMap((f) => f.status.map((s) => [s, f])),
);

/** A fase a que um status pertence. Status desconhecido não inventa fase. */
export function faseDoStatus(status) {
  return FASE_POR_STATUS.get(status) ?? null;
}

// ---------------------------------------------------------------------------
// Intervalos
// ---------------------------------------------------------------------------

/**
 * Reduz os eventos de pausa/retomada a intervalos fechados.
 *
 * Uma pausa sem retomada correspondente (o auditor pausou e nunca voltou;
 * a contagem foi cancelada) fecha no `fimImplicito` — normalmente o último
 * evento da sessão. Sem isso a pausa se estenderia até o infinito e a soma
 * não fecharia.
 *
 * Pausas aninhadas não existem no domínio (o índice único parcial
 * `contagens_uma_ativa_por_auditoria` garante uma contagem ativa por
 * auditoria), mas o reduce ignora um segundo PAUSADA consecutivo em vez de
 * abrir dois intervalos — dado histórico é dado histórico, e travar o
 * cálculo por causa de uma transição estranha de 2026 seria pior.
 */
export function intervalosDePausa(eventos, fimImplicito) {
  const intervalos = [];
  let aberta = null;

  for (const evento of eventos) {
    if (evento.tipo === ABRE_PAUSA) {
      if (aberta === null) aberta = evento.instante;
      continue;
    }
    if (aberta !== null && FECHA_PAUSA.has(evento.tipo)) {
      intervalos.push({ inicio: aberta, fim: evento.instante });
      aberta = null;
    }
  }

  if (aberta !== null && fimImplicito && fimImplicito > aberta) {
    intervalos.push({ inicio: aberta, fim: fimImplicito });
  }
  return intervalos;
}

/** Segundos de sobreposição entre [aInicio, aFim] e [bInicio, bFim]. */
function sobreposicaoSeg(aInicio, aFim, bInicio, bFim) {
  const inicio = Math.max(aInicio.getTime(), bInicio.getTime());
  const fim = Math.min(aFim.getTime(), bFim.getTime());
  return fim > inicio ? (fim - inicio) / 1000 : 0;
}

// ---------------------------------------------------------------------------
// Cálculo principal
// ---------------------------------------------------------------------------

/**
 * Particiona a linha do tempo de uma sessão em ativo / inativo / pausa.
 *
 * `eventos` precisa vir ordenado por `instante` crescente e já filtrado por
 * (auditoria, usuário) — quem faz isso é o repositório, com ORDER BY, porque
 * ordenar em JavaScript o que o índice já entrega ordenado seria trabalho
 * jogado fora.
 *
 * Devolve `null` quando não há evento nenhum. Nunca zero: "esta auditoria não
 * tem jornada registrada" e "esta auditoria levou 0 segundos" são fatos
 * diferentes, e a seção 51 é clara sobre não fabricar o segundo a partir do
 * primeiro.
 */
export function calcularJornada(eventos, {
  janelaInatividadeSeg = JANELA_INATIVIDADE_PADRAO_SEG,
  pausas = null,
} = {}) {
  if (!Array.isArray(eventos) || eventos.length === 0) return null;

  const primeiro = eventos[0].instante;
  const ultimo = eventos[eventos.length - 1].instante;
  const totalSeg = (ultimo.getTime() - primeiro.getTime()) / 1000;

  // Um evento só: instante, não intervalo. O trabalho existiu, mas a duração
  // dele não é observável — não há um segundo ponto para medir contra.
  if (totalSeg <= 0) {
    return {
      primeiro,
      ultimo,
      segundos_total: 0,
      segundos_ativo: 0,
      segundos_inativo: 0,
      segundos_pausa: 0,
      janela_inatividade_seg: janelaInatividadeSeg,
      versao_calculo: VERSAO_CALCULO,
    };
  }

  const janelas = pausas ?? intervalosDePausa(eventos, ultimo);

  // Só pausa e inatividade são acumuladas: o ativo não precisa de somatório
  // próprio, ele é o resto depois de fechar a identidade total = ativo +
  // inativo + pausa (ver o arredondamento logo abaixo). Somar os três de
  // forma independente arriscaria uma pequena divergência entre o total e a
  // soma das partes — exatamente o que o CHECK do banco recusaria.
  let inativo = 0;
  let pausa = 0;

  for (let i = 0; i < eventos.length - 1; i += 1) {
    const de = eventos[i].instante;
    const ate = eventos[i + 1].instante;
    const vaoSeg = (ate.getTime() - de.getTime()) / 1000;
    if (vaoSeg <= 0) continue;

    // Quanto deste vão está coberto por pausa declarada.
    let emPausa = 0;
    for (const janela of janelas) {
      emPausa += sobreposicaoSeg(de, ate, janela.inicio, janela.fim);
    }
    emPausa = Math.min(emPausa, vaoSeg);

    // O resto é ambíguo, e é aí que a janela decide. Repare que a comparação
    // é contra o RESTO, não contra o vão inteiro: 40 minutos de vão dos quais
    // 35 foram pausa declarada deixam 5 minutos de trabalho plausível, e
    // classificá-los como inatividade porque o vão bruto era grande seria
    // punir o auditor justamente por ter usado a pausa direito.
    const resto = vaoSeg - emPausa;

    pausa += emPausa;
    if (resto > janelaInatividadeSeg) inativo += resto;
  }

  // Arredonda para segundo inteiro fechando a identidade pelo ativo — o
  // CHECK do banco exige soma exata, e três arredondamentos independentes
  // divergiriam. O ativo é quem absorve o resíduo porque é a maior das três
  // parcelas no caso normal, então o erro relativo é o menor possível.
  const total = Math.round(totalSeg);
  const segPausa = Math.round(pausa);
  const segInativo = Math.round(inativo);
  const segAtivo = Math.max(0, total - segPausa - segInativo);

  return {
    primeiro,
    ultimo,
    segundos_total: total,
    segundos_ativo: segAtivo,
    segundos_inativo: segInativo,
    segundos_pausa: segPausa,
    janela_inatividade_seg: janelaInatividadeSeg,
    versao_calculo: VERSAO_CALCULO,
  };
}

// ---------------------------------------------------------------------------
// Relógio: o que fazer com `lido_em` (seção 37 e 42)
// ---------------------------------------------------------------------------

/**
 * Decide o instante confiável de um evento e se ele é plausível.
 *
 * O sistema tem DOIS relógios para cada leitura, e nenhum dos dois serve
 * sozinho:
 *
 *   · `registrado_em` (servidor) é confiável mas mente sobre *quando o
 *     trabalho aconteceu*. O auditor trabalha offline por duas horas no
 *     coletor e sincroniza no fim; todos os `registrado_em` se amontoam no
 *     instante do sync. Usar esse relógio mostraria duas horas de inatividade
 *     seguidas de 300 leituras no mesmo segundo — exatamente o oposto do que
 *     ocorreu.
 *
 *   · `lido_em` (dispositivo) diz a verdade sobre o momento do trabalho, mas
 *     vem de um relógio que ninguém controla. Um coletor com a data errada
 *     produziria uma jornada de 3 dias, ou uma que começa depois de terminar.
 *
 * A saída é usar `lido_em` **limitado** pelo que o servidor sabe: uma leitura
 * não pode ter acontecido depois de chegar (mais a tolerância, que cobre
 * deriva normal de relógio), nem antes do início da auditoria. Fora disso o
 * evento não é descartado da contagem de trabalho — ele aconteceu — mas o
 * instante dele é substituído pelo do servidor, e a substituição é contada.
 *
 * Esse contador aparece na tela. Um coletor com relógio errado precisa virar
 * um chamado de manutenção, não um número silenciosamente torto.
 */
export function instanteConfiavel({ lidoEm, registradoEm, limiteInferior, toleranciaSeg }) {
  if (!lidoEm) return { instante: registradoEm, ajustado: false };

  const tolMs = toleranciaSeg * 1000;
  const futuroDemais = lidoEm.getTime() > registradoEm.getTime() + tolMs;
  const passadoDemais =
    limiteInferior instanceof Date && lidoEm.getTime() < limiteInferior.getTime() - tolMs;

  if (futuroDemais || passadoDemais) return { instante: registradoEm, ajustado: true };
  return { instante: lidoEm, ajustado: false };
}

// ---------------------------------------------------------------------------
// Etapas
// ---------------------------------------------------------------------------

/**
 * Calcula a jornada dentro de cada grupo de eventos.
 *
 * Usado para as duas leituras de "etapa" que o sistema tem — fase do ciclo de
 * vida e área física —, com `chave` dizendo qual. Cada grupo é calculado
 * isoladamente pela mesma regra: a soma dos ativos das etapas NÃO é o ativo
 * da sessão, porque o vão entre a última leitura de uma área e a primeira da
 * seguinte pertence à sessão e a nenhuma das duas áreas. Isso é correto e
 * está exposto assim na tela — inventar uma atribuição para esse vão seria
 * escolher arbitrariamente qual área "pagou" o deslocamento.
 */
export function calcularEtapas(eventos, { janelaInatividadeSeg, chaveDe, rotuloDe, ordemDe }) {
  const grupos = new Map();

  for (const evento of eventos) {
    const chave = chaveDe(evento);
    if (chave === null || chave === undefined) continue;
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(evento);
  }

  const etapas = [];
  for (const [chave, doGrupo] of grupos) {
    const jornada = calcularJornada(doGrupo, { janelaInatividadeSeg });
    if (!jornada) continue;

    const produtos = new Set();
    for (const evento of doGrupo) {
      if (evento.produto_id) produtos.add(String(evento.produto_id));
    }

    etapas.push({
      chave: String(chave),
      rotulo: rotuloDe(chave, doGrupo),
      ordem: ordemDe(chave, doGrupo),
      iniciada_em: jornada.primeiro,
      concluida_em: jornada.ultimo,
      segundos_total: jornada.segundos_total,
      segundos_ativo: jornada.segundos_ativo,
      eventos: doGrupo.length,
      produtos_distintos: produtos.size,
    });
  }

  return etapas.sort((a, b) => a.ordem - b.ordem || a.chave.localeCompare(b.chave));
}

// ---------------------------------------------------------------------------
// Leitura derivada
// ---------------------------------------------------------------------------

/**
 * Produtividade em itens por hora de tempo ATIVO.
 *
 * Ativo e não total, de propósito: dividir pelo tempo de parede castigaria
 * quem teve o almoço no meio da auditoria. `null` quando não há tempo ativo
 * medido — a seção 51 outra vez, um denominador zero não vira zero itens/hora.
 */
export function produtividade(itens, segundosAtivo) {
  if (!segundosAtivo || segundosAtivo <= 0) return null;
  if (!Number.isFinite(itens) || itens <= 0) return 0;
  return (itens / segundosAtivo) * 3600;
}

/** Fração do tempo total efetivamente trabalhada. `null` sem tempo total. */
export function aproveitamento({ segundos_total: total, segundos_ativo: ativo }) {
  if (!total || total <= 0) return null;
  return ativo / total;
}

/**
 * Variação entre o tempo esperado e o real (seção 13).
 *
 * Positivo = demorou mais que o esperado. A leitura de "bom" ou "ruim" NÃO
 * é feita aqui e nem deveria: a própria seção 13 diz para não classificar um
 * auditor como ruim só porque demorou mais. Este módulo entrega o número; a
 * comparação com a complexidade é que dá sentido a ele.
 */
export function variacaoTempo(esperadoSeg, realSeg) {
  if (!esperadoSeg || esperadoSeg <= 0 || !realSeg || realSeg <= 0) return null;
  return (realSeg - esperadoSeg) / esperadoSeg;
}

// ---------------------------------------------------------------------------
// Timeline e replay (Fase 9, seções 11 e 12)
// ---------------------------------------------------------------------------

/**
 * Rótulo em português de cada status de auditoria, só para a frase da
 * timeline ("Auditoria passou para Em Análise"). Deliberadamente pequeno e
 * local — não é o dicionário de status da aplicação inteira (esse mora no
 * frontend, `utils/format.js`), é só o suficiente para uma frase legível
 * sem duplicar toda aquela tabela aqui.
 */
const ROTULO_STATUS = Object.freeze({
  RASCUNHO: 'Rascunho',
  AGENDADA: 'Agendada',
  PREPARANDO: 'Preparação',
  EM_CONTAGEM: 'Em contagem',
  CONTAGEM_FINALIZADA: 'Contagem finalizada',
  EM_RECONTAGEM: 'Em recontagem',
  EM_ANALISE: 'Em análise',
  AGUARDANDO_JUSTIFICATIVA: 'Aguardando justificativa',
  AGUARDANDO_APROVACAO: 'Aguardando aprovação',
  FINALIZADA: 'Finalizada',
  CANCELADA: 'Cancelada',
});

const ROTULO_DECISAO = Object.freeze({
  APROVADA: 'aprovada', REPROVADA: 'reprovada', DEVOLVIDA: 'devolvida',
});

/**
 * A frase de um evento da timeline — função pura, recebe o evento já
 * normalizado (`instanteConfiavel` já aplicado) e o contexto que só o
 * chamador tem (nome da área, nome do produto, decisão da aprovação).
 *
 * Deliberadamente NÃO tenta narrar cada clique da interface (seção 12: "o
 * replay não precisa reproduzir literalmente cada clique") — cada linha é um
 * fato de negócio (bipou, pausou, foi para outra fase), não um evento de UI.
 */
export function rotularEvento(evento, contexto = {}) {
  switch (evento.tipo) {
    case EVENTO.SCAN:
      return contexto.produtoNome
        ? `Leu "${contexto.produtoNome}"`
        : 'Leu um produto';
    case EVENTO.CONTAGEM_INICIADA:
      return 'Contagem iniciada';
    case EVENTO.CONTAGEM_PAUSADA:
      return 'Contagem pausada';
    case EVENTO.CONTAGEM_RETOMADA:
      return 'Contagem retomada';
    case EVENTO.CONTAGEM_FINALIZADA:
      return 'Contagem finalizada';
    case EVENTO.AREA_CONCLUIDA:
      return contexto.areaNome ? `Concluiu a área "${contexto.areaNome}"` : 'Concluiu uma área';
    case EVENTO.JUSTIFICATIVA:
      return 'Registrou uma justificativa';
    case EVENTO.EVIDENCIA:
      return 'Anexou uma evidência';
    case EVENTO.APROVACAO:
      return `Decisão de aprovação: ${ROTULO_DECISAO[evento.status_novo] ?? 'registrada'}`;
    case EVENTO.PENDENCIA_RESOLVIDA:
      return 'Resolveu uma pendência de leitura';
    case EVENTO.STATUS_ALTERADO:
      return `Auditoria passou para "${ROTULO_STATUS[evento.status_novo] ?? evento.status_novo}"`;
    default:
      return evento.tipo;
  }
}

export default {
  VERSAO_CALCULO,
  EVENTO,
  FASES,
  JANELA_INATIVIDADE_PADRAO_SEG,
  faseDoStatus,
  intervalosDePausa,
  calcularJornada,
  calcularEtapas,
  instanteConfiavel,
  produtividade,
  aproveitamento,
  variacaoTempo,
  rotularEvento,
};
