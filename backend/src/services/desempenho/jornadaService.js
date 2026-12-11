import jornadaRepo from '../../repositories/jornada.repository.js';
import configService from '../config/configService.js';
import { CHAVES } from '../../config/parametros.js';
import { withTransaction } from '../../config/database.js';
import logger from '../../config/logger.js';
import {
  EVENTO,
  FASES,
  JANELA_INATIVIDADE_PADRAO_SEG,
  VERSAO_CALCULO,
  calcularEtapas,
  calcularJornada,
  faseDoStatus,
  instanteConfiavel,
  rotularEvento,
} from '../calculo/jornada.js';

/**
 * Derivação da jornada — o ÚNICO caminho que escreve tempo no banco.
 *
 * Nenhuma rota HTTP chama isto com números vindos do cliente. A entrada é
 * sempre um id de auditoria; tudo o mais sai dos eventos que já estão
 * gravados. É essa assimetria que responde à seção 42: não existe payload
 * `{ "duration": 120 }` a ser aceito ou recusado, porque não existe endpoint
 * que receba duração.
 *
 * ## Quando o recálculo roda
 *
 * Sob demanda, não por gatilho. A alternativa — recalcular a cada leitura
 * sincronizada — colocaria um UNION de três tabelas no caminho crítico da
 * contagem, que é justamente a operação que precisa ser rápida no coletor com
 * rede ruim. Aqui o preço é pago quando alguém abre um indicador, e só para
 * as auditorias que ainda não têm resultado na versão corrente da regra.
 *
 * O efeito colateral bom disso é a seção 51: as auditorias de agosto, que
 * aconteceram muito antes deste módulo existir, entram no cálculo na primeira
 * vez que alguém abre "Meu Desempenho". Nada é inventado — os eventos sempre
 * estiveram lá, só ninguém tinha lido como jornada.
 */

/** Segundos por minuto, nomeado porque aparece em três conversões distintas. */
const MIN = 60;

/**
 * Resolve os parâmetros de cálculo no escopo da auditoria.
 *
 * `configService.resolver` aplica a cascata GLOBAL > REGIONAL > LOJA >
 * AUDITORIA, então uma loja pode ter janela diferente da rede sem que nada
 * aqui saiba disso.
 */
async function parametros(auditoria) {
  const contexto = { lojaId: auditoria.loja_id, auditoriaId: auditoria.id };
  const janelaMin = await configService.resolverNumero(
    CHAVES.DESEMPENHO_JANELA_INATIVIDADE_MIN,
    contexto,
    JANELA_INATIVIDADE_PADRAO_SEG / MIN,
  );
  const toleranciaMin = await configService.resolverNumero(
    CHAVES.DESEMPENHO_TOLERANCIA_RELOGIO_MIN,
    contexto,
    15,
  );
  return {
    janelaInatividadeSeg: Math.max(1, Math.round(janelaMin * MIN)),
    toleranciaSeg: Math.max(0, Math.round(toleranciaMin * MIN)),
  };
}

/**
 * Constrói os intervalos de macro-etapa a partir das transições reais.
 *
 * Não usa os carimbos de `auditorias` de propósito. Uma auditoria devolvida
 * para recontagem passa DUAS vezes pela fase de contagem, e as colunas
 * `iniciada_em`/`contagem_finalizada_em` guardam só uma dessas passagens —
 * atribuir o segundo trecho de contagem à fase de análise seria um erro
 * silencioso justamente nas auditorias mais trabalhosas.
 *
 * O primeiro intervalo começa em `created_at` com o status inicial, porque a
 * primeira transição registrada é a SAÍDA de RASCUNHO, não a entrada nele.
 */
function intervalosDeFase(auditoria, transicoes) {
  const marcos = [];

  const statusInicial = transicoes[0]?.status_anterior ?? auditoria.status;
  marcos.push({ status: statusInicial, desde: auditoria.created_at });
  for (const t of transicoes) {
    marcos.push({ status: t.status_novo, desde: t.created_at });
  }

  const intervalos = [];
  for (let i = 0; i < marcos.length; i += 1) {
    const fase = faseDoStatus(marcos[i].status);
    if (!fase) continue;
    intervalos.push({
      fase,
      inicio: marcos[i].desde,
      // O último intervalo fica aberto: a auditoria ainda está nele.
      fim: marcos[i + 1]?.desde ?? null,
    });
  }
  return intervalos;
}

/** A fase em que um instante caiu. `null` fora de qualquer intervalo. */
function faseNoInstante(intervalos, instante) {
  for (const intervalo of intervalos) {
    const depoisDoInicio = instante >= intervalo.inicio;
    const antesDoFim = intervalo.fim === null || instante < intervalo.fim;
    if (depoisDoInicio && antesDoFim) return intervalo.fase;
  }
  return null;
}

/**
 * Normaliza um evento cru em `{ instante, tipo, ... }`.
 *
 * É aqui que a política de relógios da seção 37 é aplicada, e só aqui — o
 * resto do módulo trabalha com um instante só e não precisa saber que existiam
 * dois.
 */
function normalizar(linha, { auditoria, toleranciaSeg }) {
  const registrado = linha.instante_servidor;
  const lido = linha.instante_dispositivo;

  const { instante, ajustado } = instanteConfiavel({
    lidoEm: lido,
    registradoEm: registrado,
    limiteInferior: auditoria.iniciada_em ?? auditoria.created_at,
    toleranciaSeg,
  });

  return {
    usuario_id: Number(linha.usuario_id),
    tipo: linha.tipo,
    instante,
    ajustado,
    area_id: linha.area_id === null ? null : Number(linha.area_id),
    produto_id: linha.produto_id === null ? null : Number(linha.produto_id),
    status_novo: linha.status_novo,
  };
}

/**
 * Recalcula a jornada de uma auditoria inteira, para todos os participantes.
 *
 * Idempotente: rodar duas vezes sobre os mesmos eventos produz exatamente as
 * mesmas linhas. É o que permite chamá-la sem cerimônia sempre que houver
 * dúvida sobre a atualidade do agregado.
 */
export async function recalcularAuditoria(auditoriaId, { client } = {}) {
  const executar = async (cx) => {
    const auditoria = await jornadaRepo.contextoDaAuditoria(auditoriaId, { client: cx });
    if (!auditoria) return [];

    const { janelaInatividadeSeg, toleranciaSeg } = await parametros(auditoria);

    // Sequencial, não `Promise.all`: as três consultas usam o MESMO client de
    // transação, e uma conexão do PostgreSQL executa um comando por vez —
    // disparar as três juntas apenas empilha no driver em vez de paralelizar
    // (mesma regra documentada em `encerramentoService.avaliarPendencias`).
    const crus = await jornadaRepo.eventosDaAuditoria(auditoriaId, { client: cx });
    const transicoes = await jornadaRepo.transicoesDaAuditoria(auditoriaId, { client: cx });
    const areas = await jornadaRepo.areasDaAuditoria(auditoriaId, { client: cx });

    if (crus.length === 0) {
      // Sem evento nenhum não há jornada. Grava-se a ausência apagando o que
      // porventura existia, em vez de deixar um agregado antigo no lugar.
      await jornadaRepo.salvarSessoes(auditoriaId, [], { client: cx });
      return [];
    }

    const fases = intervalosDeFase(auditoria, transicoes);
    const areaPorId = new Map(areas.map((a) => [Number(a.id), a]));

    // Agrupa por auditor. O SQL já veio ordenado por instante, e agrupar
    // preservando essa ordem evita reordenar cada grupo depois.
    const porUsuario = new Map();
    for (const linha of crus) {
      const evento = normalizar(linha, { auditoria, toleranciaSeg });
      if (!porUsuario.has(evento.usuario_id)) porUsuario.set(evento.usuario_id, []);
      porUsuario.get(evento.usuario_id).push(evento);
    }

    const sessoes = [];
    for (const [usuarioId, eventos] of porUsuario) {
      // O ajuste de relógio pode ter movido um evento para trás do anterior:
      // a ordenação do SQL foi feita sobre `registrado_em`, não sobre o
      // instante escolhido. Reordenar aqui é obrigatório, senão um vão
      // negativo apareceria no cálculo.
      eventos.sort((a, b) => a.instante - b.instante);

      const jornada = calcularJornada(eventos, { janelaInatividadeSeg });
      if (!jornada) continue;

      const scans = eventos.filter((e) => e.tipo === EVENTO.SCAN);
      const produtos = new Set();
      const areasVistas = new Set();
      let descartados = 0;
      for (const evento of eventos) {
        if (evento.produto_id) produtos.add(evento.produto_id);
        if (evento.area_id) areasVistas.add(evento.area_id);
        if (evento.ajustado) descartados += 1;
      }

      const etapasFase = calcularEtapas(eventos, {
        janelaInatividadeSeg,
        chaveDe: (e) => faseNoInstante(fases, e.instante)?.chave ?? null,
        rotuloDe: (chave) => FASES.find((f) => f.chave === chave)?.rotulo ?? chave,
        ordemDe: (chave) => FASES.find((f) => f.chave === chave)?.ordem ?? 99,
      }).map((e) => ({ ...e, escopo: 'FASE' }));

      // Áreas só quando a auditoria de fato usa áreas. Sem isso, toda
      // auditoria ganharia uma etapa "GERAL" solitária que não informa nada.
      const etapasArea = auditoria.usa_areas
        ? calcularEtapas(eventos, {
          janelaInatividadeSeg,
          chaveDe: (e) => e.area_id,
          rotuloDe: (chave) => areaPorId.get(Number(chave))?.nome ?? `Área ${chave}`,
          ordemDe: (chave) => areaPorId.get(Number(chave))?.ordem ?? 99,
        }).map((e) => ({ ...e, escopo: 'AREA' }))
        : [];

      sessoes.push({
        usuario_id: usuarioId,
        primeiro_evento_em: jornada.primeiro,
        ultimo_evento_em: jornada.ultimo,
        segundos_total: jornada.segundos_total,
        segundos_ativo: jornada.segundos_ativo,
        segundos_inativo: jornada.segundos_inativo,
        segundos_pausa: jornada.segundos_pausa,
        eventos: eventos.length,
        scans: scans.length,
        produtos_distintos: produtos.size,
        areas: areasVistas.size,
        eventos_descartados: descartados,
        janela_inatividade_seg: janelaInatividadeSeg,
        etapas: [...etapasFase, ...etapasArea],
      });
    }

    return jornadaRepo.salvarSessoes(auditoriaId, sessoes, { client: cx });
  };

  // `SET LOCAL` do gatilho exige transação própria. Quando já se está dentro
  // de uma, reaproveita — recalcular no encerramento deve entrar no mesmo
  // COMMIT do encerramento, não num segundo que pode falhar sozinho.
  return client ? executar(client) : withTransaction(executar);
}

/**
 * Garante que um conjunto de auditorias tem jornada calculada na regra atual.
 *
 * Chamado antes das leituras agregadas. O limite existe porque a primeira
 * abertura da tela num sistema com anos de histórico varreria tudo de uma vez:
 * melhor calcular as mais recentes agora, responder rápido, e deixar as
 * demais para as próximas aberturas — a alternativa é um timeout na estreia
 * do módulo.
 *
 * Falha de recálculo NÃO derruba a leitura: o indicador aparece com o que já
 * existe e o erro vai para o log. Uma auditoria com dado estranho não pode
 * tirar a tela inteira do ar.
 */
export async function garantirCalculo({ usuarioId = null, limite = 25 } = {}) {
  const pendentes = await jornadaRepo.auditoriasPendentesDeCalculo({ usuarioId, limite });
  let calculadas = 0;

  for (const auditoriaId of pendentes) {
    try {
      await recalcularAuditoria(auditoriaId);
      calculadas += 1;
    } catch (erro) {
      logger.error(
        { err: erro, auditoriaId },
        '[jornada] falha ao calcular a jornada da auditoria',
      );
    }
  }

  return { pendentes: pendentes.length, calculadas, restantes: pendentes.length - calculadas };
}

/**
 * A timeline cronológica de UMA auditoria (Fase 9, seções 11 e 12).
 *
 * Diferente de `recalcularAuditoria` (que AGREGA os eventos em sessões e
 * etapas para o cálculo de tempo), aqui os eventos ficam INDIVIDUAIS e
 * ordenados — é a matéria-prima da timeline e do replay, não um resumo dela.
 * As duas funções leem a mesma fonte (`jornadaRepo.eventosDaAuditoria`) para
 * nunca divergir sobre o que de fato aconteceu.
 *
 * Não é persistida em lugar nenhum — diferente da jornada agregada, calcular
 * de novo a cada abertura é barato (é a mesma UNION, sem o trabalho extra de
 * particionar em ativo/inativo) e a timeline não precisa ser consultada por
 * outras telas, então não há por que pagar o custo de manter uma cópia.
 */
export async function timelineDaAuditoria(auditoriaId) {
  const auditoria = await jornadaRepo.contextoDaAuditoria(auditoriaId);
  if (!auditoria) return [];

  const { toleranciaSeg } = await parametros(auditoria);

  const [crus, areas] = await Promise.all([
    jornadaRepo.eventosDaAuditoria(auditoriaId),
    jornadaRepo.areasDaAuditoria(auditoriaId),
  ]);
  if (!crus.length) return [];

  const areaPorId = new Map(areas.map((a) => [Number(a.id), a]));
  const usuarioIds = [...new Set(crus.map((l) => Number(l.usuario_id)))];
  const nomes = await jornadaRepo.nomesDosUsuarios(usuarioIds);

  const eventos = crus
    .map((linha) => normalizar(linha, { auditoria, toleranciaSeg }))
    .sort((a, b) => a.instante - b.instante);

  return eventos.map((evento) => ({
    instante: evento.instante,
    tipo: evento.tipo,
    usuario_id: evento.usuario_id,
    usuario_nome: nomes.get(evento.usuario_id) ?? null,
    area_nome: evento.area_id ? (areaPorId.get(evento.area_id)?.nome ?? null) : null,
    relogio_ajustado: evento.ajustado,
    rotulo: rotularEvento(evento, { areaNome: areaPorId.get(evento.area_id)?.nome }),
  }));
}

export default {
  recalcularAuditoria, garantirCalculo, timelineDaAuditoria, VERSAO_CALCULO,
};
