import { query } from '../config/database.js';

/**
 * Templates reutilizáveis de mapeamento de colunas (seção 7).
 *
 * A tabela existe desde a Fase 2 (`importacao_mapeamentos`), mas nenhum
 * fluxo a usava — o mapeamento de arquivo sempre foi ad-hoc, confirmado pelo
 * gestor a cada envio. A integração ERP é o primeiro consumidor real: como
 * não há tela de confirmação no meio de uma sincronização automática, o mapa
 * sugerido na primeira vez precisa ficar guardado para as próximas (RN-01
 * aplicada sem intervenção manual a cada ciclo).
 */

export async function buscarPadrao({ lojaId, origemPrefixo }, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT id, nome, loja_id, origem, mapa, decimal_sep
       FROM importacao_mapeamentos
      WHERE ativo AND padrao
        AND origem ILIKE $1
        AND (loja_id = $2 OR loja_id IS NULL)
      ORDER BY (loja_id IS NULL) ASC
      LIMIT 1`,
    [`${origemPrefixo}%`, lojaId ?? null],
  );
  return rows[0] ?? null;
}

/**
 * Salva o mapa detectado automaticamente como o novo template padrão global
 * para esta origem — a próxima sincronização reaproveita em vez de detectar
 * de novo. Um template por escopo (`loja_id` OU global): a troca desativa o
 * anterior antes de inserir, para respeitar o índice único parcial
 * `mapeamentos_padrao_uk`.
 */
export async function salvarPadraoGlobal({ nome, origem, mapa }, { client }) {
  await client.query(
    `UPDATE importacao_mapeamentos SET padrao = FALSE
      WHERE loja_id IS NULL AND padrao AND ativo AND origem ILIKE $1`,
    [`${origem}%`],
  );
  const { rows } = await client.query(
    `INSERT INTO importacao_mapeamentos (nome, loja_id, origem, mapa, padrao)
     VALUES ($1, NULL, $2, $3::jsonb, TRUE)
     RETURNING id, nome, loja_id, origem, mapa`,
    [nome, origem, JSON.stringify(mapa)],
  );
  return rows[0];
}

export default { buscarPadrao, salvarPadraoGlobal };
