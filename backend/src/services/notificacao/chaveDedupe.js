import { createHash } from 'node:crypto';

/**
 * Chave de idempotência de uma notificação.
 *
 * O problema que ela resolve: o mesmo fato de negócio pode chegar ao motor mais
 * de uma vez. Um `setInterval` que roda de hora em hora reencontra a mesma
 * auditoria atrasada em todo ciclo; um retry de requisição pode reexecutar o
 * mesmo hook; duas réplicas do backend podem detectar a mesma condição no mesmo
 * segundo. Sem uma chave, o destinatário receberia o mesmo aviso repetidamente
 * — exatamente o "cinco WhatsApps iguais" que não pode acontecer.
 *
 * A defesa é uma coluna `UNIQUE` mais `ON CONFLICT DO NOTHING`, e não um
 * `SELECT` de "já mandei isso?" antes de inserir. A diferença importa: entre o
 * SELECT e o INSERT existe uma janela em que dois processos leem "não mandei" e
 * ambos inserem. A constraint não tem janela — o banco decide, uma vez.
 *
 * O que identifica "o mesmo fato" muda conforme o evento nasce:
 *
 * · SYNC  — existe uma linha no banco que prova que o fato ocorreu uma única
 *           vez: a transição em `auditoria_status_historico`, o vínculo em
 *           `auditoria_participantes`, a importação. O id dessa linha é a
 *           ocorrência. Quem chama captura esse id UMA vez e o repassa; chamar
 *           `emitir()` duas vezes com o mesmo id é seguro, e é justamente o que
 *           se quer.
 *
 * · POLLED — não há linha nova nenhuma: o fato é "continua parada há dias", um
 *           estado, não um evento. A ocorrência vira uma JANELA DE TEMPO
 *           derivada de `notificacao.intervalo_repeticao_horas`. Todos os
 *           ciclos do poller dentro da mesma janela produzem a mesma chave e
 *           colidem; passada a janela, a chave muda e o aviso se repete — que é
 *           o comportamento desejado para algo que segue pendente. É o mesmo
 *           cooldown da Fase 8, expresso como dado em vez de consulta.
 */

const TAMANHO_MAXIMO = 160;

export function chaveDedupe({ tipoCodigo, entidadeTipo, entidadeId, usuarioId, ocorrencia }) {
  const partes = [
    tipoCodigo,
    entidadeTipo ?? 'sistema',
    entidadeId ?? '0',
    usuarioId,
    ocorrencia,
  ];
  const chave = partes.join(':');

  // A coluna tem limite, e um `entidade_tipo` longo somado a ids grandes pode
  // encostar nele. Truncar cegamente criaria colisão entre fatos diferentes;
  // o hash preserva a unicidade e cabe sempre.
  if (chave.length <= TAMANHO_MAXIMO) return chave;
  const resumo = createHash('sha1').update(chave).digest('hex');
  return `${tipoCodigo}:h:${resumo}`;
}

/** Ocorrência de um evento SYNC: a linha que prova que o fato aconteceu uma vez. */
export const ocorrenciaDeRegistro = (tabela, id) => `${tabela}${id}`;

/**
 * Ocorrência de um evento POLLED: o número da janela de repetição em que
 * estamos. `intervaloHoras` vem de `notificacao.intervalo_repeticao_horas`.
 */
export function ocorrenciaDeJanela(intervaloHoras, agora = Date.now()) {
  const horas = Math.max(1, Number(intervaloHoras) || 24);
  return `w${Math.floor(agora / (horas * 3_600_000))}`;
}

export default { chaveDedupe, ocorrenciaDeRegistro, ocorrenciaDeJanela };
