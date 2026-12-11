import { query } from '../config/database.js';

/**
 * Metas de desempenho do auditor (Fase 9, seção 24).
 *
 * Não é dado derivado de evento — é uma decisão de gestão que nenhum evento
 * do sistema produz sozinho (ver a nota da migration `1700000020`). O único
 * mecanismo de negócio aqui é "definir uma meta nova aposenta a corrente":
 * a meta vigente (`vigencia_fim IS NULL`) é fechada na data de hoje e uma
 * linha nova é criada, nunca um UPDATE por cima do valor antigo — histórico
 * de meta é histórico de decisão, e sobrescrever apagaria o que valia num
 * mês passado quando alguém for comparar desempenho contra a meta daquele
 * mês (seção 20).
 */

const COLUNAS = `
  m.id, m.usuario_id, m.metrica, m.alvo, m.periodo,
  m.vigencia_inicio, m.vigencia_fim, m.observacao,
  m.created_at, m.created_by, m.updated_at, m.updated_by`;

/** As metas CORRENTES de um usuário — o que a tela "Meu Desempenho" lê. */
export async function correntesDoUsuario(usuarioId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS}
       FROM auditor_metas m
      WHERE m.usuario_id = $1 AND m.vigencia_fim IS NULL
      ORDER BY m.metrica`,
    [usuarioId],
  );
  return rows;
}

/** Histórico completo de metas de um usuário (correntes e encerradas). */
export async function historicoDoUsuario(usuarioId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS}
       FROM auditor_metas m
      WHERE m.usuario_id = $1
      ORDER BY m.metrica, m.vigencia_inicio DESC`,
    [usuarioId],
  );
  return rows;
}

/**
 * Fecha a meta corrente (se existir) e cria a nova, na mesma transação.
 *
 * `vigencia_fim = ontem`: a meta antiga vale até o dia anterior à nova
 * entrar em vigor. Duas metas nunca se sobrepõem para a mesma métrica.
 *
 * `GREATEST(..., vigencia_inicio)` cobre o caso de redefinir a meta no MESMO
 * dia em que ela começou a valer (ou antes): sem isso, fechar a antiga em
 * "ontem" quando a própria `vigencia_inicio` dela é "hoje" violaria o CHECK
 * `meta_vigencia_coerente` (`vigencia_fim >= vigencia_inicio`) — a correção
 * é a meta antiga não ter chegado a valer nenhum dia, não um erro 500.
 */
export async function definir(dados, autorId, { client }) {
  const atual = await client.query(
    `SELECT id FROM auditor_metas
      WHERE usuario_id = $1 AND metrica = $2 AND periodo = $3 AND vigencia_fim IS NULL`,
    [dados.usuario_id, dados.metrica, dados.periodo],
  );

  if (atual.rows[0]) {
    await client.query(
      `UPDATE auditor_metas
          SET vigencia_fim = GREATEST(($1::date - INTERVAL '1 day')::date, vigencia_inicio),
              updated_at = now(), updated_by = $2
        WHERE id = $3`,
      [dados.vigencia_inicio, autorId, atual.rows[0].id],
    );
  }

  const { rows } = await client.query(
    `INSERT INTO auditor_metas
       (usuario_id, metrica, alvo, periodo, vigencia_inicio, observacao, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
     RETURNING id, usuario_id, metrica, alvo, periodo, vigencia_inicio, vigencia_fim,
               observacao, created_at, created_by, updated_at, updated_by`,
    [
      dados.usuario_id, dados.metrica, dados.alvo, dados.periodo,
      dados.vigencia_inicio, dados.observacao ?? null, autorId,
    ],
  );
  return rows[0];
}

export default { correntesDoUsuario, historicoDoUsuario, definir };
