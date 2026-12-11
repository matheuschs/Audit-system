import { RegraNegocioError } from '../../errors/AppError.js';
import { STATUS } from './statusMachine.js';

/**
 * Guardas de transição — funções puras.
 *
 * Cada guarda recebe um retrato do estado e devolve a lista de pendências.
 * Lista vazia significa "pode prosseguir". Devolver a lista COMPLETA, e não
 * a primeira pendência, é decisão de produto: o gestor precisa saber tudo que
 * falta de uma vez, não descobrir um item por tentativa (RN-30).
 */

/** @typedef {{ codigo: string, mensagem: string, detalhes?: object }} Pendencia */

const p = (codigo, mensagem, detalhes) => ({ codigo, mensagem, ...(detalhes ? { detalhes } : {}) });

/**
 * Empacota a lista de pendências num único erro 422.
 *
 * Compartilhado entre todos os pontos que avaliam uma guarda de transição —
 * o texto e o formato do erro precisam ser os mesmos em qualquer lugar que
 * devolve "isto está bloqueado, e aqui está tudo que falta" (RN-30).
 */
export function pendenciaError(pendencias) {
  return new RegraNegocioError(
    'PENDENCIAS',
    pendencias.length === 1
      ? pendencias[0].mensagem
      : `${pendencias.length} pendências impedem esta operação.`,
    { pendencias },
  );
}

/** RASCUNHO → AGENDADA */
export function podeAgendar({ auditoria, participantes }) {
  const pendencias = [];

  if (!auditoria.loja_id) {
    pendencias.push(p('SEM_LOJA', 'Selecione a loja da auditoria.'));
  }
  if (!auditoria.data_prevista) {
    pendencias.push(p('SEM_DATA', 'Informe a data prevista.'));
  }
  if (!participantes?.some((x) => x.papel === 'AUDITOR' && x.ativo)) {
    pendencias.push(p('SEM_AUDITOR', 'Inclua ao menos uma pessoa que conte na equipe (pode ser você).'));
  }

  return pendencias;
}

/** PREPARANDO → EM_CONTAGEM (RN-05, RN-06) */
export function podeIniciar({ auditoria, snapshot, participantes, areas }) {
  const pendencias = [];

  // O saldo é importado ANTES de iniciar a contagem (decisão de 01/12/2026, que
  // revoga a RN-54): é ele que define o que o aparelho baixa e o que é esperado.
  if (!snapshot) {
    pendencias.push(p('SEM_SNAPSHOT', 'Importe o saldo de estoque antes de iniciar.'));
  } else if (Number(snapshot.total_skus) === 0) {
    pendencias.push(p('SNAPSHOT_VAZIO', 'O saldo importado não contém nenhum item.'));
  }

  if (!participantes?.some((x) => x.papel === 'AUDITOR' && x.ativo)) {
    pendencias.push(p('SEM_AUDITOR', 'Inclua ao menos uma pessoa que conte na equipe (pode ser você).'));
  }

  // A área GERAL é criada junto com a auditoria; se sumiu, algo corrompeu o
  // cadastro e a contagem não teria onde registrar as leituras.
  if (!areas?.length) {
    pendencias.push(p('SEM_AREA', 'A auditoria precisa de ao menos uma área de contagem.'));
  }

  // Setores livres: os setores podem nascer no dia, criados por quem conta —
  // começar sem nenhum é permitido (só não se bipa até haver um).
  if (auditoria.usa_areas && !auditoria.setores_atribuidos && areas?.length === 1 && areas[0].padrao) {
    pendencias.push(
      p('AREAS_NAO_DEFINIDAS', 'A auditoria está configurada por áreas, mas nenhuma foi cadastrada.'),
    );
  }

  return pendencias;
}

/** EM_CONTAGEM → CONTAGEM_FINALIZADA (RN-14) */
export function podeFinalizarContagem({
  auditoria, contagem, areas, pendenciasLeitura, scansNaoSincronizados,
  leiturasRecusadas,
  bloquearComPendencias = true,
}) {
  const pendencias = [];

  if (!contagem) {
    pendencias.push(p('SEM_CONTAGEM', 'Nenhuma contagem foi aberta.'));
    return pendencias;
  }

  if (contagem.status === 'FINALIZADA') {
    pendencias.push(p('CONTAGEM_JA_FINALIZADA', 'Esta contagem já foi encerrada.'));
  }

  // Quem sabe que há leitura na fila é o dispositivo, não o servidor: uma
  // bipagem feita em modo avião não existe para o banco até subir. Por isso
  // o cliente informa quantas ainda tem, e encerrar com fila pendente é
  // bloqueado (RN-14). Ignorar esse número perderia contagem sem aviso.
  if (Number(scansNaoSincronizados ?? 0) > 0) {
    pendencias.push(
      p(
        'SYNC_PENDENTE',
        `Há ${scansNaoSincronizados} leitura(s) ainda não sincronizada(s) em algum dispositivo.`,
        { total: Number(scansNaoSincronizados) },
      ),
    );
  }

  // Leitura que o aparelho teve recusada em definitivo sobe para o servidor e espera o gestor
  // (vincular a um setor ou descartar). Fechar com ela aberta a perderia sem decisão (RN-70).
  if (Number(leiturasRecusadas ?? 0) > 0) {
    pendencias.push(
      p(
        'LEITURAS_RECUSADAS',
        `Há ${leiturasRecusadas} leitura(s) recusada(s) pelo aparelho aguardando decisão do gestor.`,
        { total: Number(leiturasRecusadas) },
      ),
    );
  }

  if (bloquearComPendencias && Number(pendenciasLeitura ?? 0) > 0) {
    pendencias.push(
      p(
        'LEITURAS_NAO_RESOLVIDAS',
        `Existem ${pendenciasLeitura} leitura(s) de código não reconhecido sem tratativa.`,
        { total: Number(pendenciasLeitura) },
      ),
    );
  }

  if (auditoria.usa_areas) {
    // Setores atribuídos: a área padrão não é contável, nunca fecha — fica
    // fora. `nomes` alimenta a confirmação "finalizar com setor aberto".
    const abertas = (areas ?? []).filter(
      (a) => a.status !== 'CONCLUIDA' && !(auditoria.setores_atribuidos && a.padrao),
    );
    if (abertas.length) {
      pendencias.push(
        p('AREAS_PENDENTES', `${abertas.length} área(s) ainda não foram concluídas.`, {
          areas: abertas.map((a) => a.codigo),
          nomes: abertas.map((a) => a.nome),
        }),
      );
    }
  }

  return pendencias;
}

/** AGUARDANDO_* → FINALIZADA (RN-30) */
export function podeFinalizarAuditoria({
  contagensAbertas,
  itensSemValidacao,
  pendenciasLeitura,
  leiturasRecusadas,
  justificativasPendentes,
  etapasAprovacaoFaltantes,
}) {
  const pendencias = [];

  if (Number(contagensAbertas ?? 0) > 0) {
    pendencias.push(
      p('CONTAGEM_ABERTA', `Existem ${contagensAbertas} contagem(ns) em aberto.`),
    );
  }
  if (Number(itensSemValidacao ?? 0) > 0) {
    pendencias.push(
      p(
        'ITENS_SEM_CONSENSO',
        `${itensSemValidacao} item(ns) sem consenso entre as contagens aguardam validação manual.`,
        { total: Number(itensSemValidacao) },
      ),
    );
  }
  if (Number(pendenciasLeitura ?? 0) > 0) {
    pendencias.push(
      p('LEITURAS_NAO_RESOLVIDAS', `${pendenciasLeitura} leitura(s) sem tratativa.`),
    );
  }
  // Leitura que o aparelho teve recusada em definitivo sobe para o servidor e espera o gestor
  // (vincular a um setor ou descartar). Finalizar com ela aberta a perderia sem decisão (RN-70).
  if (Number(leiturasRecusadas ?? 0) > 0) {
    pendencias.push(
      p(
        'LEITURAS_RECUSADAS',
        `Há ${leiturasRecusadas} leitura(s) recusada(s) pelo aparelho aguardando decisão do gestor.`,
        { total: Number(leiturasRecusadas) },
      ),
    );
  }
  if (Number(justificativasPendentes ?? 0) > 0) {
    pendencias.push(
      p(
        'JUSTIFICATIVAS_PENDENTES',
        `${justificativasPendentes} divergência(s) exigem justificativa aprovada.`,
        { total: Number(justificativasPendentes) },
      ),
    );
  }
  if (etapasAprovacaoFaltantes?.length) {
    pendencias.push(
      p('APROVACOES_PENDENTES', `Faltam aprovações: ${etapasAprovacaoFaltantes.join(', ')}.`, {
        etapas: etapasAprovacaoFaltantes,
      }),
    );
  }

  return pendencias;
}

/** Edição do cabeçalho só antes do congelamento do snapshot. */
export function podeEditarCabecalho(status) {
  return [STATUS.RASCUNHO, STATUS.AGENDADA, STATUS.PREPARANDO].includes(status);
}

/** Importar saldo só antes de iniciar a contagem (RN-05). */
/** Saldo entra em RASCUNHO, AGENDADA ou PREPARANDO — sempre antes da contagem. */
export function podeImportarSaldo(status) {
  // CONTAGEM_FINALIZADA só vale para auditoria iniciada sem saldo, no fluxo anterior
  // (RN-54, revogada em 01/12/2026): importar o saldo é o que a apura. `iniciar` agora
  // exige o saldo, então auditoria nova nunca chega a esse estado sem snapshot.
  return [STATUS.RASCUNHO, STATUS.AGENDADA, STATUS.PREPARANDO, STATUS.CONTAGEM_FINALIZADA].includes(status);
}

/** Equipe pode mudar até a contagem terminar — auditor pode entrar no meio. */
export function podeAlterarEquipe(status) {
  return [
    STATUS.RASCUNHO,
    STATUS.AGENDADA,
    STATUS.PREPARANDO,
    STATUS.EM_CONTAGEM,
    STATUS.EM_RECONTAGEM,
  ].includes(status);
}

export default {
  podeAgendar,
  podeIniciar,
  podeFinalizarContagem,
  podeFinalizarAuditoria,
  podeEditarCabecalho,
  podeImportarSaldo,
  podeAlterarEquipe,
  pendenciaError,
};
