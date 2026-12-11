import { ACAO_LOG } from '../../config/constants.js';
import { withTransaction } from '../../config/database.js';
import {
  ConflitoError,
  NaoEncontradoError,
  RegraNegocioError,
} from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import contagemRepo from '../../repositories/contagem.repository.js';
import scanRepo from '../../repositories/scan.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import pausaRepo from '../../repositories/pausaPessoal.repository.js';
import auditoriaService from '../auditoria/auditoriaService.js';
import setoresService from '../auditoria/setoresService.js';
import { STATUS } from '../auditoria/statusMachine.js';
import eventoService from '../notificacao/eventoService.js';
import { contextoDaAuditoria } from '../notificacao/contextoAuditoria.js';

/**
 * A contagem em si: abrir, consultar progresso, pausar, retomar.
 *
 * O registro de leituras fica em `scanService` — é o caminho de maior volume
 * do sistema e merece um módulo só dele.
 */

/** Status da auditoria em que bipar faz sentido. */
export const STATUS_CONTAVEIS = [STATUS.EM_CONTAGEM, STATUS.EM_RECONTAGEM];

/**
 * Status em que resolver uma pendência de leitura ainda faz sentido: do
 * início da contagem até a auditoria fechar. Inclui todo o período de
 * tratativa de propósito — RN-30 exige "nenhuma leitura sem tratativa" como
 * condição para FINALIZAR, e essa limpeza normalmente acontece depois que a
 * contagem que originou a pendência já foi encerrada, não durante ela.
 */
export const STATUS_TRATATIVA_PENDENCIAS = [
  STATUS.EM_CONTAGEM,
  STATUS.CONTAGEM_FINALIZADA,
  STATUS.EM_RECONTAGEM,
  STATUS.EM_ANALISE,
  STATUS.AGUARDANDO_JUSTIFICATIVA,
  STATUS.AGUARDANDO_APROVACAO,
];

/**
 * Abre a contagem nº 1 no mesmo instante em que a auditoria começa.
 *
 * Chamado de dentro da transação que congela o snapshot: auditoria
 * EM_CONTAGEM sem contagem aberta seria um estado em que o auditor abre o
 * aplicativo, aponta o leitor e não tem onde gravar.
 */
export async function abrirPrimeira(
  { auditoriaId, snapshotId, areaId, totalPrevistos, autorId },
  { client },
) {
  const contagem = await contagemRepo.abrir(
    {
      auditoriaId,
      numero: 1,
      escopo: 'TOTAL',
      totalPrevistos,
      autorId,
    },
    { client },
  );

  // O escopo da contagem fica registrado no agregado, zerado. Ver a nota sobre
  // escopo em `contagem.repository.js`: linha existente = produto nesta
  // contagem, e a mesma regra vale na recontagem parcial.
  // Sem saldo (a contagem começa às cegas), não há o que semear: o escopo é
  // montado quando o saldo entra, no encerramento.
  if (snapshotId) {
    await contagemRepo.preSemearDoSnapshot(contagem.id, areaId, snapshotId, { client });
  }

  return contagem;
}

/**
 * Contexto de trabalho: a auditoria, a contagem ativa e as áreas.
 *
 * Uma única porta de entrada para as rotas de contagem — todas precisam
 * exatamente disto, e centralizar evita que uma delas esqueça de checar o
 * acesso ou o status.
 */
export async function contexto(auditoriaId, principal, { exigirAtiva = true } = {}) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  const contagem = await contagemRepo.ativaDaAuditoria(auditoriaId);

  if (exigirAtiva && !contagem) {
    throw new RegraNegocioError(
      'SEM_CONTAGEM_ATIVA',
      `A auditoria ${auditoria.numero} não tem contagem aberta.`,
      { status: auditoria.status },
    );
  }

  return { auditoria, contagem };
}

/**
 * Contexto para operações que ESCREVEM na contagem.
 *
 * A ordem das verificações é a mensagem: primeiro o status da auditoria,
 * depois a existência da contagem. Um lote que chega depois do encerramento
 * precisa ouvir "a auditoria não está mais em contagem" — e não "não há
 * contagem aberta", que soa como defeito do sistema para quem está na loja
 * com o coletor na mão.
 */
export async function contextoContavel(auditoriaId, principal) {
  const { auditoria, contagem } = await contexto(auditoriaId, principal, { exigirAtiva: false });

  if (!STATUS_CONTAVEIS.includes(auditoria.status)) {
    throw new RegraNegocioError(
      'AUDITORIA_NAO_ESTA_EM_CONTAGEM',
      `A auditoria ${auditoria.numero} está em ${auditoria.status} e não aceita leituras.`,
      { status: auditoria.status },
    );
  }

  if (!contagem) {
    throw new RegraNegocioError(
      'SEM_CONTAGEM_ATIVA',
      `A auditoria ${auditoria.numero} não tem contagem aberta.`,
    );
  }

  return { auditoria, contagem };
}

/**
 * Contexto para resolver pendências de leitura (RN-10/RN-30).
 *
 * Não exige contagem ativa — ao contrário de `contextoContavel`. A resolução
 * de um código não reconhecido é, na prática, trabalho da fase de análise: a
 * contagem que gerou a leitura já fechou, e é exatamente por isso que a
 * pendência ainda existe.
 */
export async function contextoTratativa(auditoriaId, principal) {
  const { auditoria } = await contexto(auditoriaId, principal, { exigirAtiva: false });

  if (!STATUS_TRATATIVA_PENDENCIAS.includes(auditoria.status)) {
    throw new RegraNegocioError(
      'FORA_DA_JANELA_DE_TRATATIVA',
      `A auditoria ${auditoria.numero} está em ${auditoria.status} e não admite tratar pendências de leitura agora.`,
      { status: auditoria.status },
    );
  }

  return { auditoria };
}

/**
 * Painel da contagem: progresso agregado, áreas, as últimas leituras e o que
 * este usuário já bipou.
 *
 * Com `areaId` (contagem dentro de um setor), as últimas leituras são as do
 * SETOR, de todo mundo que bipou nele — cada uma com quem bipou (decisão do
 * usuário em 03/11/2026). Sem setor, continuam sendo só as do usuário.
 */
export async function obter(auditoriaId, principal, { usuarioId, areaId = null } = {}) {
  const { auditoria, contagem } = await contexto(auditoriaId, principal, { exigirAtiva: false });

  if (!contagem) {
    return {
      auditoria,
      contagem: null,
      areas: await areasParaTela(auditoria, await auditoriaRepo.listarAreas(auditoriaId), principal),
      progresso: null,
      ultimas_leituras: [],
      meu_total: null,
    };
  }

  const [areas, progresso, ultimas, meuTotal] = await Promise.all([
    auditoriaRepo.listarAreas(auditoriaId),
    contagemRepo.progresso(contagem.id),
    areaId
      ? scanRepo.ultimasLeituras(contagem.id, { areaId, limite: 25 })
      : (usuarioId ? scanRepo.ultimasDoUsuario(contagem.id, usuarioId, { limite: 15 }) : []),
    usuarioId ? scanRepo.totaisDoUsuario(contagem.id, usuarioId, { areaId }) : null,
  ]);

  return {
    auditoria,
    contagem,
    areas: await areasParaTela(auditoria, areas, principal),
    progresso: montarProgresso(contagem, progresso),
    ultimas_leituras: ultimas,
    meu_total: meuTotal && {
      unidades: Number(meuTotal.unidades ?? 0),
      skus: Number(meuTotal.skus ?? 0),
      unidades_setor: Number(meuTotal.unidades_setor ?? 0),
      skus_setor: Number(meuTotal.skus_setor ?? 0),
    },
    // Mesmo formato das rotas `minha-pausa`: { ativa, iniciada_em } ou null.
    minha_pausa: await minhaPausa(auditoriaId, usuarioId),
  };
}

async function minhaPausa(auditoriaId, usuarioId) {
  if (!usuarioId) return null;
  const aberta = await pausaRepo.abertaDoUsuario(auditoriaId, usuarioId);
  return aberta ? { ativa: true, iniciada_em: aberta.iniciada_em } : null;
}

/**
 * Progresso exibível (RN-08).
 *
 * `skus_contados / skus_esperados` é um agregado: diz o quanto da loja já
 * passou pelo leitor, sem revelar a quantidade esperada de nenhum produto.
 * O percentual é limitado a 100 porque produtos inesperados (RN-11) podem
 * fazer o numerador passar do denominador — e "112% contado" na tela do
 * auditor só geraria dúvida.
 */
export function montarProgresso(contagem, bruto) {
  const esperados = Number(contagem.total_itens_previstos ?? 0);
  const contados = Number(bruto.skus_contados ?? 0);

  return {
    skus_contados: contados,
    skus_esperados: esperados,
    skus_inesperados: Number(bruto.skus_inesperados ?? 0),
    percentual: esperados > 0 ? Math.min(100, Number(((contados / esperados) * 100).toFixed(2))) : 0,
    quantidade_contada: bruto.quantidade_contada,
    total_scans: Number(bruto.total_scans ?? 0),
    pendencias: Number(bruto.pendencias ?? 0),
    total_auditores: Number(bruto.total_auditores ?? 0),
    ultima_leitura_em: bruto.ultima_leitura_em ?? null,
  };
}

export async function progresso(auditoriaId, principal) {
  const { contagem } = await contexto(auditoriaId, principal);
  const bruto = await contagemRepo.progresso(contagem.id);
  return {
    contagem_id: String(contagem.id),
    pausada: contagem.status === 'PAUSADA',
    ...montarProgresso(contagem, bruto),
  };
}

/**
 * Progresso por área ("setor" na UI do Auditor) — alimenta a visão geral de
 * setores (S01). Mesma regra de RN-08 do `progresso()`: só soma agregada por
 * área, nunca quantidade esperada por produto.
 *
 * Sem contagem ativa (auditoria ainda em RASCUNHO/AGENDADA/PREPARANDO), a
 * tela de setores continua útil: é exatamente aí que o Auditor confere/
 * organiza os setores antes de começar (S02 exige essa mesma janela de
 * status). Por isso não propaga `SEM_CONTAGEM_ATIVA` — devolve as áreas do
 * cadastro com progresso zerado, em vez de derrubar a tela.
 */
export async function progressoPorArea(auditoriaId, principal) {
  const { contagem } = await contexto(auditoriaId, principal, { exigirAtiva: false });

  const { auditoria } = await contexto(auditoriaId, principal, { exigirAtiva: false });
  const visiveis = setoresService.ehSetorAtribuido(auditoria)
    ? await areasParaTela(auditoria, await auditoriaRepo.listarAreas(auditoriaId), principal)
    : null;
  // Modelo novo: só os setores que este usuário enxerga, com auditores e a
  // parte dele; sem a área padrão (não contável).
  const recortar = (linhas) => (visiveis
    ? linhas
        .map((l) => {
          const s = visiveis.find((v) => String(v.id) === String(l.area_id));
          return s ? { ...l, linha: s.linha, auditores: s.auditores, minha_parte: s.minha_parte } : null;
        })
        .filter(Boolean)
    : linhas);

  if (!contagem) {
    const areas = await auditoriaRepo.listarAreas(auditoriaId);
    return {
      contagem_id: null,
      areas: recortar(areas.map((a) => ({
        area_id: a.id, codigo: a.codigo, nome: a.nome, ordem: a.ordem, status: a.status,
        concluida_em: a.concluida_em, concluida_por: a.concluida_por,
        total_previsto: 0, total_contado: 0,
      }))),
    };
  }

  const linhas = await contagemRepo.progressoPorArea(contagem.id);
  return { contagem_id: String(contagem.id), areas: recortar(linhas) };
}

/**
 * Áreas como o painel da contagem deve mostrá-las. Setores atribuídos: sem a
 * área padrão, cada setor com seus auditores, e o auditor só vê os SEUS.
 */
async function areasParaTela(auditoria, areas, principal) {
  if (!setoresService.ehSetorAtribuido(auditoria)) return areas;
  const [atribuicoes, veTodos] = await Promise.all([
    auditoriaRepo.listarAtribuicoes(auditoria.id),
    setoresService.veTodosOsSetores(auditoria, principal),
  ]);
  return setoresService.montarSetores(auditoria, areas, atribuicoes, { usuarioId: principal.sub, veTodos });
}

// --- pausar e retomar ------------------------------------------------------

export async function pausar(auditoriaId, autor, principal, { observacao } = {}) {
  return mudarStatusContagem(auditoriaId, 'PAUSADA', autor, principal, observacao);
}

export async function retomar(auditoriaId, autor, principal) {
  return mudarStatusContagem(auditoriaId, 'ABERTA', autor, principal);
}

async function mudarStatusContagem(auditoriaId, statusNovo, autor, principal, observacao) {
  const { auditoria } = await contexto(auditoriaId, principal, { exigirAtiva: false });

  if (!STATUS_CONTAVEIS.includes(auditoria.status)) {
    throw new RegraNegocioError(
      'AUDITORIA_NAO_ESTA_EM_CONTAGEM',
      `A auditoria está em ${auditoria.status}.`,
    );
  }

  return withTransaction(async (client) => {
    const contagem = await contagemRepo.travarAtiva(auditoriaId, client);
    if (!contagem) throw new RegraNegocioError('SEM_CONTAGEM_ATIVA', 'Nenhuma contagem aberta.');

    if (contagem.status === statusNovo) {
      throw new ConflitoError(
        'CONTAGEM_JA_NESTE_ESTADO',
        statusNovo === 'PAUSADA' ? 'A contagem já está pausada.' : 'A contagem já está em curso.',
      );
    }

    const atualizada = await contagemRepo.definirStatus(contagem.id, statusNovo, { client });

    const log = await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_contagens',
        entidadeId: contagem.id,
        auditoriaId,
        valoresAnteriores: { status: contagem.status },
        valoresNovos: { status: statusNovo },
        contexto: observacao ? { observacao } : undefined,
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    // A ocorrência é o id da própria linha de audit_logs que ACABOU de ser
    // criada — a prova de que ESTA pausa/retomada específica aconteceu uma
    // vez, mesmo padrão de `statusMachine.notificar` (que usa o id de
    // auditoria_status_historico pelo mesmo motivo).
    const tipoCodigo = statusNovo === 'PAUSADA'
      ? 'AUDITORIA_CONTAGEM_PAUSADA' : 'AUDITORIA_CONTAGEM_RETOMADA';
    const contextoNotificacao = await contextoDaAuditoria(
      auditoria, { autor: { id: autor.id, nome: autor.nome } }, { client },
    );
    await eventoService.emitir(client, {
      tipoCodigo,
      contexto: contextoNotificacao,
      ocorrencia: `auditlog${log.id}`,
    });

    return atualizada;
  });
}

// --- áreas -----------------------------------------------------------------

/**
 * Valida a área informada no lote.
 *
 * Quando a auditoria não usa áreas, tudo cai na área GERAL (RN-12) — o
 * cliente pode nem enviar `area_id`. Quando usa, uma área de outra auditoria
 * enviada por engano gravaria a contagem no lugar errado sem erro nenhum,
 * então a checagem é explícita.
 */
export function resolverArea(areas, areaId) {
  if (!areas.length) {
    throw new RegraNegocioError('SEM_AREA', 'A auditoria não possui área de contagem.');
  }

  if (!areaId) {
    const padrao = areas.find((a) => a.padrao) ?? areas[0];
    return padrao;
  }

  const area = areas.find((a) => String(a.id) === String(areaId));
  if (!area) throw new NaoEncontradoError('Área da auditoria');
  return area;
}

export default {
  STATUS_CONTAVEIS,
  STATUS_TRATATIVA_PENDENCIAS,
  abrirPrimeira,
  contexto,
  contextoContavel,
  contextoTratativa,
  obter,
  progresso,
  progressoPorArea,
  montarProgresso,
  pausar,
  retomar,
  resolverArea,
};
