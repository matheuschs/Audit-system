import centralRepo from '../../repositories/central.repository.js';
import ncRepo from '../../repositories/naoConformidade.repository.js';
import permissaoService from '../auth/permissaoService.js';
import cacheService from '../cache/cacheService.js';
import equipeService from '../desempenho/equipeService.js';
import jornadaService from '../desempenho/jornadaService.js';
import organizacaoService from '../desempenho/organizacaoService.js';
import naoConformidadeService from '../tratativa/naoConformidadeService.js';
import { PERM } from '../../config/constants.js';
import env from '../../config/env.js';
import {
  assinaturaDoRecorte, escopoDeAuditoria, montarEscopoDaView, recorteCompleto,
} from '../calculo/recorte.js';
import { comparar } from './comparacao.js';
import { derivarPrioridades } from './prioridades.js';
import { granularidadeDe } from './granularidade.js';
import {
  montarImpacto, montarPlano, montarReincidenciaDoPeriodo,
} from './blocosExecutivos.js';
import {
  inteiro, montarAuditorias, montarEscopo, montarEscopoDeLoja, montarLojas,
  montarReincidencias, parametros, resumirAtencao,
} from './comuns.js';

/**
 * Central de Auditoria — o DASHBOARD.
 *
 * ## O que ela é, e o que deliberadamente não é
 *
 * A Central responde, em poucos segundos e sem navegação: qual o tamanho da
 * operação, o que mudou em relação ao período anterior, onde está o problema
 * e como vai o desempenho. Ela **não** é uma segunda versão das outras telas:
 * não devolve lista de auditorias, nem de divergências, nem de tratativas,
 * nem de lojas, nem o ranking completo de auditores, nem trilha de atividade.
 * Cada uma dessas coisas tem página própria, e repetir a tabela aqui só
 * criaria dois lugares para o mesmo dado divergir.
 *
 * O que sai daqui é sempre AGREGADO, SÉRIE ou uma amostra curta e nomeada (as
 * três maiores quedas, os cinco primeiros do ranking) que existe para dizer
 * PARA ONDE ir.
 *
 * A LISTA de prioridades saiu daqui e virou `/central/prioridades`
 * (`filaService.js`) — a aba "Prioridades de hoje". O que ficou é o contador
 * por severidade, o suficiente para o Dashboard dizer que há algo a fazer e
 * entregar o link.
 *
 * ## Onde cada número é calculado
 *
 * Nenhum indicador nasce aqui. A Central chama os mesmos serviços/repositórios
 * que as telas de detalhe usam, para que clicar num cartão nunca leve a uma
 * lista com total diferente:
 *
 *   · não conformidades   → `ncRepo.resumo` (o MESMO da página)
 *   · reincidência        → `ncRepo.reincidencias` (a MESMA da página)
 *   · desempenho da equipe→ `equipeService.resumoEquipe` (o MESMO da página)
 *   · funil, conformidade, série e saúde por loja → `central.repository`
 *
 * ## Autorização
 *
 * `indicador.visualizar` — a MESMA permissão do painel executivo, e não uma
 * nova. Ela já separa exatamente quem o negócio manda separar: ADMIN,
 * GESTOR_AUDITORIA, GESTOR_LOJA e DIRETORIA têm; o AUDITOR não tem, e por
 * isso recebe 403 do servidor — não "a tela escondida".
 *
 * O RECORTE dentro dela é `permissaoService.filtroEscopoSql` (RN-35),
 * aplicado em toda consulta. Nenhum parâmetro do cliente amplia esse recorte
 * — `loja_id`/`regional_id` só RESTRINGEM o que o escopo já permitia, porque
 * entram como mais uma condição do mesmo WHERE.
 *
 * O bloco de desempenho da equipe é a única parte com autorização própria:
 * exige `desempenho.equipe_visualizar`. A DIRETORIA propositalmente não tem
 * essa permissão (ver `config/constants.js`) — a lista plana de auditores é
 * justamente o que a hierarquia Gestor → Equipe → Auditor existe para evitar.
 */

function chaveCache(f, principal) {
  return [
    'central:panorama',
    cacheService.chaveEscopo(principal),
    // `chaveEscopo` sozinha NÃO basta: ADMIN e DIRETORIA têm o mesmo escopo
    // (global) e a mesma assinatura, mas respostas diferentes — o bloco de
    // equipe depende de `desempenho.equipe_visualizar`, que só um dos dois
    // tem. Sem este sufixo, a Diretoria recebia do cache a resposta do ADMIN.
    // Regra que fica: bloco condicionado a PERMISSÃO entra na chave.
    permissaoService.temPermissao(principal, PERM.DESEMPENHO_EQUIPE_VISUALIZAR) ? 'E1' : 'E0',
    permissaoService.temPermissao(principal, PERM.DESEMPENHO_ORGANIZACAO_VISUALIZAR) ? 'G1' : 'G0',
    // O bloco de equipe do Gestor de Auditoria é o das auditorias em que ELE é
    // o gestor (`escopoDoGestor` filtra por `principal.sub`): dois gestores com
    // o mesmo alcance e as mesmas permissões têm respostas diferentes. Regra
    // que fica: recorte que depende do USUÁRIO põe o usuário na chave.
    equipeService.recortePessoalDoGestor(principal) ? `U${principal.sub}` : 'U0',
    assinaturaDoRecorte(f),
  ].join(':');
}

// ---------------------------------------------------------------------------

export async function panorama(filtros, principal) {
  const recorte = recorteCompleto(filtros);
  return cacheService.obterOuCarregar(
    chaveCache(recorte, principal),
    env.CACHE_TTL_DASHBOARD_SEGUNDOS,
    () => montarPanorama(recorte, principal),
  );
}

async function montarPanorama(recorte, principal) {
  const cfg = await parametros();
  const escopo = escopoDeAuditoria(principal);
  const escopoMv = montarEscopoDaView(principal);
  const escopoFiltros = montarEscopo(principal);
  const granularidade = granularidadeDe(recorte.periodo, {
    inicio: recorte.periodoInicio, fim: recorte.periodoFim,
  });

  // O "Tempo médio de auditoria" lê o tempo ativo da jornada, que é um
  // derivado calculado sob demanda. Sem isto, uma auditoria finalizada sem
  // ninguém abrir "Meu Desempenho" depois ficaria fora da média (ou com a
  // jornada parcial de quando foi aberta no meio da contagem). Falha de
  // recálculo não derruba a tela — `garantirCalculo` só registra no log.
  await jornadaService.garantirCalculo({ limite: 30 });

  // Oito consultas, todas em paralelo (`pool.query`, conexões independentes).
  // As que entraram com o Dashboard — série temporal, operação e reincidência
  // do período — são agregações no BANCO, não linhas trazidas
  // para somar em JavaScript: um gráfico de 90 dias por semana custa uma
  // varredura, não noventa.
  const [
    auditorias, conformidade, naoConformidades, lojasBrutas, reincidencias,
    serie, operacaoBruta, reincidenciaPeriodo,
  ] = await Promise.all([
    centralRepo.panoramaAuditorias(recorte, escopo, { diasAlerta: cfg.diasAlerta }),
    centralRepo.conformidade(recorte, escopo),
    ncRepo.resumo(recorte, escopoFiltros),
    centralRepo.saudeLojas(recorte, escopo),
    ncRepo.reincidencias(escopoMv, recorte, {
      minOcorrencias: cfg.minOcorrencias, janelaMeses: cfg.janelaMeses, limite: 10,
    }),
    centralRepo.serieTemporal(recorte, escopo, { granularidade }),
    centralRepo.operacao(recorte, escopo, { escopoLojas: montarEscopoDeLoja(principal) }),
    centralRepo.reincidenciaDoPeriodo(recorte, escopo, {
      minOcorrencias: cfg.minOcorrencias, janelaMeses: cfg.janelaMeses,
    }),
  ]);

  const lojas = montarLojas(lojasBrutas, reincidencias, cfg.pesosSaude);
  const nc = naoConformidadeService.montarResumo(naoConformidades);

  const blocos = {
    auditorias: montarAuditorias(auditorias, cfg.diasAlerta),
    naoConformidades: nc,
    lojas,
    reincidencias: montarReincidencias(reincidencias),
  };

  return {
    periodo: {
      tipo: recorte.periodo,
      inicio: recorte.periodoInicio,
      fim: recorte.periodoFim,
      anterior_inicio: recorte.anteriorInicio,
      anterior_fim: recorte.anteriorFim,
    },
    filtros_aplicados: {
      regional_id: recorte.regionalId, loja_id: recorte.lojaId, marca_id: recorte.marcaId,
      uf: recorte.uf, auditor_id: recorte.auditorId, criticidade: recorte.criticidade,
      status: recorte.status,
    },
    parametros: {
      dias_alerta: cfg.diasAlerta,
      reincidencia_min_ocorrencias: cfg.minOcorrencias,
      reincidencia_janela_meses: cfg.janelaMeses,
    },
    // A LISTA de prioridades mudou de tela: virou `/central/prioridades`, a
    // aba de ação. O que fica aqui é o CONTADOR por severidade e o item de
    // topo — o suficiente para o Dashboard dizer "há 3 coisas críticas hoje"
    // e entregar o link, sem voltar a ser uma segunda tela de pendências.
    atencao: resumirAtencao(derivarPrioridades(blocos)),
    auditorias: blocos.auditorias,
    plano: montarPlano(auditorias),
    operacao: montarOperacao(operacaoBruta),
    evolucao: { granularidade, pontos: montarSerie(serie) },
    conformidade: montarConformidade(conformidade),
    nao_conformidades: {
      ...resumoDeNaoConformidades(nc),
      reincidencia: montarReincidenciaDoPeriodo(reincidenciaPeriodo),
    },
    impacto_financeiro: montarImpacto(nc, conformidade),
    saude_organizacao: montarSaudeOrganizacao(lojas),
    ...(await montarDesempenho(principal, recorte)),
    gerado_em: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Blocos — todos AGREGADOS
// ---------------------------------------------------------------------------

/**
 * Alcance da operação no período — as três perguntas de "tamanho" do pedido
 * (quantas lojas, quantos produtos, quantos auditores).
 *
 * `lojas_no_escopo` é o denominador honesto de "lojas auditadas": 12 lojas
 * auditadas só significa alguma coisa contra o total que este usuário
 * alcança. Sem ele o cartão seria um número solto — exatamente o que o pedido
 * manda evitar ao exigir comparação e não soma isolada.
 */
function montarOperacao(linha) {
  const lojas = inteiro(linha.lojas_auditadas);
  const noEscopo = inteiro(linha.lojas_no_escopo);

  const produtividade = razao(linha.concluidas_periodo, linha.auditores_no_periodo);

  return {
    lojas_auditadas: lojas,
    lojas_no_escopo: noEscopo,
    cobertura_percentual: noEscopo > 0 ? (lojas / noEscopo) * 100 : null,
    tendencia_lojas: comparar(linha.lojas_auditadas, linha.lojas_auditadas_anterior),
    produtos_auditados: inteiro(linha.produtos_auditados),
    produtos_divergentes: inteiro(linha.produtos_divergentes),
    tendencia_produtos: comparar(linha.produtos_auditados, linha.produtos_auditados_anterior),
    auditores_ativos: inteiro(linha.auditores_ativos),
    auditores_no_periodo: inteiro(linha.auditores_no_periodo),
    produtividade,
    // Mais entrega por pessoa é melhor — `maior_melhor` é o padrão, explicitado
    // aqui porque a leitura não é óbvia num nome como "produtividade".
    tendencia_produtividade: comparar(
      produtividade,
      razao(linha.concluidas_anterior, linha.auditores_no_anterior),
    ),
  };
}

/**
 * Auditorias concluídas por auditor.
 *
 * Sem auditor no recorte não há produtividade — `null`, e não `0`: zero
 * afirmaria que a equipe não entregou nada, quando o fato é que não havia
 * equipe contando. É a mesma distinção que `conformidade` e
 * `aderencia_plano_percentual` já fazem. Com auditor mas sem auditoria
 * finalizada o resultado é `0`, que aí é verdade.
 *
 * `comparar()` já devolve `direcao: null` quando um dos lados é `null`, então a
 * tela diz "sem período anterior para comparar" em vez de inventar uma seta.
 */
function razao(numerador, denominador) {
  const den = Number(denominador);
  if (!Number.isFinite(den) || den <= 0) return null;
  return Number(numerador) / den;
}

/**
 * A série do gráfico de evolução. Números já convertidos (o driver devolve
 * `numeric` como string) e `conformidade` preservando `null` — bucket sem
 * auditoria finalizada é um BURACO na linha, não um zero: desenhar zero ali
 * faria a conformidade "despencar" todo fim de semana.
 */
function montarSerie(linhas) {
  return linhas.map((p) => ({
    instante: p.instante,
    criadas: inteiro(p.criadas),
    concluidas: inteiro(p.concluidas),
    divergencias: inteiro(p.divergencias),
    conformidade: p.conformidade === null ? null : Number(p.conformidade),
    // Grão de ITEM, o mesmo de `nao_conformidades`/`impacto_financeiro`: a
    // soma dos pontos fecha com os cartões (sem filtro de status).
    nao_conformidades: inteiro(p.nao_conformidades),
    criticas: inteiro(p.criticas),
    faltas_custo: Number(p.faltas_custo ?? 0),
    sobras_custo: Number(p.sobras_custo ?? 0),
  }));
}

function montarConformidade(linha) {
  return {
    ...comparar(linha.conformidade, linha.conformidade_anterior),
    total_skus: inteiro(linha.total_skus),
    unidades: inteiro(linha.unidades_base),
    skus_divergentes: inteiro(linha.skus_divergentes),
    auditorias: inteiro(linha.auditorias),
  };
}

/**
 * Só os contadores por gravidade — a distribuição detalhada, as causas e a
 * lista são da página de Não Conformidades. `risco` é uma leitura desses
 * mesmos números: "risco alto" é criticidade ALTA+CRÍTICA, não uma
 * classificação nova nem um módulo próprio.
 */
function resumoDeNaoConformidades(resumo) {
  return {
    total: resumo.total,
    tendencia: resumo.tendencia,
    criticas: resumo.criticas,
    criticas_anterior: resumo.criticas_anterior,
    tendencia_criticas: comparar(resumo.criticas, resumo.criticas_anterior, { sentido: 'menor_melhor' }),
    recentes: resumo.recentes,
    risco: {
      alto: resumo.criticas + resumo.altas,
      medio: resumo.medias,
      baixo: resumo.baixas,
    },
    valor_absoluto_custo: resumo.valor_absoluto_custo,
  };
}

/**
 * Saúde da ORGANIZAÇÃO — contadores por faixa e amostras curtas.
 *
 * A tabela loja a loja saiu daqui: quem quer a lista vai para `/lojas`, quem
 * quer o histórico de uma vai para `/lojas/:id/historico`. O que fica é o que
 * a Central precisa dizer — quantas estão bem, quantas não, e quais mudaram
 * de patamar — porque isso é o que decide para onde o gestor vai olhar. É
 * também o "lojas com melhor × pior desempenho" que o pedido lista entre as
 * comparações obrigatórias.
 *
 * `criticas_lista` e `quedas` NÃO são o mesmo conjunto: uma é por NÍVEL, a
 * outra por VARIAÇÃO. Uma loja pode liderar e estar caindo — e é exatamente
 * essa que precisa ser vista antes de sair do topo.
 */
function montarSaudeOrganizacao(lojas) {
  const porFaixa = { SAUDAVEL: 0, ATENCAO: 0, CRITICO: 0 };
  let semDados = 0;
  for (const loja of lojas) {
    const codigo = loja.saude.faixa?.codigo;
    if (!codigo) semDados += 1;
    else porFaixa[codigo] += 1;
  }

  const resumido = (l) => ({
    loja_id: l.loja_id,
    codigo_loja: l.codigo_loja,
    nome_loja: l.nome_loja,
    conformidade: l.conformidade,
    variacao: l.tendencia.variacao,
    saude: l.saude.indice,
    faixa: l.saude.faixa?.codigo ?? null,
  });

  const comVariacao = lojas.filter((l) => l.tendencia.variacao !== null);
  const comIndice = lojas.filter((l) => l.saude.faixa?.codigo);

  return {
    total_lojas: lojas.length,
    conformes: porFaixa.SAUDAVEL,
    atencao: porFaixa.ATENCAO,
    criticas: porFaixa.CRITICO,
    sem_dados: semDados,
    quedas: comVariacao
      .filter((l) => l.tendencia.variacao < 0)
      .sort((a, b) => a.tendencia.variacao - b.tendencia.variacao)
      .slice(0, 3)
      .map(resumido),
    melhorias: comVariacao
      .filter((l) => l.tendencia.variacao > 0)
      .sort((a, b) => b.tendencia.variacao - a.tendencia.variacao)
      .slice(0, 3)
      .map(resumido),
    criticas_lista: lojas
      .filter((l) => l.saude.faixa?.codigo === 'CRITICO')
      .sort((a, b) => a.saude.indice - b.saude.indice)
      .slice(0, 3)
      .map(resumido),
    // O gráfico "melhores × piores" do Dashboard precisa dos DOIS extremos da
    // MESMA régua (o índice de saúde) — quedas e melhorias respondem outra
    // pergunta. Cinco de cada lado: o suficiente para comparar, longe de
    // virar a listagem de lojas que `/lojas` já é.
    melhores: [...comIndice]
      .sort((a, b) => b.saude.indice - a.saude.indice)
      .slice(0, 5)
      .map(resumido),
    piores: [...comIndice]
      .sort((a, b) => a.saude.indice - b.saude.indice)
      .slice(0, 5)
      .map(resumido),
    // "Lojas com mais divergências" — uma TERCEIRA régua, e não uma variação
    // das duas acima: `piores` ordena pelo índice de saúde (que combina seis
    // dimensões) e `quedas` pela variação. Esta ordena pelo volume bruto de não
    // conformidades, que é o que decide para onde mandar gente contar de novo.
    //
    // Uma loja grande pode liderar em volume e continuar saudável em
    // proporção — por isso o índice viaja junto, para a tela não ler "mais
    // divergências" como "pior loja".
    //
    // Sai do mesmo `saudeLojas` já carregado (nenhuma consulta nova) e o corte
    // por escopo é o daquela query.
    mais_divergencias: lojas
      .filter((l) => l.nao_conformidades > 0)
      .sort((a, b) => b.nao_conformidades - a.nao_conformidades)
      .slice(0, 5)
      .map((l) => ({ ...resumido(l), nao_conformidades: l.nao_conformidades })),
  };
}

/**
 * Desempenho da equipe — os agregados e uma AMOSTRA curta para comparação.
 *
 * A amostra (`top`) é o limite deliberado desta seção: os cinco primeiros do
 * ranking, com as quatro medidas que o pedido lista (volume, tempo médio,
 * conclusão, qualidade), o bastante para o gráfico comparativo responder
 * "quem está puxando e quem está travando". O RANKING inteiro, a paginação, o
 * perfil de cada auditor e o feedback continuam em `/desempenho/equipe` —
 * repetir a tabela aqui recriaria a duplicação que esta tela existe para
 * remover.
 *
 * `MAX_EQUIPE` é o teto, não uma preferência de layout: uma barra por auditor
 * numa equipe de 40 pessoas não é um gráfico comparativo, é a mesma tabela
 * desenhada de lado.
 *
 * Reaproveita `equipeService.resumoEquipe` — a MESMA função daquela tela, com
 * o MESMO escopo e a MESMA fórmula de ranking — então os dois números nunca
 * divergem.
 *
 * `null` (não uma lista vazia) quando o perfil não tem
 * `desempenho.equipe_visualizar`: a tela precisa distinguir "sua equipe não
 * atuou no período" de "você não tem acesso a esta informação" — a DIRETORIA
 * cai no segundo caso por decisão de hierarquia, não por falta de dado. O
 * corte é do SERVIDOR: sem a permissão os nomes não saem daqui, então nenhuma
 * manipulação de requisição os alcança.
 */
const MAX_EQUIPE = 5;

/**
 * Quem navega a organização (Administrador e Diretoria) vê os GESTORES — cada
 * um com os mesmos agregados da tela da equipe dele; quem acompanha a própria
 * equipe (Gestor de Auditoria/de Loja) continua vendo os auditores dela.
 */
async function montarDesempenho(principal, recorte) {
  if (permissaoService.temPermissao(principal, PERM.DESEMPENHO_ORGANIZACAO_VISUALIZAR)) {
    const gestores = await organizacaoService.resumoPorGestor(principal, {
      periodo: recorte.periodo, de: recorte.de, ate: recorte.ate,
    });
    return { equipe: null, gestores };
  }
  return { equipe: await montarEquipe(principal, recorte), gestores: null };
}

async function montarEquipe(principal, recorte) {
  if (!permissaoService.temPermissao(principal, PERM.DESEMPENHO_EQUIPE_VISUALIZAR)) return null;

  const resumo = await equipeService.resumoEquipe(principal, {
    periodo: recorte.periodo, de: recorte.de, ate: recorte.ate,
  });
  const total = resumo.agregados.total_auditorias ?? 0;
  const auditores = resumo.auditores ?? [];

  return {
    total_auditores: resumo.agregados.total_auditores,
    total_auditorias: total,
    total_atrasadas: resumo.agregados.total_atrasadas,
    no_prazo_percentual: total > 0
      ? ((total - resumo.agregados.total_atrasadas) / total) * 100
      : null,
    qualidade_media: resumo.agregados.qualidade_media,
    top: auditores.slice(0, MAX_EQUIPE).map(resumirAuditor),
    total_no_ranking: auditores.length,
  };
}

/** Só as quatro medidas dos gráficos — nada do perfil completo do auditor. */
function resumirAuditor(linha) {
  const a = linha.resumo.auditorias;
  return {
    usuario_id: linha.usuario_id,
    usuario_nome: linha.usuario_nome,
    posicao: linha.posicao,
    auditorias: a.total,
    concluidas: a.concluidas,
    atrasadas: a.atrasadas,
    conclusao_percentual: a.total > 0 ? (a.concluidas / a.total) * 100 : null,
    tempo_medio_seg: linha.resumo.tempo.medio_total_seg,
    qualidade: linha.resumo.qualidade,
  };
}

export default { panorama };
