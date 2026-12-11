import { query } from '../config/database.js';

/**
 * Sessões de importação em massa de lojas.
 *
 * Mesmo molde de `usuarioImportacao.repository.js`: só o cabeçalho da
 * importação e o resultado agregado — as LINHAS não são persistidas de
 * propósito. A confirmação relê o arquivo guardado no storage, para que a
 * decisão de gravar use o estado do banco no instante do INSERT, não uma
 * prévia envelhecida (entre analisar e confirmar, outro Administrador pode
 * ter cadastrado o mesmo código de loja pela tela).
 */

const CAMPOS = `
  id, arquivo_nome, arquivo_path, arquivo_hash, arquivo_bytes, formato, status,
  mapeamento, total_linhas, criados, atualizados, ignorados, falhas, resultado,
  created_at, created_by, concluida_em, expira_em`;

export async function criar(dados, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `INSERT INTO loja_importacoes
       (arquivo_nome, arquivo_path, arquivo_hash, arquivo_bytes, formato, status,
        mapeamento, total_linhas, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING ${CAMPOS}`,
    [
      dados.arquivo_nome, dados.arquivo_path, dados.arquivo_hash, dados.arquivo_bytes,
      dados.formato, dados.status ?? 'ANALISANDO',
      dados.mapeamento ? JSON.stringify(dados.mapeamento) : null,
      dados.total_linhas ?? 0, dados.created_by ?? null,
    ],
  );
  return rows[0];
}

export async function buscarPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${CAMPOS} FROM loja_importacoes WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

/**
 * Trava a sessão para a confirmação — mesmo raciocínio de
 * `usuarioImportacao.repository.js#travarParaConfirmacao`: duas confirmações
 * simultâneas (duplo clique, duas abas) não podem gravar as mesmas lojas
 * duas vezes. A segunda espera, lê o novo status e é recusada pelo service.
 */
export async function travarParaConfirmacao(id, client) {
  const { rows } = await client.query(
    `SELECT ${CAMPOS} FROM loja_importacoes WHERE id = $1 FOR UPDATE`,
    [id],
  );
  return rows[0] ?? null;
}

export async function atualizarMapeamento(id, mapeamento, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `UPDATE loja_importacoes SET mapeamento = $2 WHERE id = $1 RETURNING ${CAMPOS}`,
    [id, mapeamento ? JSON.stringify(mapeamento) : null],
  );
  return rows[0] ?? null;
}

export async function marcarStatus(id, status, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `UPDATE loja_importacoes SET status = $2 WHERE id = $1 RETURNING ${CAMPOS}`,
    [id, status],
  );
  return rows[0] ?? null;
}

export async function marcarConcluida(id, {
  status, criados, atualizados = 0, ignorados, falhas, totalLinhas, resultado,
}, { client }) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `UPDATE loja_importacoes
        SET status = $2, criados = $3, ignorados = $4, falhas = $5,
            total_linhas = $6, resultado = $7, atualizados = $8, concluida_em = now()
      WHERE id = $1
      RETURNING ${CAMPOS}`,
    [id, status, criados, ignorados, falhas, totalLinhas, resultado ? JSON.stringify(resultado) : null, atualizados],
  );
  return rows[0] ?? null;
}

/**
 * Sessões vencidas (prazo de 24h esgotado, ainda em ANALISADA/ANALISANDO).
 * Chamado ao receber um novo upload — não existe job dedicado para isto.
 */
export async function listarExpiradas({ limite = 50 } = {}) {
  const { rows } = await query(
    `SELECT ${CAMPOS} FROM loja_importacoes
      WHERE status IN ('ANALISADA','ANALISANDO') AND expira_em < now()
      LIMIT $1`,
    [limite],
  );
  return rows;
}

export async function marcarExpirada(id) {
  await query(
    `UPDATE loja_importacoes SET status = 'EXPIRADA' WHERE id = $1`,
    [id],
  );
}

export default {
  criar,
  buscarPorId,
  travarParaConfirmacao,
  atualizarMapeamento,
  marcarStatus,
  marcarConcluida,
  listarExpiradas,
  marcarExpirada,
};
