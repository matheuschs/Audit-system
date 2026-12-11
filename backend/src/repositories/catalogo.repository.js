import { createHash } from 'node:crypto';
import { query } from '../config/database.js';
import { decodificarCursor, montarPagina } from './base/paginacao.js';

/**
 * Catálogo de resolução de código — o que o dispositivo baixa para contar
 * offline, e o que o servidor consulta para resolver um bip.
 *
 * Com saldo congelado desde o início (auditoria antiga), o aparelho baixa SÓ as
 * SKUs do saldo (snapshot): o catálogo da rede é único e grande, e o que a loja
 * tem em estoque é o recorte que importa em campo. Uma SKU que não está no saldo
 * continua sendo resolvida pelo servidor, quando há internet.
 *
 * Sem saldo (a contagem começa às cegas e o saldo entra no fim), não há recorte:
 * `snapshotId` nulo devolve o catálogo inteiro.
 *
 * O catálogo NÃO contém custo, preço nem quantidade esperada. Não é
 * esquecimento: é a RN-07. Um arquivo baixado no aparelho do auditor é a
 * forma mais fácil de vazar o gabarito da contagem cega, então o gabarito
 * simplesmente não existe deste lado.
 *
 * Inclui produto INATIVO (o provisório que a importação de saldo cria, por
 * exemplo): o servidor resolve o bip desses produtos normalmente
 * (`produtoRepo.resolverCodigosEmLote` não filtra `ativo`), e o aparelho
 * precisa concordar — senão a tela dizia "não identificado" e pedia foto de
 * um produto que o servidor reconhece.
 */

const SELECAO_PRODUTO = `
  p.id, p.codigo_produto, p.descricao, p.descricao_reduzida,
  p.unidade_medida, p.foto_url`;

// A resolução de código bipado (RN-10) vive em `produto.repository.js`
// (`resolverCodigosEmLote`), desde a Fase 2. Duplicá-la aqui criaria duas
// definições de "qual produto é este código" — e um dia elas divergiriam.

/** Quais destes produtos existem no snapshot congelado (RN-11). */
export async function esperadosNoSnapshot(snapshotId, produtoIds, { client } = {}) {
  const executor = client ?? { query };
  if (!snapshotId || !produtoIds.length) return new Set();

  const { rows } = await executor.query(
    `SELECT produto_id FROM auditoria_snapshot_itens
      WHERE snapshot_id = $1 AND produto_id = ANY($2::bigint[])`,
    [snapshotId, produtoIds],
  );
  return new Set(rows.map((r) => String(r.produto_id)));
}

/**
 * Versão do catálogo, para ETag.
 *
 * Contagem + data de alteração de produtos e códigos de barras. As contagens
 * entram porque exclusão e desativação não movem `updated_at` de ninguém que
 * ainda esteja na consulta — sem elas, remover um código de barras passaria
 * despercebido pelo cache do dispositivo.
 */
export async function versao(snapshotId, lojaId, { client } = {}) {
  const executor = client ?? { query };
  const todo = snapshotId == null;
  const { rows } = await executor.query(
    todo
      ? `SELECT
       (SELECT count(*)::int FROM produtos p WHERE p.deleted_at IS NULL) AS produtos,
       (SELECT max(p.updated_at) FROM produtos p WHERE p.deleted_at IS NULL) AS produtos_em,
       (SELECT count(*)::int FROM produtos_codigos_barras b
          JOIN produtos p ON p.id = b.produto_id AND p.deleted_at IS NULL
         WHERE b.ativo) AS codigos,
       (SELECT max(b.updated_at) FROM produtos_codigos_barras b
          JOIN produtos p ON p.id = b.produto_id AND p.deleted_at IS NULL
         WHERE b.ativo) AS codigos_em,
       (SELECT array_to_string(prefixos_ean, ',') FROM lojas WHERE id = $1) AS prefixos`
      : `SELECT
       (SELECT count(*)::int FROM auditoria_snapshot_itens s
          JOIN produtos p ON p.id = s.produto_id AND p.deleted_at IS NULL
         WHERE s.snapshot_id = $1) AS produtos,
       (SELECT max(p.updated_at) FROM auditoria_snapshot_itens s
          JOIN produtos p ON p.id = s.produto_id AND p.deleted_at IS NULL
         WHERE s.snapshot_id = $1) AS produtos_em,
       (SELECT count(*)::int FROM auditoria_snapshot_itens s
          JOIN produtos_codigos_barras b ON b.produto_id = s.produto_id AND b.ativo
         WHERE s.snapshot_id = $1) AS codigos,
       (SELECT max(b.updated_at) FROM auditoria_snapshot_itens s
          JOIN produtos_codigos_barras b ON b.produto_id = s.produto_id AND b.ativo
         WHERE s.snapshot_id = $1) AS codigos_em,
       (SELECT array_to_string(prefixos_ean, ',') FROM lojas WHERE id = $2) AS prefixos`,
    todo ? [lojaId] : [snapshotId, lojaId],
  );

  const r = rows[0];
  // Os prefixos entram na assinatura: mudar um prefixo muda como o aparelho resolve o bip,
  // então o catálogo guardado deixa de valer.
  const assinatura = [snapshotId ?? 'todo', lojaId, r.produtos, r.produtos_em, r.codigos, r.codigos_em, r.prefixos ?? ''].join('|');
  return {
    etag: `W/"cat-${createHash('sha1').update(assinatura).digest('hex').slice(0, 16)}"`,
    total_produtos: r.produtos,
    atualizado_em: r.produtos_em,
    prefixos_ean: r.prefixos ? r.prefixos.split(',') : [],
  };
}

/**
 * Página do catálogo, em ordem crescente de id.
 *
 * Crescente, e não decrescente como nas listagens de tela: o dispositivo
 * baixa o catálogo inteiro em sequência e retoma de onde parou se a rede
 * cair no meio. Com ordem decrescente, um produto novo cadastrado durante o
 * download deslocaria a paginação.
 */
export async function listarPagina(snapshotId, { cursor, limite = 500 } = {}) {
  const chave = decodificarCursor(cursor);
  const todo = snapshotId == null;
  const parametros = todo ? [limite + 1] : [limite + 1, snapshotId];
  const filtroCursor = chave ? `AND p.id > $${parametros.push(chave)}` : '';

  const { rows } = await query(
    `SELECT ${SELECAO_PRODUTO},
            COALESCE(
              json_agg(
                json_build_object('codigo', cb.codigo_barras, 'fator', cb.fator_conversao)
                ORDER BY cb.principal DESC, cb.id
              ) FILTER (WHERE cb.id IS NOT NULL),
              '[]'::json
            ) AS codigos_barras
       FROM ${todo ? 'produtos p' : 'auditoria_snapshot_itens s JOIN produtos p ON p.id = s.produto_id'}
       LEFT JOIN produtos_codigos_barras cb ON cb.produto_id = p.id AND cb.ativo
      WHERE ${todo ? '' : 's.snapshot_id = $2 AND '}p.deleted_at IS NULL ${filtroCursor}
      GROUP BY p.id
      ORDER BY p.id
      LIMIT $1`,
    parametros,
  );

  return montarPagina(rows, limite);
}

/** Busca pontual — quando o auditor digita e o catálogo local não tem o item. */
export async function buscar(termo, { limite = 20 } = {}) {
  const like = `%${termo}%`;
  const { rows } = await query(
    `SELECT ${SELECAO_PRODUTO}
       FROM produtos p
      WHERE p.ativo AND p.deleted_at IS NULL
        AND (p.codigo_produto ILIKE $1 OR p.descricao ILIKE $1
             OR EXISTS (SELECT 1 FROM produtos_codigos_barras cb
                         WHERE cb.produto_id = p.id AND cb.ativo AND cb.codigo_barras ILIKE $1))
      ORDER BY p.descricao
      LIMIT $2`,
    [like, limite],
  );
  return rows;
}

export default {
  esperadosNoSnapshot,
  versao,
  listarPagina,
  buscar,
};
