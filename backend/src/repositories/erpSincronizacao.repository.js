import { query } from '../config/database.js';

/**
 * Trilha de sincronizações com o ERP (seções 7/38).
 *
 * Mesmo papel que `auditoria_importacoes` cumpre para o arquivo: uma linha
 * por tentativa, sucesso ou falha. `cursor_externo` guarda o `ocorrido_em`
 * mais recente já processado de MOVIMENTACAO — é o que permite ao poller
 * pedir só o que é novo em vez de reprocessar tudo a cada ciclo.
 */

const COLUNAS = `
  id, auditoria_id, tipo, status, iniciada_em, finalizada_em,
  itens_recebidos, itens_processados, itens_ignorados, cursor_externo,
  mensagem_erro, snapshot_id, iniciada_por`;

export async function iniciar({ auditoriaId, tipo, iniciadaPor }, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `INSERT INTO auditoria_erp_sincronizacoes (auditoria_id, tipo, iniciada_por)
     VALUES ($1, $2, $3)
     RETURNING ${COLUNAS}`,
    [auditoriaId, tipo, iniciadaPor ?? null],
  );
  return rows[0];
}

export async function concluir(id, dados, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `UPDATE auditoria_erp_sincronizacoes
        SET status = 'CONCLUIDA',
            finalizada_em = now(),
            itens_recebidos = $2,
            itens_processados = $3,
            itens_ignorados = $4,
            cursor_externo = COALESCE($5, cursor_externo),
            snapshot_id = COALESCE($6, snapshot_id)
      WHERE id = $1
      RETURNING ${COLUNAS}`,
    [
      id, dados.itensRecebidos ?? null, dados.itensProcessados ?? null,
      dados.itensIgnorados ?? null, dados.cursorExterno ?? null, dados.snapshotId ?? null,
    ],
  );
  return rows[0];
}

export async function falhar(id, mensagemErro, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `UPDATE auditoria_erp_sincronizacoes
        SET status = 'FALHOU', finalizada_em = now(), mensagem_erro = $2
      WHERE id = $1
      RETURNING ${COLUNAS}`,
    [id, String(mensagemErro).slice(0, 2000)],
  );
  return rows[0];
}

export async function ultimaConcluida(auditoriaId, tipo, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS} FROM auditoria_erp_sincronizacoes
      WHERE auditoria_id = $1 AND tipo = $2 AND status = 'CONCLUIDA'
      ORDER BY finalizada_em DESC LIMIT 1`,
    [auditoriaId, tipo],
  );
  return rows[0] ?? null;
}

export async function listarDaAuditoria(auditoriaId, { tipo } = {}) {
  const parametros = [auditoriaId];
  let filtroTipo = '';
  if (tipo) {
    parametros.push(tipo);
    filtroTipo = ` AND tipo = $${parametros.length}`;
  }
  const { rows } = await query(
    `SELECT ${COLUNAS} FROM auditoria_erp_sincronizacoes
      WHERE auditoria_id = $1 ${filtroTipo}
      ORDER BY iniciada_em DESC LIMIT 50`,
    parametros,
  );
  return rows;
}

export default { iniciar, concluir, falhar, ultimaConcluida, listarDaAuditoria };
