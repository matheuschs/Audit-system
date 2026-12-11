import { query } from '../config/database.js';
import { Filtros, decodificarCursor, montarPagina } from './base/paginacao.js';

/**
 * Resultado da auditoria: a base do cálculo e a gravação do apurado.
 *
 * A leitura é uma consulta só, com `FULL OUTER JOIN`, e isso é deliberado:
 * o produto pode existir no saldo e não ter sido contado (sumiu), ou ter sido
 * contado sem existir no saldo (apareceu). Os dois lados são achados de
 * auditoria, e uma consulta que privilegiasse um dos lados perderia o outro
 * — que costuma ser o mais interessante.
 */

const COLUNAS = `
  r.id, r.auditoria_id, r.produto_id,
  r.quantidade_snapshot, r.quantidade_entradas, r.quantidade_saidas,
  r.quantidade_teorica_ajustada,
  r.quantidade_contagem_1, r.quantidade_contagem_2, r.quantidade_contagem_3,
  r.contagens_extras, r.quantidade_final, r.contagem_final_numero, r.consenso,
  r.divergencia_quantidade, r.divergencia_percentual,
  r.custo_unitario, r.preco_venda, r.custo_estimado,
  r.valor_divergencia_custo, r.valor_divergencia_venda,
  r.classificacao, r.criticidade_codigo, r.criticidade_nome,
  r.criticidade_cor_hex, r.criticidade_ordem,
  r.exige_justificativa, r.exige_evidencia, r.exige_recontagem,
  r.requer_validacao_manual, r.status_tratativa, r.quantidade_ajustada,
  r.calculado_em, r.versao_calculo`;

const DADOS_PRODUTO = `
  p.codigo_produto, p.descricao AS produto_descricao,
  p.unidade_medida, p.categoria, p.marcado_critico`;

/**
 * Em quais SETORES este SKU foi bipado — a resposta a "onde eu procuro?".
 *
 * Mesma definição de `auditoriaRepo.setoresPorProduto` (a fonte que roteia a
 * recontagem): só setores de verdade, só onde houve bipagem. As duas precisam
 * concordar, senão a tela mandaria procurar num setor para onde a recontagem
 * não vai.
 *
 * Fica ATRÁS DE UMA FLAG (`filtros.com_setores`) por causa de um consumidor
 * específico: o relatório da auditoria chama esta mesma função com
 * `limite: 200_000`, e um subselect correlacionado por linha nessa escala
 * custa caro. A tela de divergências pagina de 50 em 50 e liga a flag; o
 * relatório não liga, e continua pagando zero por ela.
 */
const SETORES_BIPADOS = `
  (SELECT COALESCE(
            json_agg(json_build_object('id', ar.id::text, 'codigo', ar.codigo, 'nome', ar.nome, 'linha', ar.linha, 'rack', ar.rack, 'tipo', ar.tipo)
                     ORDER BY ar.ordem, ar.id),
            '[]'::json)
     FROM (SELECT DISTINCT ci.area_id
             FROM auditoria_contagem_itens ci
             JOIN auditoria_contagens c ON c.id = ci.contagem_id
            WHERE c.auditoria_id = r.auditoria_id
              AND ci.produto_id = r.produto_id
              -- Só onde ficou quantidade: leitura toda estornada ("Apagar
              -- histórico") não diz que o produto está naquele setor.
              AND ci.quantidade <> 0) d
     JOIN auditoria_areas ar ON ar.id = d.area_id AND NOT ar.padrao) AS setores_bipados`;

/**
 * Uma linha por produto auditado, com tudo que o cálculo precisa.
 *
 * As contagens chegam pivotadas em colunas (1, 2, 3 e o resto em JSONB): a
 * decisão de consenso precisa das três lado a lado, e resolver isso no SQL
 * evita trazer N linhas por produto para o Node só para agrupá-las de novo.
 *
 * `quantidade_contagem_N` nula significa **fora do escopo** daquela contagem,
 * e não "contado zero". A distinção existe porque a recontagem é parcial: o
 * item conforme não volta para a 2ª rodada, e tratá-lo como zero contado o
 * transformaria em não localizado do nada.
 */
export async function basePorProduto(auditoriaId, snapshotId, { client } = {}) {
  const executor = client ?? { query };

  const { rows } = await executor.query(
    `WITH snap AS (
       SELECT si.produto_id, si.quantidade, si.custo_unitario, si.preco_venda
         FROM auditoria_snapshot_itens si
        WHERE si.snapshot_id = $2
     ),
     contagens AS (
       SELECT ci.produto_id, c.numero, SUM(ci.quantidade) AS quantidade
         FROM auditoria_contagem_itens ci
         JOIN auditoria_contagens c ON c.id = ci.contagem_id
        WHERE c.auditoria_id = $1 AND c.status = 'FINALIZADA'
        GROUP BY ci.produto_id, c.numero
     ),
     contadas AS (
       SELECT produto_id,
              MAX(quantidade) FILTER (WHERE numero = 1) AS c1,
              MAX(quantidade) FILTER (WHERE numero = 2) AS c2,
              MAX(quantidade) FILTER (WHERE numero = 3) AS c3,
              -- Convertido para texto de propósito: em JSONB o número viraria
              -- double no driver, e a quantidade chegaria arredondada.
              jsonb_object_agg(numero::text, quantidade::text)
                FILTER (WHERE numero > 3)               AS extras
         FROM contagens
        GROUP BY produto_id
     ),
     -- Recontagem por edição (03/11/2026): vale o ajuste mais recente de
     -- cada produto. As leituras não mudam; o ajuste fica ao lado delas.
     ajustes AS (
       SELECT DISTINCT ON (produto_id) produto_id, quantidade_nova
         FROM auditoria_ajustes_quantidade
        WHERE auditoria_id = $1
        ORDER BY produto_id, id DESC
     ),
     movimentos AS (
       SELECT produto_id,
              COALESCE(SUM(quantidade) FILTER (WHERE tipo = 'ENTRADA'), 0) AS entradas,
              COALESCE(SUM(quantidade) FILTER (WHERE tipo = 'SAIDA'), 0)   AS saidas
         FROM auditoria_movimentacoes
        WHERE auditoria_id = $1 AND considerada
        GROUP BY produto_id
     )
     SELECT COALESCE(s.produto_id, k.produto_id)   AS produto_id,
            COALESCE(s.quantidade, 0)              AS quantidade_snapshot,
            s.custo_unitario                       AS custo_snapshot,
            s.preco_venda                          AS preco_snapshot,
            ult.custo_unitario                     AS custo_ultimo_conhecido,
            ult.preco_venda                        AS preco_ultimo_conhecido,
            k.c1, k.c2, k.c3, k.extras,
            COALESCE(m.entradas, 0)                AS quantidade_entradas,
            COALESCE(m.saidas, 0)                  AS quantidade_saidas,
            aj.quantidade_nova                     AS quantidade_ajustada,
            p.codigo_produto, p.descricao, p.marcado_critico
       FROM snap s
       FULL OUTER JOIN contadas k ON k.produto_id = s.produto_id
       JOIN produtos p ON p.id = COALESCE(s.produto_id, k.produto_id)
       LEFT JOIN movimentos m ON m.produto_id = COALESCE(s.produto_id, k.produto_id)
       LEFT JOIN ajustes aj ON aj.produto_id = COALESCE(s.produto_id, k.produto_id)
       -- Só para o item inesperado: custo do último snapshot congelado deste
       -- produto em qualquer loja (RN-21). Não é o custo desta loja, e por
       -- isso a linha sai marcada como estimada.
       LEFT JOIN LATERAL (
         SELECT si2.custo_unitario, si2.preco_venda
           FROM auditoria_snapshot_itens si2
           JOIN auditoria_snapshots sn
             ON sn.id = si2.snapshot_id AND sn.congelado_em IS NOT NULL
          WHERE si2.produto_id = k.produto_id AND si2.snapshot_id <> $2
          ORDER BY sn.congelado_em DESC
          LIMIT 1
       ) ult ON s.produto_id IS NULL
      ORDER BY 1`,
    [auditoriaId, snapshotId],
  );

  return rows;
}

/**
 * Grava o apurado, preservando o que a tratativa já produziu.
 *
 * `status_tratativa` NÃO é sobrescrito no conflito: recalcular a auditoria não
 * pode apagar uma justificativa aprovada. `versao_calculo` incrementa para que
 * a trilha mostre quantas vezes o número mudou depois de calculado.
 *
 * Usa `jsonb_to_recordset` em vez de trinta arrays paralelos de `UNNEST`: com
 * este número de colunas, um desalinhamento de posição seria invisível na
 * revisão e catastrófico no resultado.
 */
export async function gravarItens(auditoriaId, itens, { client }) {
  if (!itens.length) return 0;

  const { rowCount } = await client.query(
    `INSERT INTO auditoria_itens_resultado (
       auditoria_id, produto_id,
       quantidade_snapshot, quantidade_entradas, quantidade_saidas,
       quantidade_teorica_ajustada,
       quantidade_contagem_1, quantidade_contagem_2, quantidade_contagem_3,
       contagens_extras, quantidade_final, contagem_final_numero, consenso,
       divergencia_percentual, custo_unitario, preco_venda, custo_estimado,
       valor_divergencia_custo, valor_divergencia_venda,
       classificacao, criticidade_codigo, criticidade_nome,
       criticidade_cor_hex, criticidade_ordem,
       exige_justificativa, exige_evidencia, exige_recontagem,
       requer_validacao_manual, quantidade_ajustada
     )
     SELECT $1, t.produto_id,
            t.quantidade_snapshot, t.quantidade_entradas, t.quantidade_saidas,
            t.quantidade_teorica_ajustada,
            t.quantidade_contagem_1, t.quantidade_contagem_2, t.quantidade_contagem_3,
            t.contagens_extras, t.quantidade_final, t.contagem_final_numero, t.consenso,
            t.divergencia_percentual, t.custo_unitario, t.preco_venda, t.custo_estimado,
            t.valor_divergencia_custo, t.valor_divergencia_venda,
            t.classificacao, t.criticidade_codigo, t.criticidade_nome,
            t.criticidade_cor_hex, t.criticidade_ordem,
            t.exige_justificativa, t.exige_evidencia, t.exige_recontagem,
            t.requer_validacao_manual, t.quantidade_ajustada
       FROM jsonb_to_recordset($2::jsonb) AS t(
         produto_id bigint,
         quantidade_snapshot numeric, quantidade_entradas numeric,
         quantidade_saidas numeric, quantidade_teorica_ajustada numeric,
         quantidade_contagem_1 numeric, quantidade_contagem_2 numeric,
         quantidade_contagem_3 numeric, contagens_extras jsonb,
         quantidade_final numeric, contagem_final_numero smallint, consenso varchar,
         divergencia_percentual numeric, custo_unitario numeric, preco_venda numeric,
         custo_estimado boolean,
         valor_divergencia_custo numeric, valor_divergencia_venda numeric,
         classificacao varchar, criticidade_codigo varchar, criticidade_nome varchar,
         criticidade_cor_hex char(7), criticidade_ordem smallint,
         exige_justificativa boolean, exige_evidencia boolean,
         exige_recontagem boolean, requer_validacao_manual boolean,
         quantidade_ajustada numeric
       )
     ON CONFLICT (auditoria_id, produto_id) DO UPDATE SET
       quantidade_snapshot         = EXCLUDED.quantidade_snapshot,
       quantidade_entradas         = EXCLUDED.quantidade_entradas,
       quantidade_saidas           = EXCLUDED.quantidade_saidas,
       quantidade_teorica_ajustada = EXCLUDED.quantidade_teorica_ajustada,
       quantidade_contagem_1       = EXCLUDED.quantidade_contagem_1,
       quantidade_contagem_2       = EXCLUDED.quantidade_contagem_2,
       quantidade_contagem_3       = EXCLUDED.quantidade_contagem_3,
       contagens_extras            = EXCLUDED.contagens_extras,
       quantidade_final            = EXCLUDED.quantidade_final,
       contagem_final_numero       = EXCLUDED.contagem_final_numero,
       consenso                    = EXCLUDED.consenso,
       divergencia_percentual      = EXCLUDED.divergencia_percentual,
       custo_unitario              = EXCLUDED.custo_unitario,
       preco_venda                 = EXCLUDED.preco_venda,
       custo_estimado              = EXCLUDED.custo_estimado,
       valor_divergencia_custo     = EXCLUDED.valor_divergencia_custo,
       valor_divergencia_venda     = EXCLUDED.valor_divergencia_venda,
       classificacao               = EXCLUDED.classificacao,
       criticidade_codigo          = EXCLUDED.criticidade_codigo,
       criticidade_nome            = EXCLUDED.criticidade_nome,
       criticidade_cor_hex         = EXCLUDED.criticidade_cor_hex,
       criticidade_ordem           = EXCLUDED.criticidade_ordem,
       exige_justificativa         = EXCLUDED.exige_justificativa,
       exige_evidencia             = EXCLUDED.exige_evidencia,
       exige_recontagem            = EXCLUDED.exige_recontagem,
       requer_validacao_manual     = EXCLUDED.requer_validacao_manual,
       quantidade_ajustada         = EXCLUDED.quantidade_ajustada,
       calculado_em                = now(),
       versao_calculo              = auditoria_itens_resultado.versao_calculo + 1`,
    [auditoriaId, JSON.stringify(itens)],
  );

  return rowCount;
}

/**
 * Remove linhas de produtos que sumiram da base entre dois cálculos.
 *
 * Cenário real: reimportação do saldo em PREPARANDO troca o snapshot e um
 * produto deixa de existir na auditoria. Sem esta limpeza, o item continuaria
 * no relatório final como divergência de uma auditoria que não o auditou.
 */
export async function removerAusentes(auditoriaId, produtoIds, { client }) {
  const { rowCount } = await client.query(
    `DELETE FROM auditoria_itens_resultado
      WHERE auditoria_id = $1
        AND NOT (produto_id = ANY($2::bigint[]))
        AND status_tratativa = 'NAO_APLICAVEL'`,
    [auditoriaId, produtoIds],
  );
  return rowCount;
}

// --- consulta ---------------------------------------------------------------

/** Valor do filtro de categoria que pede os produtos sem categoria. */
export const SEM_CATEGORIA = '__SEM_CATEGORIA__';

export async function listar(auditoriaId, filtros = {}) {
  const f = new Filtros();
  f.sempre('r.auditoria_id = ?', auditoriaId);

  if (filtros.apenas_divergentes) {
    f.sempre(filtros.incluir_ajustados
      ? "(r.classificacao NOT IN ('CONFORME','CONFORME_APOS_RECONTAGEM') OR r.quantidade_ajustada IS NOT NULL)"
      : "r.classificacao NOT IN ('CONFORME','CONFORME_APOS_RECONTAGEM')");
  }
  if (filtros.classificacao?.length) {
    f.sempre('r.classificacao = ANY(?::text[])', filtros.classificacao);
  }
  if (filtros.categoria === SEM_CATEGORIA) f.sempre('p.categoria IS NULL');
  else f.seDefinido(filtros.categoria, 'p.categoria = ?');
  f.seDefinido(filtros.criticidade, 'r.criticidade_codigo = ?');
  f.seDefinido(filtros.status_tratativa, 'r.status_tratativa = ?');
  f.seDefinido(filtros.consenso, 'r.consenso = ?');

  if (filtros.exige_justificativa === true) f.sempre('r.exige_justificativa');
  // "Falta justificar": exige e nenhuma justificativa está pendente ou aprovada.
  // Reprovada não conta como resposta — o autor ainda precisa refazer.
  if (filtros.falta_justificar === true) {
    f.sempre(`r.exige_justificativa
      AND NOT EXISTS (
        SELECT 1 FROM auditoria_justificativas j
         WHERE j.item_resultado_id = r.id AND j.status IN ('PENDENTE', 'APROVADA')
      )`);
  }
  if (filtros.requer_validacao === true) f.sempre('r.requer_validacao_manual');

  if (filtros.q) {
    const termo = `%${filtros.q}%`;
    f.sempre('(p.codigo_produto ILIKE ? OR p.descricao ILIKE ?)', termo, termo);
  }

  const ordem = ORDENACOES[filtros.ordenar] ?? ORDENACOES.impacto_desc;

  // Keyset sobre a chave composta (expressão de ordenação, id). Paginar por
  // `id > cursor` com ORDER BY diferente de id devolveria itens repetidos e
  // esconderia outros — e numa lista de divergências isso significa uma perda
  // de R$ 40 mil que simplesmente não aparece na página 3.
  const cursor = decodificarCursor(filtros.cursor);
  if (cursor) {
    const comparador = ordem.direcao === 'DESC' ? '<' : '>';
    f.sempre(
      `(${ordem.expressao}, r.id) ${comparador} (?::${ordem.tipo}, ?::bigint)`,
      cursor.v,
      cursor.id,
    );
  }

  const limite = filtros.limite ?? 50;
  const indiceLimite = f.adicionarParametro(limite + 1);

  const { rows } = await query(
    `SELECT ${COLUNAS}, ${DADOS_PRODUTO},
            ${filtros.com_setores ? SETORES_BIPADOS : "'[]'::json AS setores_bipados"},
            ${ordem.expressao} AS _ordenacao
       FROM auditoria_itens_resultado r
       JOIN produtos p ON p.id = r.produto_id
       ${f.where}
      ORDER BY ${ordem.expressao} ${ordem.direcao}, r.id ${ordem.direcao}
      LIMIT $${indiceLimite}`,
    f.parametros,
  );

  const pagina = montarPagina(rows, limite, (linha) => ({
    v: linha._ordenacao,
    id: String(linha.id),
  }));

  for (const linha of pagina.data) delete linha._ordenacao;
  return pagina;
}

/**
 * Ordenações oferecidas.
 *
 * O padrão é impacto financeiro decrescente em valor ABSOLUTO: ninguém trata
 * doze mil divergências em ordem alfabética, e uma sobra de R$ 8.000 merece a
 * mesma atenção que uma falta de R$ 8.000 (RN-25).
 *
 * `NULLS LAST` não aparece aqui de propósito: com o keyset composto, uma
 * ordenação que joga nulos para o fim quebra a comparação de linha. As
 * expressões usam COALESCE para que todo valor seja comparável.
 */
const ORDENACOES = Object.freeze({
  impacto_desc: { expressao: 'abs(r.valor_divergencia_custo)', direcao: 'DESC', tipo: 'numeric' },
  impacto_asc: { expressao: 'abs(r.valor_divergencia_custo)', direcao: 'ASC', tipo: 'numeric' },
  quantidade_desc: { expressao: 'abs(r.divergencia_quantidade)', direcao: 'DESC', tipo: 'numeric' },
  criticidade_desc: { expressao: 'COALESCE(r.criticidade_ordem, 0)', direcao: 'DESC', tipo: 'smallint' },
  produto: { expressao: 'p.descricao', direcao: 'ASC', tipo: 'text' },
});

export const ORDENACOES_VALIDAS = Object.keys(ORDENACOES);

export async function obterItem(auditoriaId, produtoId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS}, ${DADOS_PRODUTO}
       FROM auditoria_itens_resultado r
       JOIN produtos p ON p.id = r.produto_id
      WHERE r.auditoria_id = $1 AND r.produto_id = $2`,
    [auditoriaId, produtoId],
  );
  return rows[0] ?? null;
}

/** Contadores e financeiro por classificação — a base do painel. */
export async function resumo(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT classificacao,
            count(*)::int AS total,
            COALESCE(SUM(valor_divergencia_custo), 0)      AS liquida_custo,
            COALESCE(SUM(abs(valor_divergencia_custo)), 0) AS absoluta_custo,
            COALESCE(SUM(valor_divergencia_venda), 0)      AS liquida_venda,
            COALESCE(SUM(abs(valor_divergencia_venda)), 0) AS absoluta_venda,
            COALESCE(SUM(divergencia_quantidade), 0)       AS divergencia_quantidade
       FROM auditoria_itens_resultado
      WHERE auditoria_id = $1
      GROUP BY classificacao
      ORDER BY classificacao`,
    [auditoriaId],
  );
  return rows;
}

/** Produtos que entram na próxima contagem (RN-17/RN-19). */
export async function itensParaRecontagem(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT produto_id FROM auditoria_itens_resultado
      WHERE auditoria_id = $1 AND exige_recontagem
      ORDER BY abs(valor_divergencia_custo) DESC`,
    [auditoriaId],
  );
  return rows.map((r) => String(r.produto_id));
}

/**
 * Quantas SKUs divergentes caíram em cada setor — o "onde procurar" da tela
 * de encerramento.
 *
 * Ali não existe lista de item nenhum, só contadores, então o encaixe honesto
 * é este agregado: "12 em Perfumaria, 4 no Estoque" diz para onde mandar
 * gente reconferir antes de encerrar, que é a decisão daquela tela.
 *
 * Uma SKU bipada em dois setores conta nos dois: a pergunta é "onde ela pode
 * estar", não "de quem é a culpa", e dividir a divergência pela metade entre
 * os setores só produziria números que não somam com a lista.
 */
export async function divergenciasPorSetor(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ar.id::text AS area_id, ar.codigo, ar.nome,
            count(DISTINCT r.produto_id)::int AS skus_divergentes
       FROM auditoria_itens_resultado r
       JOIN auditoria_contagem_itens ci ON ci.produto_id = r.produto_id
       JOIN auditoria_contagens c
         ON c.id = ci.contagem_id AND c.auditoria_id = r.auditoria_id
       JOIN auditoria_areas ar ON ar.id = ci.area_id AND NOT ar.padrao
      WHERE r.auditoria_id = $1
        AND r.classificacao NOT IN ('CONFORME', 'CONFORME_APOS_RECONTAGEM')
        AND (ci.total_scans > 0 OR ci.quantidade <> 0)
      GROUP BY ar.id, ar.codigo, ar.nome
      ORDER BY count(DISTINCT r.produto_id) DESC, ar.ordem, ar.id`,
    [auditoriaId],
  );
  return rows;
}

export async function contadores(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE classificacao NOT IN
              ('CONFORME','CONFORME_APOS_RECONTAGEM'))::int AS divergentes,
            count(*) FILTER (WHERE exige_recontagem)::int   AS para_recontagem,
            count(*) FILTER (WHERE requer_validacao_manual)::int AS sem_consenso,
            count(*) FILTER (WHERE exige_justificativa)::int AS exigem_justificativa
       FROM auditoria_itens_resultado
      WHERE auditoria_id = $1`,
    [auditoriaId],
  );
  return rows[0];
}

/**
 * Resumo da apuração para as notificações — os números que as mensagens citam.
 *
 * Numa consulta só porque toda notificação de resultado precisa do mesmo
 * conjunto (quanto foi analisado, quanto divergiu, quanto isso vale, o que é
 * crítico), e porque estes números precisam ser coerentes entre si: calculados
 * em consultas separadas, poderiam vir de instantes diferentes e o e-mail
 * diria "37 divergências" ao lado de um índice que não bate com 37.
 *
 * A base financeira segue o parâmetro da auditoria (`CUSTO` ou `VENDA`, RN-06),
 * já congelado — a mesma escolha que a criticidade usou ao classificar.
 */
export async function resumoParaNotificacao(auditoriaId, { base = 'CUSTO', client } = {}) {
  const executor = client ?? { query };
  const coluna = base === 'VENDA' ? 'valor_divergencia_venda' : 'valor_divergencia_custo';

  const { rows } = await executor.query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE classificacao NOT IN
              ('CONFORME','CONFORME_APOS_RECONTAGEM'))::int AS divergentes,
            count(*) FILTER (WHERE criticidade_codigo = 'CRITICA')::int AS criticos,
            COALESCE(sum(abs(${coluna})), 0)::numeric AS valor_divergencia,
            COALESCE(sum(abs(${coluna})) FILTER
              (WHERE criticidade_codigo = 'CRITICA'), 0)::numeric AS valor_criticos,
            -- RN-23: a conformidade em UNIDADES já gravada nos indicadores (NULL enquanto a
            -- auditoria ainda não foi encerrada) — o número que a Central e o histórico mostram.
            (SELECT acuracidade_sku FROM auditoria_indicadores WHERE auditoria_id = $1)
              AS acuracidade_unidades
       FROM auditoria_itens_resultado
      WHERE auditoria_id = $1`,
    [auditoriaId],
  );

  const resumo = rows[0];
  const total = Number(resumo.total) || 0;

  return {
    total,
    divergentes: Number(resumo.divergentes) || 0,
    criticos: Number(resumo.criticos) || 0,
    valor_divergencia: Number(resumo.valor_divergencia) || 0,
    valor_criticos: Number(resumo.valor_criticos) || 0,
    indice_divergencia: total ? (Number(resumo.divergentes) / total) * 100 : 0,
    // Conformidade em UNIDADES (RN-23): o que as mensagens de auditoria finalizada citam.
    // `indice_divergencia` é por SKU e segue só como contagem, nos alertas de limite.
    acuracidade_unidades: resumo.acuracidade_unidades === null ? null : Number(resumo.acuracidade_unidades),
  };
}

/** Os itens críticos que a notificação cita nominalmente — poucos, os maiores. */
export async function exemplosCriticos(auditoriaId, { base = 'CUSTO', limite = 5, client } = {}) {
  const executor = client ?? { query };
  const coluna = base === 'VENDA' ? 'valor_divergencia_venda' : 'valor_divergencia_custo';

  const { rows } = await executor.query(
    `SELECT p.codigo_produto, p.descricao,
            r.quantidade_teorica_ajustada, r.quantidade_final,
            abs(r.${coluna})::numeric AS valor
       FROM auditoria_itens_resultado r
       JOIN produtos p ON p.id = r.produto_id
      WHERE r.auditoria_id = $1 AND r.criticidade_codigo = 'CRITICA'
      ORDER BY abs(r.${coluna}) DESC
      LIMIT $2`,
    [auditoriaId, limite],
  );

  return rows.map((r) => ({
    descricao: `${r.codigo_produto} — ${r.descricao}`,
    detalhe: `esperado ${r.quantidade_teorica_ajustada}, contado ${r.quantidade_final}`,
  }));
}

/** Tudo que o cálculo dos indicadores precisa, sem trazer colunas de tela. */
export async function itensParaIndicadores(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT classificacao, quantidade_teorica_ajustada, quantidade_final,
            custo_unitario, preco_venda,
            valor_divergencia_custo, valor_divergencia_venda,
            requer_validacao_manual, exige_justificativa
       FROM auditoria_itens_resultado
      WHERE auditoria_id = $1`,
    [auditoriaId],
  );
  return rows;
}

/** Confirma manualmente um item sem consenso entre as contagens (RN-20). */
export async function confirmarValidacaoManual(itemResultadoId, { client }) {
  const { rows } = await client.query(
    `UPDATE auditoria_itens_resultado
        SET requer_validacao_manual = FALSE
      WHERE id = $1 AND requer_validacao_manual
      RETURNING id, auditoria_id, produto_id`,
    [itemResultadoId],
  );
  return rows[0] ?? null;
}

/**
 * Todos os campos de todos os itens apurados, sem whitelist — usado só para
 * congelar o resultado por inteiro na reabertura (RN-33). Nenhuma outra rota
 * deveria consumir isto: `listar`/`obterItem` já cobrem toda leitura normal.
 */
export async function listarCompleto(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    'SELECT * FROM auditoria_itens_resultado WHERE auditoria_id = $1 ORDER BY id',
    [auditoriaId],
  );
  return rows;
}

/**
 * O que o mapeamento mostra de cada SKU: o saldo importado (o do snapshot, sem
 * movimentações), o teórico ajustado e a quantidade final — e a divergência já
 * calculada no banco, a MESMA da tela de divergências. Uma linha por produto
 * auditado, conforme ou não.
 */
export async function itensParaMapeamento(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT r.produto_id, p.codigo_produto AS sku, p.descricao,
            r.quantidade_snapshot, r.quantidade_teorica_ajustada, r.quantidade_final,
            r.quantidade_ajustada, r.divergencia_quantidade,
            aj.setores AS recontagem_setores
       FROM auditoria_itens_resultado r
       JOIN produtos p ON p.id = r.produto_id
       -- Os setores onde a recontagem (a última edição de quantidade) encontrou o produto.
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
                  'nome', ar.nome, 'linha', ar.linha, 'rack', ar.rack, 'tipo', ar.tipo,
                  'quantidade', l.quantidade) ORDER BY ar.ordem, ar.id) AS setores
           FROM auditoria_ajuste_setores l
           JOIN auditoria_areas ar ON ar.id = l.area_id
          WHERE l.ajuste_id = (SELECT max(x.id) FROM auditoria_ajustes_quantidade x
                                WHERE x.auditoria_id = r.auditoria_id AND x.produto_id = r.produto_id)
       ) aj ON TRUE
      WHERE r.auditoria_id = $1`,
    [auditoriaId],
  );
  return rows;
}

/** Uma edição de quantidade (recontagem por edição). Nunca se apaga nem se altera. */
export async function registrarAjuste({ auditoriaId, produtoId, anterior, nova, motivo, usuarioId, setores = [] }, { client }) {
  const { rows } = await client.query(
    `INSERT INTO auditoria_ajustes_quantidade
       (auditoria_id, produto_id, quantidade_anterior, quantidade_nova, motivo, usuario_id)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, created_at`,
    [auditoriaId, produtoId, anterior ?? null, nova, motivo || null, usuarioId],
  );
  // Uma linha por setor onde a recontagem achou o produto; a soma é `nova`.
  if (setores.length) {
    await client.query(
      `INSERT INTO auditoria_ajuste_setores (ajuste_id, area_id, quantidade)
       SELECT $1, t.area_id, t.quantidade
         FROM UNNEST($2::bigint[], $3::numeric[]) AS t(area_id, quantidade)`,
      [rows[0].id, setores.map((s) => s.area_id), setores.map((s) => s.quantidade)],
    );
  }
  return rows[0];
}

/**
 * Setores que entraram na contagem normal: os que têm ao menos uma leitura (a área
 * padrão, que não é um setor de verdade, fica de fora). É a lista de onde a
 * recontagem pode dizer que encontrou o produto.
 */
export async function setoresContados(auditoriaId, { produtoId = null, client } = {}) {
  const executor = client ?? { query };
  // Com `produtoId`, cada setor traz também o que ESSE produto teve nele: `bipado` (líquido,
  // com os estornos) na contagem normal e `recontado` na última edição de quantidade (nulo
  // se o produto não entrou nela). É o ponto de partida do editor da recontagem.
  const { rows } = await executor.query(
    `SELECT a.id, a.codigo, a.nome, a.linha, a.rack, a.tipo, a.ordem,
            COALESCE((SELECT SUM(s.quantidade_aplicada) FROM auditoria_scans s
                       WHERE s.auditoria_id = a.auditoria_id AND s.area_id = a.id
                         AND s.produto_id = $2::bigint AND s.status IN ('APLICADO','ESTORNADO')), 0) AS bipado,
            (SELECT l.quantidade FROM auditoria_ajuste_setores l
              WHERE l.area_id = a.id
                AND l.ajuste_id = (SELECT max(x.id) FROM auditoria_ajustes_quantidade x
                                    WHERE x.auditoria_id = a.auditoria_id AND x.produto_id = $2::bigint)) AS recontado
       FROM auditoria_areas a
      WHERE a.auditoria_id = $1 AND NOT a.padrao
        AND EXISTS (SELECT 1 FROM auditoria_scans s WHERE s.area_id = a.id)
      ORDER BY a.ordem, a.id`,
    [auditoriaId, produtoId],
  );
  return rows;
}

/** Histórico das edições de um SKU, da mais recente para a mais antiga. */
export async function ajustesDoProduto(auditoriaId, produtoId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT a.id, a.quantidade_anterior, a.quantidade_nova, a.motivo, a.created_at,
            u.nome AS usuario_nome,
            (SELECT COALESCE(json_agg(json_build_object(
                      'id', ar.id, 'nome', ar.nome, 'linha', ar.linha, 'rack', ar.rack,
                      'tipo', ar.tipo, 'quantidade', l.quantidade) ORDER BY ar.ordem, ar.id), '[]'::json)
               FROM auditoria_ajuste_setores l
               JOIN auditoria_areas ar ON ar.id = l.area_id
              WHERE l.ajuste_id = a.id) AS setores
       FROM auditoria_ajustes_quantidade a
       JOIN usuarios u ON u.id = a.usuario_id
      WHERE a.auditoria_id = $1 AND a.produto_id = $2
      ORDER BY a.id DESC`,
    [auditoriaId, produtoId],
  );
  return rows;
}

export default {
  divergenciasPorSetor,
  registrarAjuste,
  setoresContados,
  ajustesDoProduto,
  basePorProduto,
  listarCompleto,
  itensParaMapeamento,
  confirmarValidacaoManual,
  gravarItens,
  removerAusentes,
  listar,
  obterItem,
  resumo,
  itensParaRecontagem,
  contadores,
  resumoParaNotificacao,
  exemplosCriticos,
  itensParaIndicadores,
  ORDENACOES_VALIDAS,
};
