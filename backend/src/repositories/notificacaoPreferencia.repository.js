import { query } from '../config/database.js';

/**
 * Preferências pessoais de notificação.
 *
 * Duas tabelas para duas perguntas: `..._canal` guarda "quero receber e-mail?"
 * e `..._evento` guarda a exceção — "quero receber ESTE evento por e-mail?".
 *
 * Ausência de linha significa "padrão", nunca "desligado". É o que permite que
 * um usuário novo comece recebendo o que importa sem precisar configurar nada,
 * e que um evento novo do catálogo não nasça silenciado para quem já usava o
 * sistema.
 */

export async function listarCanais(usuarioId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT canal, habilitado FROM notificacao_preferencias_canal
      WHERE usuario_id = $1`,
    [usuarioId],
  );
  return rows;
}

export async function listarEventos(usuarioId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT tipo_codigo, canal, habilitado FROM notificacao_preferencias_evento
      WHERE usuario_id = $1`,
    [usuarioId],
  );
  return rows;
}

export async function definirCanal(usuarioId, canal, habilitado) {
  const { rows } = await query(
    `INSERT INTO notificacao_preferencias_canal (usuario_id, canal, habilitado)
     VALUES ($1, $2, $3)
     ON CONFLICT (usuario_id, canal) DO UPDATE SET habilitado = EXCLUDED.habilitado
     RETURNING canal, habilitado`,
    [usuarioId, canal, habilitado],
  );
  return rows[0];
}

export async function definirEvento(usuarioId, tipoCodigo, canal, habilitado) {
  const { rows } = await query(
    `INSERT INTO notificacao_preferencias_evento (usuario_id, tipo_codigo, canal, habilitado)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (usuario_id, tipo_codigo, canal) DO UPDATE SET habilitado = EXCLUDED.habilitado
     RETURNING tipo_codigo, canal, habilitado`,
    [usuarioId, tipoCodigo, canal, habilitado],
  );
  return rows[0];
}

/**
 * Preferências de vários usuários de uma vez, para um tipo de evento.
 *
 * A emissão resolve dezenas de destinatários de uma vez; perguntar as
 * preferências de cada um separadamente seria uma consulta por pessoa por
 * canal. Aqui é uma só, e o service resolve a cascata em memória.
 */
export async function resolverParaUsuarios(usuarioIds, tipoCodigo, { client } = {}) {
  if (!usuarioIds?.length) return { canais: [], eventos: [] };
  const executor = client ?? { query };

  const [canais, eventos] = await Promise.all([
    executor.query(
      `SELECT usuario_id, canal, habilitado FROM notificacao_preferencias_canal
        WHERE usuario_id = ANY($1::bigint[])`,
      [usuarioIds],
    ),
    executor.query(
      `SELECT usuario_id, canal, habilitado FROM notificacao_preferencias_evento
        WHERE usuario_id = ANY($1::bigint[]) AND tipo_codigo = $2`,
      [usuarioIds, tipoCodigo],
    ),
  ]);

  return { canais: canais.rows, eventos: eventos.rows };
}

/**
 * Quem DESLIGOU qual canal externo, como conjunto de chaves `usuarioId:CANAL`.
 *
 * É um veto: a regra do admin concede o canal, e esta linha (`habilitado =
 * false`) retira a concessão só daquela pessoa. A tela não escreve aqui — o
 * veto é definido pelo administrador direto no banco.
 */
export async function canaisDesligados(usuarioIds, { client } = {}) {
  if (!usuarioIds?.length) return new Set();
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT usuario_id, canal FROM notificacao_preferencias_canal
      WHERE usuario_id = ANY($1::bigint[]) AND habilitado = false`,
    [usuarioIds],
  );
  return new Set(rows.map((r) => `${r.usuario_id}:${r.canal}`));
}

/** Tipos ativos do catálogo, para a tela de preferências montar a lista. */
export async function listarTipos() {
  const { rows } = await query(
    `SELECT codigo, categoria, prioridade_padrao, obrigatorio, descricao
       FROM notificacao_tipos
      WHERE ativo
      ORDER BY categoria, codigo`,
  );
  return rows;
}

export default {
  listarCanais,
  listarEventos,
  definirCanal,
  definirEvento,
  resolverParaUsuarios,
  canaisDesligados,
  listarTipos,
};
