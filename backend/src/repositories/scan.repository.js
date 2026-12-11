import { query } from '../config/database.js';
import { decodificarCursor, montarPagina } from './base/paginacao.js';

/**
 * Leituras (scans) — o fato bruto da contagem.
 *
 * O banco recusa DELETE e recusa alteração das colunas factuais. Este
 * repositório escreve de três formas, e só três:
 *
 *   1. grava um lote de leituras novas;
 *   2. resolve o desfecho de uma pendência (vincula ou descarta);
 *   3. registra um estorno — que é uma leitura nova, negativa, apontando
 *      para a original (RN-13).
 *
 * Não existe caminho para apagar uma bipagem errada. É de propósito.
 */

const COLUNAS = `
  s.id, s.client_uuid, s.auditoria_id, s.contagem_id, s.area_id, s.produto_id,
  s.codigo_lido, s.tipo_entrada, s.quantidade, s.fator_conversao,
  s.quantidade_aplicada, s.usuario_id, s.dispositivo_id, s.lido_em,
  s.registrado_em, s.status, s.estorna_scan_id, s.resolvido_em, s.resolucao_motivo`;

/**
 * Grava o lote e atualiza o agregado na MESMA instrução.
 *
 * Um único comando SQL, três razões:
 *
 * · `ON CONFLICT (contagem_id, client_uuid) DO NOTHING` devolve apenas o que
 *   foi realmente inserido. O agregado é somado a partir desse retorno, não
 *   do que o cliente enviou — é isso que faz o reenvio do mesmo lote ser
 *   inofensivo, e não apenas "quase inofensivo" (RN-09).
 *
 * · O GROUP BY acontece antes do upsert: 40 bipagens do mesmo produto viram
 *   um UPDATE, não 40 — e a linha do agregado é travada uma vez só.
 *
 * · Sem ida e volta ao Node entre gravar o scan e somar o agregado, não
 *   existe janela em que o fato esteja gravado e a soma não.
 */
export async function registrarLote(
  { auditoriaId, contagemId, areaId, usuarioId, dispositivoId, dispositivoInfo, ip },
  leituras,
  { client },
) {
  if (!leituras.length) return [];

  const { rows } = await client.query(
    `WITH entrada AS (
       SELECT * FROM UNNEST(
         $8::uuid[], $9::text[], $10::bigint[], $11::numeric[], $12::numeric[],
         $13::text[], $14::timestamptz[], $15::text[], $16::boolean[]
       ) AS t(client_uuid, codigo_lido, produto_id, quantidade, fator,
              tipo_entrada, lido_em, situacao, esperado)
     ),
     inseridos AS (
       INSERT INTO auditoria_scans
         (client_uuid, auditoria_id, contagem_id, area_id, produto_id, codigo_lido,
          tipo_entrada, quantidade, fator_conversao, usuario_id, dispositivo_id,
          dispositivo_info, lido_em, status, ip)
       SELECT t.client_uuid, $1, $2, $3, t.produto_id, t.codigo_lido,
              t.tipo_entrada, t.quantidade, t.fator, $4, $5, $6::jsonb,
              t.lido_em, t.situacao, $7::inet
         FROM entrada t
       ON CONFLICT (contagem_id, client_uuid) DO NOTHING
       RETURNING id, client_uuid, produto_id, quantidade_aplicada, lido_em, status
     ),
     agregado AS (
       SELECT i.produto_id,
              SUM(i.quantidade_aplicada) AS quantidade,
              count(*)::int              AS scans,
              MIN(i.lido_em)             AS primeira,
              MAX(i.lido_em)             AS ultima,
              bool_and(e.esperado)       AS esperado
         FROM inseridos i
         JOIN entrada e ON e.client_uuid = i.client_uuid
        WHERE i.produto_id IS NOT NULL AND i.status = 'APLICADO'
        GROUP BY i.produto_id
     ),
     upsert AS (
       INSERT INTO auditoria_contagem_itens
         (contagem_id, produto_id, area_id, quantidade, total_scans,
          esperado_nesta_contagem, primeira_leitura_em, ultima_leitura_em, ultimo_usuario_id)
       SELECT $2, a.produto_id, $3, a.quantidade, a.scans,
              a.esperado, a.primeira, a.ultima, $4
         FROM agregado a
        ORDER BY a.produto_id
       ON CONFLICT (contagem_id, produto_id, area_id) DO UPDATE
          SET quantidade  = auditoria_contagem_itens.quantidade + EXCLUDED.quantidade,
              total_scans = auditoria_contagem_itens.total_scans + EXCLUDED.total_scans,
              primeira_leitura_em = LEAST(
                auditoria_contagem_itens.primeira_leitura_em, EXCLUDED.primeira_leitura_em),
              ultima_leitura_em = GREATEST(
                auditoria_contagem_itens.ultima_leitura_em, EXCLUDED.ultima_leitura_em),
              ultimo_usuario_id = EXCLUDED.ultimo_usuario_id
       RETURNING produto_id
     )
     SELECT id, client_uuid, produto_id, status, quantidade_aplicada FROM inseridos`,
    [
      auditoriaId,
      contagemId,
      areaId,
      usuarioId,
      dispositivoId ?? null,
      dispositivoInfo ? JSON.stringify(dispositivoInfo) : null,
      ip ?? null,
      leituras.map((l) => l.client_uuid),
      leituras.map((l) => l.codigo_lido),
      leituras.map((l) => l.produto_id ?? null),
      leituras.map((l) => l.quantidade),
      leituras.map((l) => l.fator_conversao ?? 1),
      leituras.map((l) => l.tipo_entrada ?? 'SCANNER'),
      leituras.map((l) => l.lido_em),
      leituras.map((l) => l.status),
      leituras.map((l) => l.esperado ?? true),
    ],
  );

  return rows;
}

/**
 * UUIDs do lote que já estavam gravados.
 *
 * Serve para responder `duplicados` ao cliente: sem essa lista, um reenvio
 * inteiro voltaria como "rejeitado" e o dispositivo tentaria para sempre.
 */
export async function existentesNoLote(contagemId, uuids, { client } = {}) {
  if (!uuids.length) return [];
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT client_uuid, status, produto_id FROM auditoria_scans
      WHERE contagem_id = $1 AND client_uuid = ANY($2::uuid[])`,
    [contagemId, uuids],
  );
  return rows;
}

// --- pendências (RN-10) ----------------------------------------------------
//
// Escopo por AUDITORIA, não por contagem — de propósito. RN-30 exige "nenhuma
// leitura PRODUTO_NAO_ENCONTRADO sem tratativa" como condição para a
// auditoria inteira fechar, e essa limpeza costuma acontecer depois que a
// contagem que gerou a pendência já foi encerrada. Escopar por contagem_id
// travaria a resolução exatamente no momento em que ela mais precisa
// acontecer: a mesma leitura pendente ficaria presa numa contagem fechada,
// sem caminho de volta até o fim dos tempos.

/**
 * Códigos lidos que não foram reconhecidos, agrupados.
 *
 * Agrupado por código de propósito: o gestor resolve "este código é o produto
 * X" uma vez, não trinta vezes seguidas. As leituras individuais continuam
 * gravadas e rastreáveis; o agrupamento é só a forma de trabalhar.
 */
export async function pendenciasAgrupadas(auditoriaId, { limite = 100 } = {}) {
  // `fotos`: as fotos que o auditor tirou do produto ao bipar o código
  // desconhecido (escopo SCAN em `auditoria_evidencias`) — é o que o gestor
  // olha para decidir entre vincular, cadastrar ou descartar.
  const { rows } = await query(
    `SELECT s.codigo_lido,
            count(*)::int              AS total_leituras,
            SUM(s.quantidade_aplicada) AS quantidade,
            MIN(s.id)                  AS primeiro_scan_id,
            MIN(s.lido_em)             AS primeira_leitura_em,
            MAX(s.lido_em)             AS ultima_leitura_em,
            array_agg(DISTINCT u.nome) AS auditores,
            (SELECT COALESCE(json_agg(json_build_object(
                      'id', e.id::text, 'descricao', e.descricao,
                      'arquivo_nome', e.arquivo_nome, 'mime_type', e.mime_type,
                      'tamanho_bytes', e.tamanho_bytes,
                      'enviado_por', ue.nome, 'enviado_em', e.created_at
                    ) ORDER BY e.created_at), '[]'::json)
               FROM auditoria_evidencias e
               JOIN auditoria_scans s2 ON s2.id = e.scan_id
               LEFT JOIN usuarios ue ON ue.id = e.enviado_por
              WHERE s2.auditoria_id = $1 AND s2.codigo_lido = s.codigo_lido
                AND s2.status = 'PRODUTO_NAO_ENCONTRADO'
                AND e.escopo = 'SCAN' AND e.deleted_at IS NULL) AS fotos,
            (SELECT COALESCE(json_agg(json_build_object(
                      'observacao', n.observacao,
                      'autor', un.nome,
                      'criado_em', n.created_at,
                      'produto_sugerido', CASE WHEN ps.id IS NULL THEN NULL ELSE json_build_object(
                        'id', ps.id::text, 'codigo_produto', ps.codigo_produto, 'descricao', ps.descricao
                      ) END
                    ) ORDER BY n.created_at), '[]'::json)
               FROM auditoria_leitura_notas n
               JOIN auditoria_scans s3 ON s3.id = n.scan_id
               LEFT JOIN usuarios un ON un.id = n.usuario_id
               LEFT JOIN produtos ps ON ps.id = n.produto_sugerido_id
              WHERE s3.auditoria_id = $1 AND s3.codigo_lido = s.codigo_lido
                AND s3.status = 'PRODUTO_NAO_ENCONTRADO') AS notas
       FROM auditoria_scans s
       JOIN usuarios u ON u.id = s.usuario_id
      WHERE s.auditoria_id = $1 AND s.status = 'PRODUTO_NAO_ENCONTRADO'
      GROUP BY s.codigo_lido
      ORDER BY count(*) DESC, s.codigo_lido
      LIMIT $2`,
    [auditoriaId, limite],
  );
  return rows;
}

/** Observação e sugestão do auditor sobre uma leitura sem cadastro; reenviar atualiza. */
export async function gravarNotaLeitura(
  { auditoriaId, scanId, observacao, produtoSugeridoId, usuarioId }, { client },
) {
  const { rows } = await client.query(
    `INSERT INTO auditoria_leitura_notas (auditoria_id, scan_id, observacao, produto_sugerido_id, usuario_id)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (scan_id) DO UPDATE SET
       observacao = COALESCE(EXCLUDED.observacao, auditoria_leitura_notas.observacao),
       produto_sugerido_id = COALESCE(EXCLUDED.produto_sugerido_id, auditoria_leitura_notas.produto_sugerido_id)
     RETURNING id`,
    [auditoriaId, scanId, observacao ?? null, produtoSugeridoId ?? null, usuarioId],
  );
  return rows[0];
}

export async function contarPendenciasAuditoria(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT count(*)::int AS total FROM auditoria_scans
      WHERE auditoria_id = $1 AND status = 'PRODUTO_NAO_ENCONTRADO'`,
    [auditoriaId],
  );
  return rows[0].total;
}

export async function buscarPendencia(scanId, auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS} FROM auditoria_scans s
      WHERE s.id = $1 AND s.auditoria_id = $2 AND s.status = 'PRODUTO_NAO_ENCONTRADO'
      FOR UPDATE`,
    [scanId, auditoriaId],
  );
  return rows[0] ?? null;
}

/**
 * Vincula pendências a um produto e soma ao agregado na mesma instrução.
 *
 * `codigo` resolve todas as leituras daquele código na auditoria inteira —
 * podem estar espalhadas por mais de uma contagem — e `scanId` resolve
 * apenas aquela. O gestor que reconhece "este código é o produto X" não
 * deveria repetir a decisão trinta vezes.
 *
 * O agregado é somado por `(contagem_id, produto_id, area_id)`: cada leitura
 * volta para o agregado da contagem em que foi originalmente registrada, e
 * não para a contagem ativa no momento da resolução — que pode nem existir.
 *
 * A soma acontece no SQL pelo mesmo motivo do lote: `quantidade_aplicada`
 * chega ao Node como string NUMERIC, e somar em JavaScript reintroduziria o
 * erro de ponto flutuante que o projeto inteiro evita (risco R-04).
 */
export async function vincularPendencias(
  auditoriaId, { scanId, codigo }, { produtoId, autorId, esperado }, { client },
) {
  const { rows } = await client.query(
    `WITH alvo AS (
       UPDATE auditoria_scans SET
           produto_id    = $3,
           status        = 'APLICADO',
           resolvido_em  = now(),
           resolvido_por = $4
         WHERE auditoria_id = $1
           AND status = 'PRODUTO_NAO_ENCONTRADO'
           AND ($2::bigint IS NULL OR id = $2)
           AND ($5::text   IS NULL OR codigo_lido = $5)
       RETURNING id, client_uuid, produto_id, area_id, contagem_id, quantidade_aplicada,
                 lido_em, usuario_id, codigo_lido
     ),
     agregado AS (
       SELECT contagem_id, produto_id, area_id,
              SUM(quantidade_aplicada) AS quantidade,
              count(*)::int            AS scans,
              MIN(lido_em)             AS primeira,
              MAX(lido_em)             AS ultima,
              (array_agg(usuario_id ORDER BY lido_em DESC))[1] AS usuario_id
         FROM alvo
        GROUP BY contagem_id, produto_id, area_id
     ),
     upsert AS (
       INSERT INTO auditoria_contagem_itens
         (contagem_id, produto_id, area_id, quantidade, total_scans,
          esperado_nesta_contagem, primeira_leitura_em, ultima_leitura_em, ultimo_usuario_id)
       SELECT a.contagem_id, a.produto_id, a.area_id, a.quantidade, a.scans,
              $6, a.primeira, a.ultima, a.usuario_id
         FROM agregado a
        ORDER BY a.contagem_id, a.produto_id, a.area_id
       ON CONFLICT (contagem_id, produto_id, area_id) DO UPDATE
          SET quantidade  = auditoria_contagem_itens.quantidade + EXCLUDED.quantidade,
              total_scans = auditoria_contagem_itens.total_scans + EXCLUDED.total_scans,
              primeira_leitura_em = LEAST(
                auditoria_contagem_itens.primeira_leitura_em, EXCLUDED.primeira_leitura_em),
              ultima_leitura_em = GREATEST(
                auditoria_contagem_itens.ultima_leitura_em, EXCLUDED.ultima_leitura_em),
              ultimo_usuario_id = EXCLUDED.ultimo_usuario_id
       RETURNING produto_id
     )
     SELECT id, client_uuid, codigo_lido, quantidade_aplicada FROM alvo`,
    [auditoriaId, scanId ?? null, produtoId, autorId ?? null, codigo ?? null, esperado ?? true],
  );
  return rows;
}

/**
 * Leituras pendentes ("código não reconhecido") cujo código hoje pertence a um produto:
 * o saldo importado depois da contagem cria o produto e cadastra o código de barras,
 * e a leitura feita antes disso precisa voltar para ele. Casa pelo código de barras
 * ativo e, na falta, pelo código do produto. Uma linha por código lido.
 */
export async function pendenciasComProdutoCadastrado(auditoriaId, { client }) {
  const { rows } = await client.query(
    `SELECT DISTINCT ON (s.codigo_lido) s.codigo_lido,
            COALESCE(b.produto_id, p.id)::text AS produto_id
       FROM auditoria_scans s
       LEFT JOIN produtos_codigos_barras b ON b.codigo_barras = s.codigo_lido AND b.ativo
       LEFT JOIN produtos p ON p.codigo_produto = s.codigo_lido AND p.deleted_at IS NULL
      WHERE s.auditoria_id = $1 AND s.status = 'PRODUTO_NAO_ENCONTRADO'
        AND COALESCE(b.produto_id, p.id) IS NOT NULL
      ORDER BY s.codigo_lido`,
    [auditoriaId],
  );
  return rows;
}

export async function descartarPendencias(
  auditoriaId, { scanId, codigo }, { motivo, autorId }, { client },
) {
  const { rows } = await client.query(
    `UPDATE auditoria_scans SET
        status           = 'DESCARTADO',
        resolvido_em     = now(),
        resolvido_por    = $4,
        resolucao_motivo = $3
      WHERE auditoria_id = $1
        AND status = 'PRODUTO_NAO_ENCONTRADO'
        AND ($2::bigint IS NULL OR id = $2)
        AND ($5::text   IS NULL OR codigo_lido = $5)
      RETURNING id, client_uuid, codigo_lido`,
    [auditoriaId, scanId ?? null, motivo, autorId ?? null, codigo ?? null],
  );
  return rows;
}

/**
 * Uma leitura pelo `client_uuid` que a gerou.
 *
 * Usado por `VisualCountingService.finalizarSku` para recuperar o `id`
 * numérico do scan logo após `scanService.registrarLote` — o repositório já
 * devolve o `id` na gravação (ver `registrarLote` acima), mas o service de
 * scans mapeia a resposta HTTP só para `client_uuid` (formato usado por
 * todas as outras rotas de contagem). Buscar de novo, em vez de mudar esse
 * contrato compartilhado, evita qualquer efeito colateral nas rotas
 * existentes.
 */
/** A leitura pelo `client_uuid` dentro da AUDITORIA (a foto chega sem saber a contagem). */
export async function buscarPorClientUuidNaAuditoria(auditoriaId, clientUuid, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS} FROM auditoria_scans s
      WHERE s.auditoria_id = $1 AND s.client_uuid = $2`,
    [auditoriaId, clientUuid],
  );
  return rows[0] ?? null;
}

export async function buscarPorClientUuid(contagemId, clientUuid, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS} FROM auditoria_scans s
      WHERE s.contagem_id = $1 AND s.client_uuid = $2`,
    [contagemId, clientUuid],
  );
  return rows[0] ?? null;
}

// --- estorno (RN-13) -------------------------------------------------------

/** A leitura a estornar, travada para não ser estornada duas vezes em paralelo. */
export async function buscarParaEstorno(scanId, contagemId, { client }) {
  const { rows } = await client.query(
    `SELECT ${COLUNAS} FROM auditoria_scans s
      WHERE s.id = $1 AND s.contagem_id = $2
      FOR UPDATE`,
    [scanId, contagemId],
  );
  return rows[0] ?? null;
}

/**
 * "Apagar histórico": as leituras ainda valendo de um setor (de uma pessoa,
 * ou de todos quando `usuarioId` é nulo), travadas. Estorno e pendência ficam
 * de fora — o estorno não se estorna, e a pendência tem foto pendurada e é
 * resolvida pelo gestor.
 */
export async function aplicadasParaEstornoEmLote(contagemId, { areaId, usuarioId = null }, { client }) {
  const { rows } = await client.query(
    `SELECT ${COLUNAS} FROM auditoria_scans s
      WHERE s.contagem_id = $1 AND s.area_id = $2
        AND ($3::bigint IS NULL OR s.usuario_id = $3)
        AND s.status = 'APLICADO' AND s.tipo_entrada <> 'AJUSTE'
      ORDER BY s.id
      FOR UPDATE`,
    [contagemId, areaId, usuarioId],
  );
  return rows;
}

/**
 * Grava o estorno: uma leitura nova, negativa, apontando para a original.
 *
 * A original recebe `status = 'ESTORNADO'` — o único desfecho que ela admite.
 * O que ela registra (código, quantidade, autor, hora) continua intocado.
 *
 * O agregado é ajustado com `UPDATE`, e NÃO com `INSERT ... ON CONFLICT DO
 * UPDATE` como nos outros dois caminhos de escrita. O motivo é uma armadilha
 * do PostgreSQL que custou um teste vermelho para aparecer: o `CHECK` da
 * tabela é avaliado na linha *proposta* pelo INSERT, antes de o `ON CONFLICT`
 * desviar para o UPDATE. Com uma quantidade negativa proposta, o
 * `CHECK (quantidade >= 0)` derrubava o comando mesmo quando o resultado final
 * (19 − 3 = 16) seria perfeitamente válido — ou seja, nenhum estorno passava.
 *
 * Com `UPDATE`, o CHECK avalia o resultado, que é exatamente a regra desejada:
 * estornar é permitido até zerar, e recusado só quando passaria disso (RN-13).
 * A linha do agregado sempre existe aqui — foi a leitura original que a criou.
 */
export async function registrarEstorno(
  { original, clientUuid, usuarioId, dispositivoId, motivo, ip },
  { client },
) {
  const { rows } = await client.query(
    `WITH novo AS (
       INSERT INTO auditoria_scans
         (client_uuid, auditoria_id, contagem_id, area_id, produto_id, codigo_lido,
          tipo_entrada, quantidade, fator_conversao, usuario_id, dispositivo_id,
          lido_em, status, estorna_scan_id, resolucao_motivo, ip)
       VALUES ($1, $2, $3, $4, $5, $6, 'AJUSTE', -($7::numeric), $8, $9, $10, now(),
               'APLICADO', $11, $12, $13::inet)
       RETURNING id, client_uuid, produto_id, area_id, quantidade_aplicada
     ),
     marcada AS (
       UPDATE auditoria_scans
          SET status = 'ESTORNADO', resolvido_em = now(), resolvido_por = $9
        WHERE id = $11
        RETURNING id
     ),
     ajuste AS (
       UPDATE auditoria_contagem_itens ci
          SET quantidade  = ci.quantidade + n.quantidade_aplicada,
              total_scans = ci.total_scans + 1,
              ultima_leitura_em = now(),
              ultimo_usuario_id = $9
         FROM novo n
        WHERE ci.contagem_id = $3
          AND ci.produto_id  = n.produto_id
          AND ci.area_id     = n.area_id
       RETURNING ci.produto_id
     )
     SELECT n.id, n.client_uuid, n.produto_id, n.area_id, n.quantidade_aplicada,
            (SELECT count(*)::int FROM ajuste) AS itens_ajustados
       FROM novo n`,
    [
      clientUuid,
      original.auditoria_id,
      original.contagem_id,
      original.area_id,
      original.produto_id,
      original.codigo_lido,
      // A negação acontece no SQL, com o valor ainda em NUMERIC. Converter
      // para Number aqui reintroduziria erro de ponto flutuante no que é,
      // literalmente, a correção de um erro (risco R-04).
      original.quantidade,
      original.fator_conversao,
      usuarioId,
      dispositivoId ?? null,
      original.id,
      motivo ?? null,
      ip ?? null,
    ],
  );

  return rows[0];
}

// --- consulta --------------------------------------------------------------

/** Últimas leituras do auditor — o "desfazer" da tela de contagem. */
export async function ultimasDoUsuario(contagemId, usuarioId, { limite = 20 } = {}) {
  return ultimasLeituras(contagemId, { usuarioId, limite });
}

/**
 * Últimas leituras da contagem, de um setor (de todo mundo que bipou nele) ou
 * de uma pessoa — com o setor (coluna/linha) e QUEM bipou, e se essa pessoa é
 * o gestor da auditoria (decisão do usuário em 03/11/2026: a tela mostra
 * "em que setor e qual auditor bipou").
 */
export async function ultimasLeituras(contagemId, { usuarioId = null, areaId = null, limite = 20 } = {}) {
  const { rows } = await query(
    `SELECT ${COLUNAS}, p.codigo_produto, p.descricao, p.unidade_medida,
            u.nome AS usuario_nome, ar.nome AS area_nome, ar.linha AS area_linha, ar.rack AS area_rack, ar.tipo AS area_tipo,
            EXISTS (
              SELECT 1 FROM auditoria_participantes ap
               WHERE ap.auditoria_id = s.auditoria_id AND ap.usuario_id = s.usuario_id
                 AND ap.papel = 'GESTOR' AND ap.ativo
            ) AS usuario_gestor
       FROM auditoria_scans s
       LEFT JOIN produtos p ON p.id = s.produto_id
       JOIN usuarios u ON u.id = s.usuario_id
       JOIN auditoria_areas ar ON ar.id = s.area_id
      WHERE s.contagem_id = $1
        AND ($2::bigint IS NULL OR s.usuario_id = $2)
        AND ($3::bigint IS NULL OR s.area_id = $3)
      ORDER BY s.id DESC
      LIMIT $4`,
    [contagemId, usuarioId, areaId, limite],
  );
  return rows;
}

/**
 * Mapeamento da auditoria (03/11/2026): onde cada SKU foi encontrado e por
 * quem — uma linha por SKU × setor × pessoa que o bipou, só onde o saldo
 * líquido das leituras ficou positivo (o que foi todo estornado não estava
 * lá). O estorno desconta de quem bipou a original, como em `totaisDoUsuario`.
 * `unidades` chega do pg como texto (NUMERIC): quem usa converte.
 */
export async function mapeamentoDaAuditoria(auditoriaId) {
  const { rows } = await query(
    `WITH liquido AS (
       SELECT s.produto_id, s.area_id, COALESCE(o.usuario_id, s.usuario_id) AS usuario_id,
              SUM(s.quantidade_aplicada) AS unidades
         FROM auditoria_scans s
         LEFT JOIN auditoria_scans o ON o.id = s.estorna_scan_id
        WHERE s.auditoria_id = $1 AND s.produto_id IS NOT NULL
          AND s.status IN ('APLICADO','ESTORNADO')
        GROUP BY 1, 2, 3
       HAVING SUM(s.quantidade_aplicada) > 0
     )
     SELECT l.produto_id, p.codigo_produto AS sku, l.usuario_id, u.nome AS auditor,
            ar.id AS area_id, ar.tipo, ar.rack, ar.nome AS coluna, ar.linha, l.unidades
       FROM liquido l
       JOIN produtos p ON p.id = l.produto_id
       JOIN usuarios u ON u.id = l.usuario_id
       JOIN auditoria_areas ar ON ar.id = l.area_id
      ORDER BY ar.ordem, ar.id, p.codigo_produto, u.nome`,
    [auditoriaId],
  );
  return rows;
}

/**
 * O que ESTA pessoa já bipou na contagem: unidades líquidas (os estornos
 * descontam) e SKUs distintos com saldo positivo, no total e num setor.
 * Só o próprio trabalho — nunca quantidade esperada (RN-07).
 */
export async function totaisDoUsuario(contagemId, usuarioId, { areaId = null } = {}) {
  const { rows } = await query(
    // O estorno é gravado em nome de quem estornou (o gestor pode estornar a
    // leitura do auditor), mas desconta de quem BIPOU: o autor vem da original.
    `WITH liquido AS (
       SELECT s.produto_id, s.area_id, SUM(s.quantidade_aplicada) AS unidades
         FROM auditoria_scans s
         LEFT JOIN auditoria_scans o ON o.id = s.estorna_scan_id
        WHERE s.contagem_id = $1 AND COALESCE(o.usuario_id, s.usuario_id) = $2
          AND s.produto_id IS NOT NULL
          AND s.status IN ('APLICADO','ESTORNADO')
        GROUP BY s.produto_id, s.area_id
     )
     SELECT COALESCE(SUM(unidades), 0)                                    AS unidades,
            count(DISTINCT produto_id) FILTER (WHERE unidades > 0)::int  AS skus,
            COALESCE(SUM(unidades) FILTER (WHERE area_id = $3), 0)       AS unidades_setor,
            count(DISTINCT produto_id) FILTER (WHERE unidades > 0 AND area_id = $3)::int AS skus_setor
       FROM liquido`,
    [contagemId, usuarioId, areaId],
  );
  return rows[0];
}

export async function listarDaContagem(contagemId, { cursor, limite = 50, produtoId, usuarioId, status } = {}) {
  const parametros = [contagemId];
  const condicoes = ['s.contagem_id = $1'];

  if (produtoId) {
    parametros.push(produtoId);
    condicoes.push(`s.produto_id = $${parametros.length}`);
  }
  if (usuarioId) {
    parametros.push(usuarioId);
    condicoes.push(`s.usuario_id = $${parametros.length}`);
  }
  if (status) {
    parametros.push(status);
    condicoes.push(`s.status = $${parametros.length}`);
  }

  const chave = decodificarCursor(cursor);
  if (chave) {
    parametros.push(chave);
    condicoes.push(`s.id < $${parametros.length}`);
  }

  parametros.push(limite + 1);

  const { rows } = await query(
    `SELECT ${COLUNAS}, p.codigo_produto, p.descricao, u.nome AS usuario_nome,
            ar.nome AS area_nome, ar.linha AS area_linha, ar.rack AS area_rack, ar.tipo AS area_tipo
       FROM auditoria_scans s
       LEFT JOIN produtos p ON p.id = s.produto_id
       JOIN usuarios u ON u.id = s.usuario_id
       LEFT JOIN auditoria_areas ar ON ar.id = s.area_id
      WHERE ${condicoes.join(' AND ')}
      ORDER BY s.id DESC
      LIMIT $${parametros.length}`,
    parametros,
  );

  return montarPagina(rows, limite);
}

export default {
  buscarPorClientUuidNaAuditoria,
  gravarNotaLeitura,
  registrarLote,
  existentesNoLote,
  buscarPorClientUuid,
  pendenciasAgrupadas,
  contarPendenciasAuditoria,
  buscarPendencia,
  vincularPendencias,
  pendenciasComProdutoCadastrado,
  descartarPendencias,
  buscarParaEstorno,
  registrarEstorno,
  ultimasDoUsuario,
  ultimasLeituras,
  totaisDoUsuario,
  mapeamentoDaAuditoria,
  aplicadasParaEstornoEmLote,
  listarDaContagem,
};
