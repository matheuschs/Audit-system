import { STATUS, ehTerminal } from '../auditoria/statusMachine.js';

/**
 * Situação da Agenda de Auditorias (RN-42) — leitura derivada, nunca um
 * status novo gravado no banco. `auditorias.status` continua sendo a única
 * fonte de verdade do ciclo de vida (statusMachine.js); esta função só
 * agrupa esse status (mais `data_prevista`) na linguagem que o calendário
 * mostra, e o SQL (`agenda.repository.js:SITUACAO_SQL`) é montado a partir
 * das MESMAS listas abaixo, para as duas leituras nunca divergirem.
 *
 * Precedência: CANCELADA e CONCLUIDA (status terminal) sempre vencem —
 * mesmo uma auditoria cancelada com data no passado nunca aparece como
 * atrasada. Em seguida EM_ANDAMENTO: uma vez iniciada a contagem, a
 * auditoria não volta a ser "atrasada" por causa da data prevista — ela já
 * está sendo tratada. Só quem NUNCA iniciou a contagem pode estar
 * ATRASADA — mesma régua da RN-39 e da notificação `AUDITORIA_AGENDADA_VENCIDA`
 * (`notificacao.repository.js`): cumpriu quem iniciou a contagem até a data
 * prevista.
 *
 * Isto é deliberadamente diferente do cartão "Atrasadas" da Central
 * (`central.repository.js`), que conta qualquer auditoria ABERTA (inclusive
 * em andamento) com `data_prevista` no passado — lá a pergunta é "o prazo
 * estourou", aqui é "eu preciso agir para ela começar".
 */
export const SITUACAO = Object.freeze({
  AGENDADA: 'AGENDADA',
  EM_ANDAMENTO: 'EM_ANDAMENTO',
  ATRASADA: 'ATRASADA',
  CONCLUIDA: 'CONCLUIDA',
  CANCELADA: 'CANCELADA',
});

/** Nunca teve a contagem iniciada — é onde "atrasada" pode existir. */
export const STATUS_NAO_INICIADA = Object.freeze([
  STATUS.RASCUNHO,
  STATUS.AGENDADA,
  STATUS.PREPARANDO,
]);

/** Já iniciou a contagem e ainda não terminou (nem foi cancelada). */
export const STATUS_EM_ANDAMENTO = Object.freeze(
  Object.values(STATUS).filter(
    (s) => !STATUS_NAO_INICIADA.includes(s) && !ehTerminal(s),
  ),
);

export const TIPOS_AUDITORIA = Object.freeze(['GERAL', 'PARCIAL', 'CICLICA', 'DIRIGIDA']);

/**
 * @param {{status: string, data_prevista: string}} auditoria
 * @param {string} hoje 'AAAA-MM-DD', sempre lido do banco (`CURRENT_DATE`) —
 *   nunca do relógio do processo Node, para não divergir do fuso da sessão
 *   Postgres que decide `data_prevista < CURRENT_DATE` no SQL.
 */
export function situacaoDaAgenda(auditoria, hoje) {
  const { status, data_prevista: dataPrevista } = auditoria;

  if (status === STATUS.CANCELADA) return SITUACAO.CANCELADA;
  if (status === STATUS.FINALIZADA) return SITUACAO.CONCLUIDA;
  if (STATUS_EM_ANDAMENTO.includes(status)) return SITUACAO.EM_ANDAMENTO;

  return dataPrevista < hoje ? SITUACAO.ATRASADA : SITUACAO.AGENDADA;
}

/**
 * Ordem de exibição da Agenda: data, depois horário (sem horário sempre por
 * último dentro do mesmo dia), depois id como desempate estável.
 */
export function compararEventos(a, b) {
  if (a.data_prevista !== b.data_prevista) {
    return a.data_prevista < b.data_prevista ? -1 : 1;
  }

  const horaA = a.hora_inicio_prevista;
  const horaB = b.hora_inicio_prevista;
  if (horaA !== horaB) {
    if (!horaA) return 1;
    if (!horaB) return -1;
    return horaA < horaB ? -1 : 1;
  }

  return Number(a.id) - Number(b.id);
}

export default {
  SITUACAO,
  STATUS_NAO_INICIADA,
  STATUS_EM_ANDAMENTO,
  TIPOS_AUDITORIA,
  situacaoDaAgenda,
  compararEventos,
};
