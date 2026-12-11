/**
 * Prioridades e alertas da Central — funções puras.
 *
 * Recebem os números que os repositórios já apuraram e devolvem a leitura
 * "o que exige atenção agora". Nenhuma consulta acontece aqui: é o que
 * permite testar cada regra sem banco, e o que garante que a prioridade
 * exibida seja SEMPRE derivada do mesmo dado que os cartões mostram logo
 * acima — nunca de uma segunda contagem que poderia divergir.
 *
 * Duas listas, propósitos diferentes:
 *
 *  · **Prioridades** (seção 6 do pedido) são AGREGADAS e acionáveis:
 *    "resolva 3 auditorias críticas". Respondem "o que eu faço hoje".
 *
 *  · **Alertas** (seção 9) são ESPECÍFICOS e diagnósticos: "a Loja Centro
 *    caiu 17 pontos". Respondem "onde exatamente está o problema".
 *
 * Se as duas listassem a mesma coisa, uma das duas seria ruído — e o pedido
 * é explícito em evitar alerta excessivo.
 */

/** Teto deliberado: uma lista de prioridades com 20 itens não prioriza nada. */
const MAX_PRIORIDADES = 5;
const MAX_ALERTAS = 8;

/** Queda de conformidade, em pontos percentuais, a partir da qual vira alerta. */
const QUEDA_RELEVANTE_PP = 5;
const QUEDA_GRAVE_PP = 10;
/** Fração das não conformidades do período concentrada numa única loja. */
const CONCENTRACAO_RELEVANTE = 0.3;

const plural = (n, singular, pluralPalavra) => (n === 1 ? singular : pluralPalavra);

/** Status em que uma auditoria ainda está viva — o mesmo critério do repositório. */
const STATUS_ABERTOS = [
  'RASCUNHO', 'AGENDADA', 'PREPARANDO', 'EM_CONTAGEM', 'CONTAGEM_FINALIZADA',
  'EM_RECONTAGEM', 'EM_ANALISE', 'AGUARDANDO_JUSTIFICATIVA', 'AGUARDANDO_APROVACAO',
].join(',');

function iso(data) {
  return new Date(data).toISOString().slice(0, 10);
}

function comDias(base, dias) {
  const d = new Date(base);
  d.setUTCDate(d.getUTCDate() + dias);
  return iso(d);
}

/**
 * Destino de cada item — SEMPRE o módulo responsável, nunca uma âncora de
 * volta para a própria Central.
 *
 * Esta é a regra que separa a Central de um painel redundante: ela diz o QUE
 * está errado e entrega o link; o detalhamento é da tela do módulo. Quando a
 * Central foi escrita, divergência e tratativa só existiam dentro de UMA
 * auditoria e os itens apontavam para âncoras internas — a página de rede
 * `/nao-conformidades` foi criada justamente para esses destinos existirem
 * de verdade.
 */
const DESTINO = {
  naoConformidadesCriticas: '/nao-conformidades?criticidade=CRITICA',
  reincidencia: '/nao-conformidades#reincidencia',
  lojas: '/lojas',
};

/**
 * @param {object} dados agregados já calculados pelo `centralService`
 * @param {Date} agora injetável para teste
 */
export function derivarPrioridades(dados, agora = new Date()) {
  const { auditorias, naoConformidades, lojas = [], reincidencias = [] } = dados;
  const itens = [];

  const empurrar = (item) => {
    if (item.total > 0) itens.push(item);
  };

  empurrar({
    codigo: 'AUDITORIAS_CRITICAS',
    peso: 100,
    severidade: 'critico',
    total: auditorias.criticas,
    titulo: `Resolver ${auditorias.criticas} ${plural(auditorias.criticas, 'auditoria crítica', 'auditorias críticas')}`,
    detalhe: 'Auditorias em aberto com divergência de criticidade CRÍTICA.',
    href: `/auditorias?status=${STATUS_ABERTOS}&criticidade=CRITICA`,
  });

  empurrar({
    codigo: 'AUDITORIAS_ATRASADAS',
    peso: 88,
    severidade: 'alto',
    total: auditorias.atrasadas,
    titulo: `Destravar ${auditorias.atrasadas} ${plural(auditorias.atrasadas, 'auditoria atrasada', 'auditorias atrasadas')}`,
    detalhe: 'A data prevista já passou e a contagem não começou no prazo.',
    href: `/auditorias?status=${STATUS_ABERTOS}&data_fim=${comDias(agora, -1)}`,
  });

  empurrar({
    codigo: 'NAO_CONFORMIDADES_CRITICAS',
    peso: 80,
    severidade: 'alto',
    total: naoConformidades.criticas,
    titulo: `Analisar ${naoConformidades.criticas} ${plural(naoConformidades.criticas, 'não conformidade crítica', 'não conformidades críticas')}`,
    detalhe: 'Divergências de maior impacto financeiro apuradas no período.',
    href: DESTINO.naoConformidadesCriticas,
  });

  const emQueda = lojas.filter((l) => queda(l) >= QUEDA_RELEVANTE_PP);
  empurrar({
    codigo: 'LOJAS_EM_QUEDA',
    peso: 76,
    severidade: 'alto',
    total: emQueda.length,
    titulo: emQueda.length === 1
      ? `Avaliar queda de conformidade da ${emQueda[0].nome_loja}`
      : `Avaliar queda de conformidade em ${emQueda.length} lojas`,
    detalhe: `Conformidade caiu ${QUEDA_RELEVANTE_PP} pontos ou mais em relação ao período anterior.`,
    // Uma loja só: vai direto ao histórico dela, que é onde a queda se
    // explica. Várias: a lista de lojas, o módulo responsável — a Central
    // não vira uma tela de gestão de lojas para acomodar esse caso.
    href: emQueda.length === 1 ? `/lojas/${emQueda[0].loja_id}/historico` : DESTINO.lojas,
  });

  empurrar({
    codigo: 'AUDITORIAS_PROXIMAS_PRAZO',
    peso: 65,
    severidade: 'medio',
    total: auditorias.proximas_do_prazo,
    titulo: `Revisar ${auditorias.proximas_do_prazo} ${plural(auditorias.proximas_do_prazo, 'auditoria próxima do prazo', 'auditorias próximas do prazo')}`,
    detalhe: 'A data prevista chega nos próximos dias e a contagem ainda não começou.',
    href: `/auditorias?status=${STATUS_ABERTOS}&data_inicio=${iso(agora)}`,
  });

  empurrar({
    codigo: 'REINCIDENCIA',
    peso: 60,
    severidade: 'medio',
    total: reincidencias.length,
    titulo: `Tratar ${reincidencias.length} ${plural(reincidencias.length, 'problema recorrente', 'problemas recorrentes')}`,
    detalhe: 'Produtos que voltaram a divergir na mesma loja dentro da janela de reincidência (RN-26).',
    href: DESTINO.reincidencia,
  });

  return itens.sort((a, b) => b.peso - a.peso).slice(0, MAX_PRIORIDADES);
}

function queda(loja) {
  if (loja.conformidade === null || loja.conformidade_anterior === null) return 0;
  return Number(loja.conformidade_anterior) - Number(loja.conformidade);
}

/**
 * Alertas — o diagnóstico nomeado.
 *
 * Ordenados por severidade e depois por tamanho do desvio, cortados em
 * `MAX_ALERTAS`. O corte é a regra: "evitar alertas excessivos" do pedido
 * não é conselho de layout, é a diferença entre um painel que alguém lê e um
 * que todo mundo ignora.
 */
export function derivarAlertas(dados) {
  const { naoConformidades, lojas = [], reincidencias = [] } = dados;
  const alertas = [];

  for (const loja of lojas) {
    const delta = queda(loja);
    if (delta >= QUEDA_RELEVANTE_PP) {
      alertas.push({
        codigo: 'LOJA_EM_QUEDA',
        severidade: delta >= QUEDA_GRAVE_PP ? 'critico' : 'alto',
        ordem: delta,
        titulo: `${loja.nome_loja}: conformidade caiu ${delta.toFixed(1).replace('.', ',')} pontos`,
        detalhe: `De ${fmt(loja.conformidade_anterior)}% para ${fmt(loja.conformidade)}% em relação ao período anterior.`,
        href: `/lojas/${loja.loja_id}/historico`,
      });
    }
  }

  for (const loja of lojas) {
    if (loja.saude?.faixa?.codigo === 'CRITICO') {
      alertas.push({
        codigo: 'LOJA_SAUDE_CRITICA',
        severidade: 'alto',
        ordem: 100 - loja.saude.indice,
        titulo: `${loja.nome_loja}: índice de saúde ${loja.saude.indice}/100`,
        detalhe: 'Conformidade, prazo, risco e tratativa combinados apontam situação crítica.',
        href: `/lojas/${loja.loja_id}/historico`,
      });
    }
  }

  const totalNc = Number(naoConformidades.total ?? 0);
  if (totalNc > 0) {
    const concentrada = [...lojas]
      .filter((l) => Number(l.nao_conformidades ?? 0) / totalNc >= CONCENTRACAO_RELEVANTE)
      .sort((a, b) => Number(b.nao_conformidades) - Number(a.nao_conformidades))[0];
    if (concentrada) {
      const fracao = Math.round((Number(concentrada.nao_conformidades) / totalNc) * 100);
      alertas.push({
        codigo: 'CONCENTRACAO_DE_PROBLEMAS',
        severidade: 'alto',
        ordem: fracao,
        titulo: `${concentrada.nome_loja} concentra ${fracao}% das não conformidades`,
        detalhe: 'Uma única loja responde por boa parte das divergências do período.',
        // Aqui o módulo responsável é Não Conformidades (o alerta é sobre as
        // ocorrências, não sobre o cadastro da loja) — já filtrado por ela.
        href: `/nao-conformidades?loja_id=${concentrada.loja_id}`,
      });
    }
  }

  for (const r of reincidencias.slice(0, 3)) {
    alertas.push({
      codigo: 'PRODUTO_REINCIDENTE',
      severidade: 'medio',
      ordem: Number(r.ocorrencias),
      titulo: `${r.nome_loja}: ${r.produto_descricao} divergiu ${r.ocorrencias} vezes`,
      detalhe: 'Mesma não conformidade repetida na mesma loja dentro da janela de reincidência.',
      href: `/nao-conformidades?loja_id=${r.loja_id}&q=${encodeURIComponent(r.codigo_produto)}`,
    });
  }

  const pesoSeveridade = { critico: 0, alto: 1, medio: 2 };
  return alertas
    .sort((a, b) => (pesoSeveridade[a.severidade] - pesoSeveridade[b.severidade]) || (b.ordem - a.ordem))
    .slice(0, MAX_ALERTAS);
}

function fmt(valor) {
  if (valor === null || valor === undefined) return '—';
  return Number(valor).toFixed(1).replace('.', ',');
}

// ---------------------------------------------------------------------------
// Fila de hoje — o item NOMEADO da aba "Prioridades de hoje"
// ---------------------------------------------------------------------------

/**
 * A terceira lista, e a razão de a aba existir.
 *
 * `derivarPrioridades` acima responde "o que fazer em bloco" ("resolva 3
 * auditorias críticas"); `derivarAlertas` responde "onde está o problema" ("a
 * Loja Centro caiu 17 pontos"). Nenhuma das duas responde **"em qual
 * auditoria eu clico agora"** — é o que esta função faz, a partir das linhas
 * reais de `centralRepo.filaDeAuditorias`.
 *
 * Cada auditoria aberta cai em NO MÁXIMO um motivo de fila (o mais grave), e
 * pode ganhar um segundo item se tiver divergência crítica pendente: são
 * ações diferentes — "destravar a contagem" e "tratar a divergência" — que
 * levam a telas diferentes. Duplicar a mesma auditoria por três motivos
 * distintos transformaria a fila na lista de auditorias que ela não é.
 *
 * As AÇÕES já saem filtradas por permissão aqui, no servidor: um item sem
 * nenhuma ação disponível simplesmente não tem botão, e nunca um botão que
 * levaria a 403. O recorte de QUAIS auditorias aparecem continua vindo do
 * escopo do token na própria query (RN-35).
 */
const MAX_FILA = 25;

/** Teto por motivo: 20 atrasadas empurrando as críticas para fora não prioriza. */
const MAX_POR_MOTIVO = 8;

const dias = (n) => `${n} ${plural(n, 'dia', 'dias')}`;

export function derivarFilaDeHoje(linhas, {
  diasAlerta = 3, diasParado = 7, permissoes = {},
} = {}) {
  const itens = [];

  for (const linha of linhas) {
    const contexto = contextoDaLinha(linha);
    const motivo = motivoDePrazo(contexto, { diasAlerta, diasParado });

    if (motivo) itens.push(comAcoes(motivo, contexto, permissoes));
    const divergencia = motivoDeDivergencia(contexto);
    if (divergencia) itens.push(comAcoes(divergencia, contexto, permissoes));
    const etapa = motivoDeEtapa(contexto);
    if (etapa) itens.push(comAcoes(etapa, contexto, permissoes));
  }

  return limitarPorMotivo(itens.sort((a, b) => b.peso - a.peso)).slice(0, MAX_FILA);
}

/** Traduz a linha do repositório para os cinco fatos que decidem urgência. */
function contextoDaLinha(linha) {
  return {
    loja: {
      id: Number(linha.loja_id), codigo_loja: linha.codigo_loja, nome_loja: linha.nome_loja,
    },
    auditoria: {
      id: Number(linha.id), numero: linha.numero, status: linha.status, tipo: linha.tipo,
    },
    data_prevista: linha.data_prevista,
    atraso: linha.dias_de_atraso === null ? null : Number(linha.dias_de_atraso),
    andamento: linha.dias_em_andamento === null ? null : Number(linha.dias_em_andamento),
    iniciada: linha.iniciada_em !== null,
    criticas: Number(linha.nc_criticas ?? 0),
    divergentes: Number(linha.nc_total ?? 0),
  };
}

/**
 * O motivo de PRAZO — no máximo um por auditoria, do mais grave para o menos.
 *
 * A ordem das quatro condições é a regra de negócio: uma auditoria atrasada
 * também está "em andamento há muito tempo", e listá-la duas vezes por isso
 * transformaria a fila numa lista de sintomas em vez de uma lista de ações.
 */
function motivoDePrazo({ loja, atraso, andamento, iniciada }, { diasAlerta, diasParado }) {
  if (atraso !== null && atraso > 0) {
    return {
      codigo: 'AUDITORIA_ATRASADA',
      severidade: atraso >= diasAlerta ? 'critico' : 'alto',
      peso: 100 + atraso,
      titulo: `Auditoria atrasada — ${loja.nome_loja}`,
      metrica: `${dias(atraso)} em atraso`,
      detalhe: iniciada
        ? 'A contagem começou depois da data prevista e ainda não foi concluída.'
        : 'A data prevista já passou e a contagem não começou.',
      opcoes: { iniciar: !iniciada },
    };
  }

  if (iniciada && andamento !== null && andamento > diasParado) {
    return {
      codigo: 'AUDITORIA_PARADA',
      severidade: 'alto',
      peso: 80 + Math.min(andamento, 90),
      titulo: `Auditoria em andamento há muito tempo — ${loja.nome_loja}`,
      metrica: `${dias(andamento)} em andamento`,
      detalhe: `Acima dos ${dias(diasParado)} esperados entre o início e a conclusão.`,
      opcoes: {},
    };
  }

  if (iniciada || atraso === null) return null;

  if (atraso === 0) {
    return {
      codigo: 'AUDITORIA_PARA_HOJE',
      severidade: 'medio',
      peso: 60,
      titulo: `Iniciar auditoria — ${loja.nome_loja}`,
      metrica: 'Prevista para hoje',
      detalhe: 'A contagem está prevista para hoje e ainda não começou.',
      opcoes: { iniciar: true },
    };
  }

  if (-atraso <= diasAlerta) {
    return {
      codigo: 'AUDITORIA_PROXIMA',
      severidade: 'normal',
      // `atraso` é negativo aqui: quanto mais perto do prazo, maior o peso.
      peso: 40 + atraso,
      titulo: `Auditoria a começar — ${loja.nome_loja}`,
      metrica: `Faltam ${dias(-atraso)}`,
      detalhe: 'A data prevista se aproxima e a contagem ainda não começou.',
      opcoes: { iniciar: true },
    };
  }

  return null;
}

/**
 * O segundo item que uma auditoria pode gerar — e o único caso em que ela
 * aparece duas vezes na fila, porque são AÇÕES diferentes, em telas
 * diferentes: destravar a contagem e tratar a divergência.
 */
function motivoDeDivergencia({ loja, criticas, divergentes }) {
  if (criticas <= 0) return null;

  return {
    codigo: 'DIVERGENCIA_CRITICA',
    severidade: 'critico',
    peso: 110 + Math.min(criticas, 50),
    titulo: `Divergência crítica — ${loja.nome_loja}`,
    metrica: `${criticas} ${plural(criticas, 'produto crítico', 'produtos críticos')}`,
    detalhe: `${divergentes} ${plural(divergentes, 'produto divergente', 'produtos divergentes')} nesta auditoria; reconte os críticos antes de finalizar.`,
    opcoes: { divergencias: true },
  };
}

/**
 * A etapa em que a auditoria espera uma DECISÃO do Gestor: decidir entre
 * recontar e finalizar, ou finalizar. É a tarefa em si, com
 * o botão que leva direto à tela onde ela se resolve — antes o Gestor tinha de
 * lembrar de abrir cada auditoria para descobrir que ela estava esperando por ele.
 */
function motivoDeEtapa({ loja, auditoria }) {
  if (auditoria.status === 'CONTAGEM_FINALIZADA') {
    return {
      codigo: 'DECIDIR_RECONTAGEM',
      severidade: 'alto',
      peso: 105,
      titulo: `Decidir: recontar ou finalizar — ${loja.nome_loja}`,
      metrica: 'Contagem finalizada',
      detalhe: 'A contagem terminou. Reconte os itens divergentes ou finalize a auditoria.',
      opcoes: { divergencias: true },
    };
  }
  // 18/11/2026: sem justificativa nem aprovação, a etapa que sobra é finalizar.
  // AGUARDANDO_* só existe em dado antigo (a migration 058 trouxe para EM_ANALISE).
  if (['EM_ANALISE', 'AGUARDANDO_JUSTIFICATIVA', 'AGUARDANDO_APROVACAO'].includes(auditoria.status)) {
    return {
      codigo: 'FINALIZAR_AUDITORIA',
      severidade: 'alto',
      peso: 95,
      titulo: `Finalizar auditoria — ${loja.nome_loja}`,
      metrica: 'Em análise',
      detalhe: 'A contagem e a recontagem terminaram. Finalize a auditoria para congelar o resultado.',
      opcoes: { encerramento: true },
    };
  }
  return null;
}

function comAcoes(motivo, { loja, auditoria, data_prevista: dataPrevista }, permissoes) {
  const { opcoes, ...item } = motivo;
  return {
    ...item,
    loja,
    auditoria,
    data_prevista: dataPrevista,
    acoes: acoesDaAuditoria(auditoria, loja, permissoes, opcoes),
  };
}

/**
 * Um mesmo motivo não pode ocupar a fila inteira. Sem este corte, uma rede
 * com 30 auditorias atrasadas nunca mostraria a divergência crítica que está
 * na posição 31 — e ela é justamente a que ninguém pode deixar passar.
 */
function limitarPorMotivo(ordenados) {
  const contagem = new Map();
  return ordenados.filter((item) => {
    const n = (contagem.get(item.codigo) ?? 0) + 1;
    contagem.set(item.codigo, n);
    return n <= MAX_POR_MOTIVO;
  });
}

/**
 * `permissoes` é `{ verAuditorias, analisar, iniciar, verLoja }` — booleanos
 * já resolvidos pelo service a partir do principal. A função continua pura
 * (testável sem token) e a decisão continua sendo do servidor.
 */
function acoesDaAuditoria(auditoria, loja, permissoes, { iniciar = false, divergencias = false, encerramento = false } = {}) {
  const acoes = [];

  if (encerramento && permissoes.analisar) {
    acoes.push({ rotulo: 'Finalizar auditoria', href: `/auditorias/${auditoria.id}/encerramento`, principal: true });
  }

  if (divergencias && permissoes.analisar) {
    acoes.push({ rotulo: 'Ver divergências', href: `/auditorias/${auditoria.id}/divergencias`, principal: true });
  }
  if (iniciar && permissoes.iniciar && permissoes.verAuditorias) {
    acoes.push({ rotulo: 'Abrir para iniciar', href: `/auditorias/${auditoria.id}`, principal: !divergencias });
  }
  if (permissoes.verAuditorias) {
    acoes.push({ rotulo: 'Ver auditoria', href: `/auditorias/${auditoria.id}`, principal: !acoes.length });
  }
  if (permissoes.verLoja) {
    acoes.push({ rotulo: 'Ver loja', href: `/lojas/${loja.id}/historico`, principal: !acoes.length });
  }

  // "Abrir para iniciar" e "Ver auditoria" levam à mesma tela; manter as duas
  // seria oferecer o mesmo clique com dois nomes.
  return acoes.filter((acao, i, todas) => todas.findIndex((o) => o.href === acao.href) === i);
}

export default { derivarPrioridades, derivarAlertas, derivarFilaDeHoje };