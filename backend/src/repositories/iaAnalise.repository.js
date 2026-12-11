import { query } from '../config/database.js';

/**
 * Análises de contagem visual por IA (docs/10-contagem-visual-ia.md).
 *
 * `auditoria_contagem_ia_analises` é imutável após gravada (trigger
 * `ia_analises_imutaveis`) — `confirmar` é a ÚNICA operação de escrita
 * permitida depois do `criar`, e só altera `status`, `confirmed_quantity`,
 * `confirmada_em` e (quando a SKU é finalizada) `scan_id`/`evidencia_id`.
 */

const COLUNAS = `
  a.id, a.auditoria_id, a.contagem_id, a.area_id, a.produto_id, a.scan_id,
  a.evidencia_id, a.arquivo_nome, a.mime_type, a.tamanho_bytes, a.hash_sha256,
  a.capture_uuid, a.usuario_id, a.tentativa,
  a.ai_detected_quantity, a.confirmed_quantity, a.ai_quality, a.ai_confidence,
  a.ai_estimated, a.retry_recommended, a.retry_reason, a.status, a.modelo,
  a.analisada_em, a.confirmada_em`;

/** Como COLUNAS, mas inclui arquivo_path — só para quem vai gravar a evidência formal. */
const COLUNAS_COM_CAMINHO = `${COLUNAS}, a.arquivo_path`;

export async function criar(dados, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `INSERT INTO auditoria_contagem_ia_analises
       (auditoria_id, contagem_id, area_id, produto_id, capture_uuid, usuario_id,
        tentativa, ai_detected_quantity, ai_quality, ai_confidence, ai_estimated,
        retry_recommended, retry_reason, status, modelo, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     ON CONFLICT (capture_uuid) DO NOTHING
     RETURNING ${COLUNAS.replaceAll('a.', '')}`,
    [
      dados.auditoriaId, dados.contagemId, dados.areaId, dados.produtoId,
      dados.captureUuid, dados.usuarioId, dados.tentativa,
      dados.aiDetectedQuantity, dados.aiQuality, dados.aiConfidence,
      dados.aiEstimated, dados.retryRecommended, dados.retryReason ?? null,
      dados.status, dados.modelo ?? null, dados.ip ?? null,
    ],
  );
  return rows[0] ?? null;
}

/** Idempotência de captura (regra 59): a mesma foto nunca gera duas análises. */
export async function buscarPorCaptureUuid(captureUuid, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS} FROM auditoria_contagem_ia_analises a WHERE a.capture_uuid = $1`,
    [captureUuid],
  );
  return rows[0] ?? null;
}

/**
 * Quantas tentativas já ocorreram na rodada ATUAL de captura desta SKU —
 * conta desde a última foto CONFIRMADA (exclusive) até agora, ou desde o
 * início se nenhuma foto foi confirmada ainda. Uma foto confirmada fecha a
 * rodada; a próxima tentativa começa a contagem de novo a partir de 1.
 *
 * Calculado no servidor, nunca confiando no valor que o cliente manda: um F5
 * no meio do fluxo perde o estado local (fotoSessao), mas não deve resetar
 * quantas tentativas essa SKU já teve de verdade (regra do limite de 3).
 */
export async function tentativasNaRodadaAtual(
  { contagemId, areaId, produtoId },
  { client } = {},
) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT count(*)::int AS total FROM auditoria_contagem_ia_analises a
      WHERE a.contagem_id = $1 AND a.area_id = $2 AND a.produto_id = $3
        AND a.analisada_em > COALESCE(
          (SELECT max(a2.confirmada_em) FROM auditoria_contagem_ia_analises a2
            WHERE a2.contagem_id = $1 AND a2.area_id = $2 AND a2.produto_id = $3
              AND a2.status = 'CONFIRMADA'),
          '-infinity'::timestamptz
        )`,
    [contagemId, areaId, produtoId],
  );
  return rows[0]?.total ?? 0;
}

export async function buscarPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS} FROM auditoria_contagem_ia_analises a WHERE a.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

/**
 * Fotos já confirmadas desta SKU nesta contagem/área (VC05, acumulado).
 * `confirmed_quantity`, nunca `ai_detected_quantity` (regra 49).
 */
export async function confirmadasDaSku(
  { contagemId, areaId, produtoId },
  { client } = {},
) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS} FROM auditoria_contagem_ia_analises a
      WHERE a.contagem_id = $1 AND a.area_id = $2 AND a.produto_id = $3
        AND a.status = 'CONFIRMADA' AND a.scan_id IS NULL
      ORDER BY a.confirmada_em`,
    [contagemId, areaId, produtoId],
  );
  return rows;
}

/**
 * Confirma a quantidade (VC04) e grava o arquivo da fotografia usada — as
 * duas coisas juntas, porque a foto só vira algo permanente quando o Auditor
 * confirma (regra 78). `confirmed_quantity` fica ao lado do
 * `ai_detected_quantity` já existente — nunca sobrescreve o valor da IA
 * (regras 42-43).
 */
export async function confirmar(id, { confirmedQuantity, arquivo }, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `UPDATE auditoria_contagem_ia_analises
        SET status = 'CONFIRMADA', confirmed_quantity = $2, confirmada_em = now(),
            arquivo_nome = $3, arquivo_path = $4, mime_type = $5,
            tamanho_bytes = $6, hash_sha256 = $7
      WHERE id = $1 AND status IN ('ANALISADA', 'REJEITADA_QUALIDADE')
      RETURNING ${COLUNAS.replaceAll('a.', '')}`,
    [
      id, confirmedQuantity, arquivo.nome, arquivo.caminho,
      arquivo.mimeType, arquivo.bytes, arquivo.hash,
    ],
  );
  return rows[0] ?? null;
}

/** Como `confirmadasDaSku`, mas inclui `arquivo_path` — só para gravar a evidência formal no fechamento. */
export async function confirmadasDaSkuComCaminho(
  { contagemId, areaId, produtoId },
  { client } = {},
) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS_COM_CAMINHO} FROM auditoria_contagem_ia_analises a
      WHERE a.contagem_id = $1 AND a.area_id = $2 AND a.produto_id = $3
        AND a.status = 'CONFIRMADA' AND a.scan_id IS NULL
      ORDER BY a.confirmada_em`,
    [contagemId, areaId, produtoId],
  );
  return rows;
}

/**
 * Como `confirmadasDaSkuComCaminho`, mas com `FOR UPDATE`: usada só dentro do
 * lock de "Finalizar SKU" (`withAdvisoryLock`), para que duas chamadas
 * concorrentes nunca leiam o mesmo conjunto de fotos ainda não vinculadas —
 * a segunda espera a primeira commitar e então vê 0 fotos elegíveis.
 */
export async function confirmadasDaSkuComCaminhoTravadas(
  { contagemId, areaId, produtoId },
  { client },
) {
  const { rows } = await client.query(
    `SELECT ${COLUNAS_COM_CAMINHO} FROM auditoria_contagem_ia_analises a
      WHERE a.contagem_id = $1 AND a.area_id = $2 AND a.produto_id = $3
        AND a.status = 'CONFIRMADA' AND a.scan_id IS NULL
      ORDER BY a.confirmada_em
      FOR UPDATE`,
    [contagemId, areaId, produtoId],
  );
  return rows;
}

/** Vincula ao scan/evidência definitivos quando a SKU é finalizada (VC05→VC06). */
export async function vincularAoFechamento(id, { scanId, evidenciaId }, { client }) {
  const { rows } = await client.query(
    `UPDATE auditoria_contagem_ia_analises
        SET scan_id = $2, evidencia_id = $3
      WHERE id = $1 AND status = 'CONFIRMADA' AND scan_id IS NULL
      RETURNING id`,
    [id, scanId, evidenciaId],
  );
  return rows[0] ?? null;
}

export default {
  criar,
  buscarPorCaptureUuid,
  tentativasNaRodadaAtual,
  buscarPorId,
  confirmadasDaSku,
  confirmadasDaSkuComCaminho,
  confirmadasDaSkuComCaminhoTravadas,
  confirmar,
  vincularAoFechamento,
};
