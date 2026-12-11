import { query } from '../config/database.js';

/**
 * Cabeçalho das importações de cadastro de produtos (SKUs).
 *
 * Só o cabeçalho: as LINHAS não são persistidas de propósito — a confirmação
 * relê o arquivo guardado no storage, para que a decisão de gravar use o
 * estado do banco no instante do INSERT e não uma prévia envelhecida. Ver o
 * comentário da migration `1700000021_importacao_produtos.js`.
 */

const CAMPOS = `
  id, loja_id, arquivo_nome, arquivo_path, arquivo_hash, arquivo_bytes,
  formato, status, total_linhas, linhas_novas, linhas_existentes,
  linhas_erro, produtos_criados, codigos_barras_criados, resumo,
  created_at, created_by, aplicada_em, aplicada_por`;

export async function criar(dados, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `INSERT INTO produto_importacoes
       (loja_id, arquivo_nome, arquivo_path, arquivo_hash, arquivo_bytes, formato, status,
        total_linhas, linhas_novas, linhas_existentes, linhas_erro, resumo, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     RETURNING ${CAMPOS}`,
    [
      dados.loja_id, dados.arquivo_nome, dados.arquivo_path, dados.arquivo_hash, dados.arquivo_bytes,
      dados.formato, dados.status, dados.total_linhas, dados.linhas_novas,
      dados.linhas_existentes, dados.linhas_erro,
      dados.resumo ? JSON.stringify(dados.resumo) : null, dados.created_by ?? null,
    ],
  );
  return rows[0];
}

export async function buscarPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${CAMPOS} FROM produto_importacoes WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

/**
 * Trava a importação para a confirmação.
 *
 * `FOR UPDATE` porque dois cliques em "Confirmar" (ou duas abas abertas)
 * chegariam juntos ao mesmo registro: sem o lock, os dois leriam status
 * VALIDADA e tentariam criar o mesmo catálogo duas vezes. O segundo espera,
 * lê APLICADA e é recusado pelo service.
 */
export async function travarParaAplicacao(id, client) {
  const { rows } = await client.query(
    `SELECT ${CAMPOS} FROM produto_importacoes WHERE id = $1 FOR UPDATE`,
    [id],
  );
  return rows[0] ?? null;
}

export async function marcarAplicada(id, totais, { client }) {
  const { rows } = await client.query(
    `UPDATE produto_importacoes
        SET status = 'APLICADA',
            produtos_criados = $2,
            codigos_barras_criados = $3,
            linhas_existentes = $4,
            resumo = $5,
            aplicada_em = now(),
            aplicada_por = $6
      WHERE id = $1
      RETURNING ${CAMPOS}`,
    [
      id, totais.produtos_criados, totais.codigos_barras_criados,
      totais.linhas_existentes,
      totais.resumo ? JSON.stringify(totais.resumo) : null,
      totais.aplicada_por ?? null,
    ],
  );
  return rows[0] ?? null;
}

export default { criar, buscarPorId, travarParaAplicacao, marcarAplicada };
