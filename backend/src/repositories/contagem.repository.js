import { query } from '../config/database.js';
import { Filtros, decodificarCursor, montarPagina } from './base/paginacao.js';

/**
 * Contagens e o agregado por produto/área.
 *
 * O agregado é derivado dos scans, mas materializado: somar milhões de
 * leituras a cada consulta de progresso não sobrevive a uma auditoria real
 * (risco R-09). Quem escreve nele é sempre a mesma transação que gravou o
 * scan — nunca um job posterior, que deixaria uma janela em que o número na
 * tela do auditor não bate com o banco.
 */

const COLUNAS_BASE = `
  id, auditoria_id, numero, escopo, motivo_geracao, status,
  total_itens_previstos, iniciada_em, iniciada_por, finalizada_em,
  finalizada_por, observacao`;

const COLUNAS = `
  c.id, c.auditoria_id, c.numero, c.escopo, c.motivo_geracao, c.status,
  c.total_itens_previstos, c.iniciada_em, c.iniciada_por, c.finalizada_em,
  c.finalizada_por, c.observacao`;

export async function abrir(
  { auditoriaId, numero, escopo, motivoGeracao, totalPrevistos, autorId },
  { client },
) {
  const { rows } = await client.query(
    `INSERT INTO auditoria_contagens
       (auditoria_id, numero, escopo, motivo_geracao, total_itens_previstos, iniciada_por)
     VALUES ($1, $2, COALESCE($3,'TOTAL'), $4, COALESCE($5,0), $6)
     RETURNING ${COLUNAS_BASE}`,
    [auditoriaId, numero, escopo ?? null, motivoGeracao ?? null, totalPrevistos ?? 0, autorId ?? null],
  );
  return rows[0];
}

export async function buscarPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS} FROM auditoria_contagens c WHERE c.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

/** Contagem ABERTA ou PAUSADA da auditoria — no máximo uma, por índice único. */
export async function ativaDaAuditoria(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS} FROM auditoria_contagens c
      WHERE c.auditoria_id = $1 AND c.status IN ('ABERTA','PAUSADA')`,
    [auditoriaId],
  );
  return rows[0] ?? null;
}

export async function listarDaAuditoria(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS},
            u.nome AS iniciada_por_nome,
            (SELECT count(*)::int FROM auditoria_scans s WHERE s.contagem_id = c.id) AS total_scans
       FROM auditoria_contagens c
       LEFT JOIN usuarios u ON u.id = c.iniciada_por
      WHERE c.auditoria_id = $1
      ORDER BY c.numero`,
    [auditoriaId],
  );
  return rows;
}

/**
 * Trava a contagem para leitura enquanto o lote é gravado.
 *
 * FOR SHARE (e não FOR UPDATE) porque três auditores gravando ao mesmo tempo
 * podem compartilhar a trava sem se serializar; quem precisa de exclusividade
 * é o encerramento, que usa FOR UPDATE e por isso espera os lotes em curso.
 */
export async function travarParaLeitura(contagemId, client) {
  const { rows } = await client.query(
    `SELECT ${COLUNAS} FROM auditoria_contagens c WHERE c.id = $1 FOR SHARE`,
    [contagemId],
  );
  return rows[0] ?? null;
}

export async function travarAtiva(auditoriaId, client) {
  const { rows } = await client.query(
    `SELECT ${COLUNAS} FROM auditoria_contagens c
      WHERE c.auditoria_id = $1 AND c.status IN ('ABERTA','PAUSADA')
      FOR UPDATE`,
    [auditoriaId],
  );
  return rows[0] ?? null;
}

/** Pausar/retomar. Não muda o status da auditoria, só o da contagem. */
export async function definirStatus(id, status, { client }) {
  const { rows } = await client.query(
    `UPDATE auditoria_contagens SET status = $2
      WHERE id = $1 AND status IN ('ABERTA','PAUSADA')
      RETURNING ${COLUNAS_BASE}`,
    [id, status],
  );
  return rows[0] ?? null;
}

export async function finalizar(id, autorId, { client }) {
  const { rows } = await client.query(
    `UPDATE auditoria_contagens
        SET status = 'FINALIZADA', finalizada_em = now(), finalizada_por = $2
      WHERE id = $1 AND status IN ('ABERTA','PAUSADA')
      RETURNING ${COLUNAS_BASE}`,
    [id, autorId ?? null],
  );
  return rows[0] ?? null;
}

// --- escopo da contagem -----------------------------------------------------
//
// UMA regra, para as duas funções abaixo: **existir linha no agregado
// significa "este produto está nesta contagem"**.
//
// Na contagem nº 1 o escopo é o snapshot inteiro; na recontagem, só os itens
// que não fecharam. O item conforme não ganha linha na 2ª rodada, e a apuração
// lê essa ausência como "fora do escopo" — não como "contado zero", que o
// transformaria em não localizado do nada (RN-17/RN-18).
//
// O zero pré-semeado, por sua vez, é resposta de verdade: se o auditor
// percorrer a lista e não achar o item, a quantidade fica zero, e é isso que a
// contagem apurou.
//
// A alternativa seria a ausência significar uma coisa na contagem total e
// outra na parcial. Invariante que muda de sentido conforme o caso é onde os
// defeitos se escondem.

/** Escopo da contagem nº 1: todo o snapshot congelado. */
export async function preSemearDoSnapshot(contagemId, areaId, snapshotId, { client }) {
  const { rowCount } = await client.query(
    `INSERT INTO auditoria_contagem_itens
       (contagem_id, produto_id, area_id, quantidade, total_scans, esperado_nesta_contagem)
     SELECT $1, si.produto_id, $2, 0, 0, TRUE
       FROM auditoria_snapshot_itens si
      WHERE si.snapshot_id = $3
      ORDER BY si.produto_id
     ON CONFLICT (contagem_id, produto_id, area_id) DO NOTHING`,
    [contagemId, areaId, snapshotId],
  );
  return rowCount;
}

/**
 * Saldo importado depois de a contagem começar: alinha a contagem nº 1 com ele.
 * Semeia com zero o que está no saldo e ninguém bipou, e marca como inesperado o
 * que foi bipado e não está no saldo. Roda no encerramento, antes de apurar.
 */
export async function conciliarComSaldo({ contagemId, areaId, snapshotId, totalSkus }, { client }) {
  await preSemearDoSnapshot(contagemId, areaId, snapshotId, { client });
  await client.query(
    `UPDATE auditoria_contagem_itens ci
        SET esperado_nesta_contagem = FALSE
      WHERE ci.contagem_id = $1 AND ci.esperado_nesta_contagem
        AND NOT EXISTS (SELECT 1 FROM auditoria_snapshot_itens si
                         WHERE si.snapshot_id = $2 AND si.produto_id = ci.produto_id)`,
    [contagemId, snapshotId],
  );
  await client.query(
    'UPDATE auditoria_contagens SET total_itens_previstos = $2 WHERE id = $1',
    [contagemId, totalSkus],
  );
}

/** Escopo de uma recontagem parcial: a lista de produtos que voltam. */
export async function preSemearItens(contagemId, areaId, produtoIds, { client }) {
  if (!produtoIds.length) return 0;

  const { rowCount } = await client.query(
    `INSERT INTO auditoria_contagem_itens
       (contagem_id, produto_id, area_id, quantidade, total_scans, esperado_nesta_contagem)
     SELECT $1, t.produto_id, $2, 0, 0, TRUE
       FROM UNNEST($3::bigint[]) AS t(produto_id)
      ORDER BY t.produto_id
     ON CONFLICT (contagem_id, produto_id, area_id) DO NOTHING`,
    [contagemId, areaId, produtoIds],
  );
  return rowCount;
}

/**
 * Itens que a rodada de recontagem pede, por setor. `contado` = já bipado
 * nesta rodada. Só o que foi semeado para recontar (`esperado_nesta_contagem`):
 * produto bipado fora do escopo não é "a recontar".
 */
export async function listarARecontar(contagemId, { areaIds }) {
  const { rows } = await query(
    `SELECT ci.produto_id, ci.area_id, p.codigo_produto, p.descricao,
            (ci.total_scans > 0) AS contado
       FROM auditoria_contagem_itens ci
       JOIN produtos p ON p.id = ci.produto_id
      WHERE ci.contagem_id = $1 AND ci.esperado_nesta_contagem
        AND ci.area_id = ANY($2::bigint[])
      ORDER BY ci.area_id, p.descricao`,
    [contagemId, areaIds],
  );
  return rows;
}

/** Código e descrição de produtos — a prévia da recontagem mostra o que cai em cada setor. */
export async function descreverProdutos(produtoIds) {
  if (!produtoIds.length) return [];
  const { rows } = await query(
    'SELECT id, codigo_produto, descricao FROM produtos WHERE id = ANY($1::bigint[]) ORDER BY descricao',
    [produtoIds],
  );
  return rows;
}

/**
 * Recontagem com setores atribuídos: cada produto entra no escopo dos
 * setores em que deve ser recontado — pares (produto, setor), não um setor só.
 */
export async function preSemearPares(contagemId, pares, { client }) {
  if (!pares.length) return 0;
  const { rowCount } = await client.query(
    `INSERT INTO auditoria_contagem_itens
       (contagem_id, produto_id, area_id, quantidade, total_scans, esperado_nesta_contagem)
     SELECT $1, t.produto_id, t.area_id, 0, 0, TRUE
       FROM UNNEST($2::bigint[], $3::bigint[]) AS t(produto_id, area_id)
      ORDER BY t.produto_id, t.area_id
     ON CONFLICT (contagem_id, produto_id, area_id) DO NOTHING`,
    [contagemId, pares.map((p) => p.produto_id), pares.map((p) => p.area_id)],
  );
  return rowCount;
}

// --- agregado --------------------------------------------------------------
//
// A escrita no agregado não fica aqui: acontece na mesma instrução SQL que
// grava o scan, em `scan.repository.js`. Separar as duas criaria uma janela
// em que a leitura está gravada e a soma não — e é justamente nessa janela
// que a rede cai.

/**
 * Progresso agregado (RN-08).
 *
 * Todos os números aqui são totais da contagem. Nenhum revela a quantidade
 * esperada de um produto — o auditor vê o quanto andou, nunca o gabarito.
 */
export async function progresso(contagemId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT
       (SELECT count(DISTINCT produto_id)::int FROM auditoria_contagem_itens
         WHERE contagem_id = $1 AND quantidade > 0)                        AS skus_contados,
       (SELECT count(DISTINCT produto_id)::int FROM auditoria_contagem_itens
         WHERE contagem_id = $1 AND quantidade > 0
           AND NOT esperado_nesta_contagem)                                AS skus_inesperados,
       (SELECT COALESCE(SUM(quantidade), 0) FROM auditoria_contagem_itens
         WHERE contagem_id = $1)                                          AS quantidade_contada,
       (SELECT count(*)::int FROM auditoria_scans
         WHERE contagem_id = $1)                                          AS total_scans,
       (SELECT count(*)::int FROM auditoria_scans
         WHERE contagem_id = $1 AND status = 'PRODUTO_NAO_ENCONTRADO')    AS pendencias,
       (SELECT count(DISTINCT usuario_id)::int FROM auditoria_scans
         WHERE contagem_id = $1)                                          AS total_auditores,
       (SELECT max(registrado_em) FROM auditoria_scans
         WHERE contagem_id = $1)                                          AS ultima_leitura_em`,
    [contagemId],
  );
  return rows[0];
}

/**
 * Progresso agregado por área ("setor" na UI do Auditor) — mesma regra de
 * RN-08 do `progresso()` acima, só que uma linha por área em vez de uma soma
 * só. `total_previsto` conta a partir do agregado pré-semeado (toda área
 * ganha uma linha por produto do escopo em `preSemearDoSnapshot`/
 * `preSemearItens`), não da tabela de áreas — é o mesmo "existir linha
 * significa estar no escopo desta contagem" que o resto do arquivo já usa.
 */
export async function progressoPorArea(contagemId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ar.id AS area_id, ar.codigo, ar.nome, ar.ordem, ar.status,
            ar.concluida_em, ar.concluida_por,
            count(ci.id) FILTER (WHERE ci.id IS NOT NULL)::int AS total_previsto,
            count(ci.id) FILTER (WHERE ci.quantidade > 0)::int  AS total_contado,
            COALESCE(sum(ci.quantidade) FILTER (WHERE ci.quantidade > 0), 0) AS unidades_contadas
       FROM auditoria_areas ar
       LEFT JOIN auditoria_contagem_itens ci
              ON ci.area_id = ar.id AND ci.contagem_id = $1
      WHERE ar.auditoria_id = (SELECT auditoria_id FROM auditoria_contagens WHERE id = $1)
      GROUP BY ar.id
      ORDER BY ar.ordem, ar.id`,
    [contagemId],
  );
  return rows;
}

export async function contarPendencias(contagemId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT count(*)::int AS total FROM auditoria_scans
      WHERE contagem_id = $1 AND status = 'PRODUTO_NAO_ENCONTRADO'`,
    [contagemId],
  );
  return rows[0].total;
}

export async function contagensAbertas(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT count(*)::int AS total FROM auditoria_contagens
      WHERE auditoria_id = $1 AND status IN ('ABERTA','PAUSADA')`,
    [auditoriaId],
  );
  return rows[0].total;
}

/**
 * Itens contados — a lista que o auditor vê do próprio trabalho.
 *
 * `usuarioId` restringe ao que aquele auditor bipou. Sem ele, a lista é a da
 * contagem inteira e só o gestor a alcança (a rota decide qual usar).
 */
export async function listarItens(contagemId, { cursor, limite = 50, q, usuarioId, areaId } = {}) {
  const f = new Filtros();
  f.sempre('ci.contagem_id = ?', contagemId);
  f.seDefinido(areaId, 'ci.area_id = ?');

  if (q) {
    const termo = `%${q}%`;
    f.sempre('(p.codigo_produto ILIKE ? OR p.descricao ILIKE ?)', termo, termo);
  }

  if (usuarioId) {
    f.sempre(
      `EXISTS (SELECT 1 FROM auditoria_scans s
                WHERE s.contagem_id = ci.contagem_id AND s.produto_id = ci.produto_id
                  AND s.area_id = ci.area_id AND s.usuario_id = ?)`,
      usuarioId,
    );
  }

  const cursorDecodificado = decodificarCursor(cursor);
  if (cursorDecodificado) f.sempre('ci.id < ?', cursorDecodificado);

  const indiceLimite = f.adicionarParametro(limite + 1);

  const { rows } = await query(
    `SELECT ci.id, ci.produto_id, ci.area_id, ci.quantidade, ci.total_scans,
            ci.esperado_nesta_contagem, ci.primeira_leitura_em, ci.ultima_leitura_em,
            p.codigo_produto, p.descricao, p.unidade_medida,
            ar.codigo AS area_codigo, ar.nome AS area_nome
       FROM auditoria_contagem_itens ci
       JOIN produtos p ON p.id = ci.produto_id
       JOIN auditoria_areas ar ON ar.id = ci.area_id
       ${f.where}
      ORDER BY ci.id DESC
      LIMIT $${indiceLimite}`,
    f.parametros,
  );

  return montarPagina(rows, limite);
}

/** Quanto cada auditor contou — usado no painel do gestor durante a contagem. */
/**
 * Resumo da fase de contagem para os indicadores materializados (RN-31).
 *
 * `duracao_contagem_minutos` vai da abertura da 1ª contagem ao fechamento da
 * última — cobre eventuais recontagens, porque "quanto tempo levou a
 * contagem desta auditoria" inclui o tempo gasto reconferindo divergência.
 */
export async function resumoParaIndicadores(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT
       (SELECT count(*)::int FROM auditoria_scans
         WHERE auditoria_id = $1 AND status IN ('APLICADO','ESTORNADO'))     AS total_scans,
       (SELECT count(DISTINCT usuario_id)::int FROM auditoria_scans
         WHERE auditoria_id = $1)                                          AS total_auditores,
       (SELECT CASE WHEN MIN(iniciada_em) IS NULL THEN NULL
               ELSE ROUND(EXTRACT(EPOCH FROM (MAX(finalizada_em) - MIN(iniciada_em))) / 60)::int
               END
          FROM auditoria_contagens
         WHERE auditoria_id = $1 AND status = 'FINALIZADA')                AS duracao_contagem_minutos`,
    [auditoriaId],
  );
  return rows[0];
}

export async function resumoPorAuditor(contagemId) {
  const { rows } = await query(
    `SELECT s.usuario_id, u.nome AS usuario_nome,
            count(*)::int AS total_scans,
            count(DISTINCT s.produto_id)::int AS skus,
            max(s.registrado_em) AS ultima_leitura_em
       FROM auditoria_scans s
       JOIN usuarios u ON u.id = s.usuario_id
      WHERE s.contagem_id = $1 AND s.status IN ('APLICADO','ESTORNADO')
      GROUP BY s.usuario_id, u.nome
      ORDER BY total_scans DESC`,
    [contagemId],
  );
  return rows;
}

export default {
  abrir,
  preSemearDoSnapshot,
  conciliarComSaldo,
  preSemearItens,
  preSemearPares,
  descreverProdutos,
  listarARecontar,
  buscarPorId,
  ativaDaAuditoria,
  listarDaAuditoria,
  travarParaLeitura,
  travarAtiva,
  definirStatus,
  finalizar,
  progresso,
  progressoPorArea,
  contarPendencias,
  contagensAbertas,
  listarItens,
  resumoParaIndicadores,
  resumoPorAuditor,
};
