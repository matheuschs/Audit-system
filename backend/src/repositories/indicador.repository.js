import { query } from '../config/database.js';

/**
 * Indicadores materializados no encerramento (RN-31).
 *
 * Depois de `FINALIZADA`, esta é a fonte da verdade de `GET /indicadores` —
 * não o cálculo ao vivo. "Congelar o resultado" significa exatamente isto:
 * reabrir a configuração de tolerância amanhã não pode fazer o dashboard de
 * uma auditoria de agosto mudar de número sozinho.
 */

const COLUNAS = Object.freeze([
  'total_skus', 'skus_conformes', 'skus_conformes_pos_recontagem', 'skus_divergentes',
  'skus_falta', 'skus_sobra', 'skus_nao_localizados', 'skus_inesperados',
  'quantidade_teorica', 'quantidade_fisica', 'unidades_corretas', 'unidades_base',
  'valor_teorico_custo', 'valor_teorico_venda',
  'valor_falta_custo', 'valor_sobra_custo', 'valor_falta_venda', 'valor_sobra_venda',
  'divergencia_liquida_custo', 'divergencia_absoluta_custo',
  'divergencia_liquida_venda', 'divergencia_absoluta_venda',
  'acuracidade_sku', 'acuracidade_financeira_custo', 'acuracidade_financeira_venda',
  'acuracidade_custo_anomala', 'acuracidade_venda_anomala',
  'total_scans', 'total_auditores', 'duracao_contagem_minutos',
]);

export async function buscar(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT auditoria_id, ${COLUNAS.join(', ')}, calculado_em
       FROM auditoria_indicadores WHERE auditoria_id = $1`,
    [auditoriaId],
  );
  return rows[0] ?? null;
}

/**
 * Grava o instantâneo. `ON CONFLICT DO UPDATE` cobre a reabertura seguida de
 * novo encerramento — mesma auditoria, indicadores substituídos por inteiro.
 */
export async function materializar(auditoriaId, dados, { client }) {
  const colunas = COLUNAS.join(', ');
  const marcadores = COLUNAS.map((_, i) => `$${i + 2}`).join(', ');
  const atualizacoes = COLUNAS.map((c) => `${c} = EXCLUDED.${c}`).join(', ');

  const { rows } = await client.query(
    `INSERT INTO auditoria_indicadores (auditoria_id, ${colunas})
     VALUES ($1, ${marcadores})
     ON CONFLICT (auditoria_id) DO UPDATE SET ${atualizacoes}, calculado_em = now()
     RETURNING auditoria_id, ${colunas}, calculado_em`,
    [auditoriaId, ...COLUNAS.map((c) => dados[c] ?? null)],
  );
  return rows[0];
}

export default { buscar, materializar };
