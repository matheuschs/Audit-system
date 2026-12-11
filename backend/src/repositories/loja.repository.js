import { query } from '../config/database.js';
import { CAMPOS_EXTRAS_LOJA } from '../utils/camposExtrasLoja.js';
import { Filtros, decodificarCursor, montarPagina } from './base/paginacao.js';

/**
 * Lojas.
 *
 * `montarFiltroEscopo` é recebido de fora como função: o repositório aplica a
 * restrição de visibilidade sem conhecer perfis nem tokens, e o service não
 * precisa saber como os placeholders são numerados.
 */

const COLUNAS = `
  l.id, l.codigo_loja, l.nome_loja, l.nome_fantasia, l.cnpj,
  l.regional_id, l.marca_id, l.estado, l.cidade, l.endereco, l.cep,
  l.tipo_loja, l.status, l.timezone, l.observacoes, l.prefixos_ean,
  l.created_at, l.updated_at,
  ${CAMPOS_EXTRAS_LOJA.map((c) => `l.${c}`).join(', ')}`;

/**
 * Campos comerciais/PDV presentes em `dados`, como pares [coluna, valor]. A
 * lista de colunas vem de constante do código, nunca do pedido — o nome entra
 * no SQL, o valor vai sempre como parâmetro.
 */
function extrasInformados(dados) {
  return CAMPOS_EXTRAS_LOJA
    .filter((c) => dados[c] !== undefined && dados[c] !== null)
    .map((c) => [c, dados[c]]);
}

const JOINS = `
  LEFT JOIN regionais r ON r.id = l.regional_id
  LEFT JOIN marcas    m ON m.id = l.marca_id`;

const NOMES = `r.nome AS regional_nome, r.codigo AS regional_codigo,
               m.nome AS marca_nome,    m.codigo AS marca_codigo`;

export async function listar(
  { q, regionalId, marcaId, uf, cidade, status, tipoLoja, cursor, limite },
  { montarFiltroEscopo } = {},
) {
  const filtros = new Filtros();
  filtros.sempre('l.deleted_at IS NULL');

  if (q) {
    const termo = `%${q}%`;
    filtros.sempre(
      '(l.nome_loja ILIKE ? OR l.nome_fantasia ILIKE ? OR l.codigo_loja ILIKE ? OR l.cnpj ILIKE ?)',
      termo, termo, termo, termo,
    );
  }
  filtros.seDefinido(regionalId, 'l.regional_id = ?');
  filtros.seDefinido(marcaId, 'l.marca_id = ?');
  filtros.seDefinido(uf, 'l.estado = ?', (v) => String(v).toUpperCase());
  filtros.seDefinido(cidade, 'l.cidade ILIKE ?', (v) => `%${v}%`);
  filtros.seDefinido(status, 'l.status = ?');
  filtros.seDefinido(tipoLoja, 'l.tipo_loja = ?');

  if (montarFiltroEscopo) {
    const escopo = montarFiltroEscopo(filtros.proximoIndice());
    filtros.condicoes.push(escopo.sql);
    filtros.parametros.push(...escopo.parametros);
  }

  const idCursor = decodificarCursor(cursor);
  if (idCursor) filtros.sempre('l.id > ?', idCursor);

  const indiceLimite = filtros.adicionarParametro(limite + 1);

  const { rows } = await query(
    `SELECT ${COLUNAS}, ${NOMES}
       FROM lojas l ${JOINS}
       ${filtros.where}
      ORDER BY l.id
      LIMIT $${indiceLimite}`,
    filtros.parametros,
  );

  return montarPagina(rows, limite);
}

export async function buscarPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS}, ${NOMES}
       FROM lojas l ${JOINS}
      WHERE l.id = $1 AND l.deleted_at IS NULL`,
    [id],
  );
  return rows[0] ?? null;
}

export async function buscarPorCodigo(codigo, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS} FROM lojas l WHERE l.codigo_loja = $1 AND l.deleted_at IS NULL`,
    [codigo],
  );
  return rows[0] ?? null;
}

export async function buscarPorCnpj(cnpj, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS} FROM lojas l WHERE l.cnpj = $1 AND l.deleted_at IS NULL`,
    [cnpj],
  );
  return rows[0] ?? null;
}

export async function criar(dados, { client }) {
  const { rows } = await client.query(
    `INSERT INTO lojas
       (codigo_loja, nome_loja, nome_fantasia, cnpj, regional_id, marca_id,
        estado, cidade, endereco, cep, tipo_loja, status, timezone, observacoes,
        created_by, updated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,COALESCE($13,'America/Sao_Paulo'),$14,$15,$15)
     RETURNING id`,
    [
      dados.codigo_loja, dados.nome_loja, dados.nome_fantasia ?? null, dados.cnpj ?? null,
      dados.regional_id ?? null, dados.marca_id ?? null, dados.estado ?? null,
      dados.cidade ?? null, dados.endereco ?? null, dados.cep ?? null,
      dados.tipo_loja ?? 'PROPRIA', dados.status ?? 'ATIVA', dados.timezone ?? null,
      dados.observacoes ?? null, dados.autor_id ?? null,
    ],
  );
  await gravarExtras(rows[0].id, dados, { client });
  return buscarPorId(rows[0].id, { client });
}

/** Campos comerciais/PDV informados; ausentes preservam o valor atual. */
async function gravarExtras(id, dados, { client }) {
  const extras = extrasInformados(dados);
  if (!extras.length) return;
  await client.query(
    `UPDATE lojas SET ${extras.map(([coluna], i) => `${coluna} = $${i + 2}`).join(', ')}
      WHERE id = $1`,
    [id, ...extras.map(([, valor]) => valor)],
  );
}

export async function atualizar(id, dados, { client }) {
  const { rowCount } = await client.query(
    `UPDATE lojas SET
        codigo_loja   = COALESCE($2, codigo_loja),
        nome_loja     = COALESCE($3, nome_loja),
        nome_fantasia = COALESCE($4, nome_fantasia),
        cnpj          = COALESCE($5, cnpj),
        regional_id   = COALESCE($6, regional_id),
        marca_id      = COALESCE($7, marca_id),
        estado        = COALESCE($8, estado),
        cidade        = COALESCE($9, cidade),
        endereco      = COALESCE($10, endereco),
        cep           = COALESCE($11, cep),
        tipo_loja     = COALESCE($12, tipo_loja),
        status        = COALESCE($13, status),
        timezone      = COALESCE($14, timezone),
        observacoes   = COALESCE($15, observacoes),
        updated_by    = $16
      WHERE id = $1 AND deleted_at IS NULL`,
    [
      id, dados.codigo_loja ?? null, dados.nome_loja ?? null, dados.nome_fantasia ?? null,
      dados.cnpj ?? null, dados.regional_id ?? null, dados.marca_id ?? null,
      dados.estado ?? null, dados.cidade ?? null, dados.endereco ?? null, dados.cep ?? null,
      dados.tipo_loja ?? null, dados.status ?? null, dados.timezone ?? null,
      dados.observacoes ?? null, dados.autor_id ?? null,
    ],
  );
  if (!rowCount) return null;
  await gravarExtras(id, dados, { client });
  return buscarPorId(id, { client });
}

export async function desativar(id, autorId, { client }) {
  const { rowCount } = await client.query(
    `UPDATE lojas
        SET deleted_at = now(), deleted_by = $2, status = 'ENCERRADA', updated_by = $2
      WHERE id = $1 AND deleted_at IS NULL`,
    [id, autorId],
  );
  return rowCount > 0;
}

/** Prefixos de código de barras da loja (regra EAN → SKU). Lista vazia = regra desligada. */
export async function prefixosEan(lojaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    'SELECT prefixos_ean FROM lojas WHERE id = $1 AND deleted_at IS NULL',
    [lojaId],
  );
  return rows[0]?.prefixos_ean ?? [];
}

export async function definirPrefixosEan(lojaId, prefixos, autorId, { client }) {
  const { rowCount } = await client.query(
    'UPDATE lojas SET prefixos_ean = $2::text[], updated_by = $3 WHERE id = $1 AND deleted_at IS NULL',
    [lojaId, prefixos, autorId],
  );
  return rowCount > 0;
}

/** Auditoria em andamento na loja, se houver. Usado antes de desativar. */
export async function auditoriaAberta(lojaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT id, numero, status FROM auditorias
      WHERE loja_id = $1 AND status NOT IN ('FINALIZADA','CANCELADA')
      LIMIT 1`,
    [lojaId],
  );
  return rows[0] ?? null;
}

export default {
  listar,
  buscarPorId,
  buscarPorCodigo,
  buscarPorCnpj,
  criar,
  atualizar,
  desativar,
  auditoriaAberta,
  prefixosEan,
  definirPrefixosEan,
};
