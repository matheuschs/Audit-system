import { CONFIGURACOES_PADRAO } from '../../backend/src/config/parametros.js';

/**
 * Parâmetros globais do sistema.
 *
 * Idempotente e conservador: cria o que falta e atualiza apenas a descrição.
 * O VALOR de um parâmetro já existente nunca é sobrescrito — se o Grupo
 * Exemplo ajustou a tolerância de divergência, um deploy não pode desfazer
 * esse ajuste em silêncio.
 */
export const nome = 'parâmetros globais';

export async function executar(client, log) {
  let criados = 0;

  for (const p of CONFIGURACOES_PADRAO) {
    const { rowCount } = await client.query(
      `INSERT INTO configuracoes (chave, escopo_tipo, escopo_id, valor, tipo_dado, descricao, editavel)
       VALUES ($1, 'GLOBAL', NULL, $2::jsonb, $3, $4, $5)
       ON CONFLICT (chave, escopo_tipo, COALESCE(escopo_id, 0))
       DO UPDATE SET descricao = EXCLUDED.descricao, tipo_dado = EXCLUDED.tipo_dado
       RETURNING (xmax = 0) AS inserido`,
      [p.chave, JSON.stringify(p.valor), p.tipo, p.descricao, p.editavel ?? true],
    );
    if (rowCount) criados += 1;
  }

  log(`${CONFIGURACOES_PADRAO.length} parâmetros sincronizados (valores existentes preservados)`);
  return criados;
}
