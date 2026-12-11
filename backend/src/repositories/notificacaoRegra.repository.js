import { query } from '../config/database.js';

/**
 * Regras administrativas de envio: "evento → quem recebe → por qual canal".
 *
 * Fonte de verdade da aba "Regras de envio" (ver `regraService.js`). Cada
 * linha é um alvo (perfil, usuário, papel de participante ou relação
 * dinâmica do evento) com três interruptores de canal independentes —
 * CENTRAL nunca aparece aqui porque continua incondicional, como sempre foi.
 */

const COLUNAS = `
  id, tipo_codigo, alvo_tipo, alvo_valor,
  canal_push, canal_email, canal_whatsapp, ativo,
  created_by, updated_by, created_at, updated_at`;

/** Todas as regras ativas de um evento — usado pelo resolvedor de emissão. */
export async function listarPorTipo(tipoCodigo, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS} FROM notificacao_regras
      WHERE tipo_codigo = $1 AND ativo
      ORDER BY alvo_tipo, alvo_valor`,
    [tipoCodigo],
  );
  return rows;
}

/** Todas as regras ativas de vários eventos — a tela "Regras de envio" inteira. */
export async function listarAgrupadoPorTipo(tipoCodigos) {
  if (!tipoCodigos?.length) return [];
  const { rows } = await query(
    `SELECT ${COLUNAS} FROM notificacao_regras
      WHERE tipo_codigo = ANY($1::varchar[]) AND ativo
      ORDER BY tipo_codigo, alvo_tipo, alvo_valor`,
    [tipoCodigos],
  );
  return rows;
}

export async function contarAtivasPorTipo(tipoCodigo, { excluirId } = {}) {
  const { rows } = await query(
    `SELECT count(*)::int AS total FROM notificacao_regras
      WHERE tipo_codigo = $1 AND ativo AND id <> COALESCE($2::bigint, -1)`,
    [tipoCodigo, excluirId ?? null],
  );
  return rows[0].total;
}

export async function obterPorId(id) {
  const { rows } = await query(
    `SELECT ${COLUNAS} FROM notificacao_regras WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function criar(dados, { usuarioId }) {
  const { rows } = await query(
    `INSERT INTO notificacao_regras
       (tipo_codigo, alvo_tipo, alvo_valor, canal_push, canal_email, canal_whatsapp,
        created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
     ON CONFLICT (tipo_codigo, alvo_tipo, alvo_valor) DO UPDATE
       SET canal_push = EXCLUDED.canal_push,
           canal_email = EXCLUDED.canal_email,
           canal_whatsapp = EXCLUDED.canal_whatsapp,
           ativo = TRUE,
           updated_by = EXCLUDED.updated_by
     RETURNING ${COLUNAS}`,
    [
      dados.tipoCodigo, dados.alvoTipo, dados.alvoValor,
      dados.canalPush ?? false, dados.canalEmail ?? false, dados.canalWhatsapp ?? false,
      usuarioId,
    ],
  );
  return rows[0];
}

export async function atualizarCanais(id, canais, { usuarioId }) {
  const { rows } = await query(
    `UPDATE notificacao_regras
        SET canal_push = COALESCE($2, canal_push),
            canal_email = COALESCE($3, canal_email),
            canal_whatsapp = COALESCE($4, canal_whatsapp),
            updated_by = $5
      WHERE id = $1
      RETURNING ${COLUNAS}`,
    [id, canais.canalPush ?? null, canais.canalEmail ?? null, canais.canalWhatsapp ?? null, usuarioId],
  );
  return rows[0] ?? null;
}

/** Soft delete: `ativo = FALSE` preserva o histórico de auditoria (quem configurou o quê). */
export async function desativar(id, { usuarioId }) {
  const { rows } = await query(
    `UPDATE notificacao_regras SET ativo = FALSE, updated_by = $2
      WHERE id = $1 AND ativo
      RETURNING ${COLUNAS}`,
    [id, usuarioId],
  );
  return rows[0] ?? null;
}

export default {
  listarPorTipo,
  listarAgrupadoPorTipo,
  contarAtivasPorTipo,
  obterPorId,
  criar,
  atualizarCanais,
  desativar,
};
