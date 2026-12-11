import { CRITICIDADES_PADRAO, MOTIVOS_PADRAO, MOTIVOS_DEVOLUCAO_PADRAO } from '../../backend/src/config/parametros.js';

/**
 * Faixas de criticidade e motivos de divergência.
 *
 * Só cria o que ainda não existe. Uma faixa que o administrador ajustou
 * (ex.: subiu o limite de CRÍTICA para R$ 5.000) não é revertida por deploy.
 */
export const nome = 'criticidades e motivos de divergência';

export async function executar(client, log) {
  // --- faixas de criticidade ---------------------------------------------
  let faixasCriadas = 0;

  for (const c of CRITICIDADES_PADRAO) {
    // numrange semiaberto: [min, max) — o limite superior pertence à próxima
    // faixa, então R$ 50,00 exatos caem em MÉDIA, não em BAIXA.
    const faixa = c.max === null ? `[${c.min},)` : `[${c.min},${c.max})`;

    const { rowCount } = await client.query(
      // Casts explícitos: sem eles o Postgres deduz text no SELECT e
      // varchar no NOT EXISTS para o mesmo $1, e recusa a query (42P08).
      `INSERT INTO criticidade_faixas
         (codigo, nome, cor_hex, base_calculo, faixa, ordem,
          exige_justificativa, exige_evidencia, exige_terceira_contagem,
          escopo_tipo, escopo_id)
       SELECT $1::varchar, $2::varchar, $3::char(7), 'CUSTO', $4::numrange, $5::smallint,
              $6::boolean, $7::boolean, $8::boolean, 'GLOBAL', NULL
        WHERE NOT EXISTS (
          SELECT 1 FROM criticidade_faixas
           WHERE codigo = $1::varchar AND escopo_tipo = 'GLOBAL'
             AND base_calculo = 'CUSTO' AND ativo
        )`,
      [c.codigo, c.nome, c.cor, faixa, c.ordem, c.justificativa, c.evidencia, c.terceira],
    );
    faixasCriadas += rowCount;
  }
  log(
    faixasCriadas
      ? `${faixasCriadas} faixas de criticidade criadas`
      : 'faixas de criticidade já configuradas; nada alterado',
  );

  // --- motivos de divergência --------------------------------------------
  for (const [indice, m] of MOTIVOS_PADRAO.entries()) {
    await client.query(
      `INSERT INTO motivos_divergencia
         (codigo, nome, categoria, tipo_aplicavel, exige_observacao, exige_evidencia, ordem)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (codigo) DO UPDATE
         SET nome = EXCLUDED.nome,
             categoria = EXCLUDED.categoria,
             ordem = EXCLUDED.ordem`,
      [m.codigo, m.nome, m.categoria, m.tipo, m.observacao, m.evidencia, indice + 1],
    );
  }
  log(`${MOTIVOS_PADRAO.length} motivos de divergência sincronizados`);

  // --- motivos de devolução/reprovação de etapa ---------------------------
  for (const [indice, m] of MOTIVOS_DEVOLUCAO_PADRAO.entries()) {
    await client.query(
      `INSERT INTO motivos_devolucao (codigo, nome, aplicavel_a, ordem)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (codigo) DO UPDATE
         SET nome = EXCLUDED.nome,
             aplicavel_a = EXCLUDED.aplicavel_a,
             ordem = EXCLUDED.ordem`,
      [m.codigo, m.nome, m.aplicavel_a, indice + 1],
    );
  }
  log(`${MOTIVOS_DEVOLUCAO_PADRAO.length} motivos de devolução sincronizados`);
}
