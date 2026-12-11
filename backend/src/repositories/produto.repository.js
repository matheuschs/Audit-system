import { query } from '../config/database.js';
import { Filtros, decodificarCursor, montarPagina } from './base/paginacao.js';

/**
 * Produtos e códigos de barras — catálogo ÚNICO, igual para todas as lojas.
 *
 * `codigo_produto` e `codigo_barras` (ativo) são únicos em toda a rede
 * (`produtos_codigo_uk`/`codigos_barras_uk`): a SKU é o mesmo produto físico em
 * qualquer loja. O que é DE UMA LOJA é o saldo (snapshot da auditoria), nunca o
 * cadastro.
 *
 * `resolverCodigo`/`resolverCodigosEmLote` são os métodos mais quentes do
 * sistema: rodam a cada bipagem, e uma query única sem JOIN desnecessário
 * continua atendida por índice (RN-10).
 */

const COLUNAS = `
  p.id, p.codigo_produto, p.descricao, p.descricao_reduzida, p.unidade_medida,
  p.categoria, p.subcategoria, p.fabricante, p.foto_url, p.controla_serial,
  p.marcado_critico, p.score_risco, p.ativo, p.origem_cadastro,
  p.created_at, p.updated_at`;

export async function listar({
  q, categoria, ativo, critico, provisorio, sem_codigo_barras: semCodigoBarras, cursor, limite,
}) {
  const filtros = new Filtros();
  filtros.sempre('p.deleted_at IS NULL');

  if (q) {
    const termo = `%${q}%`;
    filtros.sempre(
      `(p.descricao ILIKE ? OR p.codigo_produto ILIKE ?
        OR EXISTS (SELECT 1 FROM produtos_codigos_barras b
                    WHERE b.produto_id = p.id AND b.codigo_barras = ?))`,
      termo, termo, q,
    );
  }
  filtros.seDefinido(categoria, 'p.categoria = ?');
  filtros.seDefinido(ativo, 'p.ativo = ?', (v) => v === true || v === 'true');
  filtros.seDefinido(critico, 'p.marcado_critico = ?', (v) => v === true || v === 'true');
  if (provisorio === true || provisorio === 'true') filtros.sempre(PROVISORIO);
  if (semCodigoBarras === true || semCodigoBarras === 'true') {
    filtros.sempre('NOT EXISTS (SELECT 1 FROM produtos_codigos_barras b WHERE b.produto_id = p.id AND b.ativo)');
  }

  // Ativos primeiro: o provisório do saldo, inativo e sem código de barras, não
  // pode esconder o catálogo de verdade nas primeiras páginas. Por isso o cursor
  // carrega as duas chaves da ordenação.
  const posicao = decodificarCursor(cursor);
  if (Array.isArray(posicao)) {
    filtros.sempre('(NOT p.ativo, p.id) > (?::boolean, ?::bigint)', !posicao[0], posicao[1]);
  }

  const indiceLimite = filtros.adicionarParametro(limite + 1);

  const { rows } = await query(
    `SELECT ${COLUNAS},
            COALESCE(
              (SELECT json_agg(json_build_object(
                        'id', b.id, 'codigo_barras', b.codigo_barras, 'tipo', b.tipo,
                        'principal', b.principal, 'fator_conversao', b.fator_conversao)
                      ORDER BY b.principal DESC, b.id)
                 FROM produtos_codigos_barras b
                WHERE b.produto_id = p.id AND b.ativo),
              '[]'::json) AS codigos_barras
       FROM produtos p
       ${filtros.where}
      ORDER BY NOT p.ativo, p.id
      LIMIT $${indiceLimite}`,
    filtros.parametros,
  );

  return montarPagina(rows, limite, (linha) => [linha.ativo, linha.id]);
}

/** Produto dono de um código de barras — para conferir o escopo antes de remover. */
export async function buscarProdutoDoCodigoBarras(codigoId) {
  const { rows } = await query(
    'SELECT produto_id FROM produtos_codigos_barras WHERE id = $1',
    [codigoId],
  );
  return rows[0] ?? null;
}

/** Categorias distintas do catálogo — alimenta o seletor da auditoria cíclica. */
export async function listarCategorias() {
  const { rows } = await query(
    `SELECT DISTINCT categoria FROM produtos
      WHERE categoria IS NOT NULL AND deleted_at IS NULL
      ORDER BY categoria`,
  );
  return rows.map((r) => r.categoria);
}

/**
 * Resumo do catálogo para o topo da aba Produtos: total, ativos, provisórios
 * (criados pelo saldo da auditoria e ainda sem cadastro completo) e quantos
 * não têm código de barras.
 */
export async function resumo() {
  // JOIN sobre os códigos de barras (um por produto), não uma subconsulta por
  // linha: com ~180 mil produtos a versão correlacionada levava ~10 s.
  const { rows } = await query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE p.ativo)::int AS ativos,
            count(*) FILTER (WHERE p.origem_cadastro = 'IMPORTACAO' AND NOT p.ativo
                              AND p.categoria IS NULL AND p.fabricante IS NULL)::int AS provisorios,
            count(*) FILTER (WHERE ativo_cb.produto_id IS NULL)::int AS sem_codigo_barras
       FROM produtos p
       LEFT JOIN (SELECT DISTINCT produto_id FROM produtos_codigos_barras WHERE ativo) ativo_cb ON ativo_cb.produto_id = p.id
      WHERE p.deleted_at IS NULL`,
  );
  return rows[0];
}

/** Quantos produtos ativos existem em cada categoria — valida o recorte da auditoria cíclica antes de criar. */
export async function contarPorCategorias(categorias) {
  if (!categorias.length) return new Map();
  const { rows } = await query(
    `SELECT categoria, count(*)::int AS total FROM produtos
      WHERE categoria = ANY($1::text[]) AND ativo AND deleted_at IS NULL
      GROUP BY categoria`,
    [categorias],
  );
  return new Map(rows.map((r) => [r.categoria, r.total]));
}

export async function buscarPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS},
            COALESCE(
              (SELECT json_agg(json_build_object(
                        'id', b.id, 'codigo_barras', b.codigo_barras, 'tipo', b.tipo,
                        'principal', b.principal, 'fator_conversao', b.fator_conversao,
                        'ativo', b.ativo) ORDER BY b.principal DESC, b.id)
                 FROM produtos_codigos_barras b WHERE b.produto_id = p.id),
              '[]'::json) AS codigos_barras
       FROM produtos p
      WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [id],
  );
  return rows[0] ?? null;
}

export async function buscarPorCodigo(codigoProduto, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS} FROM produtos p
      WHERE p.codigo_produto = $1 AND p.deleted_at IS NULL`,
    [codigoProduto],
  );
  return rows[0] ?? null;
}

/**
 * Resolve um código bipado (RN-10).
 * Ordem: código de barras ativo → código do produto.
 * Devolve também o fator de conversão, para que bipar a caixa some N unidades.
 */
export async function resolverCodigo(codigo, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT p.id AS produto_id, p.codigo_produto, p.descricao, p.unidade_medida,
            b.id AS codigo_barras_id, b.fator_conversao, 'CODIGO_BARRAS' AS origem
       FROM produtos_codigos_barras b
       JOIN produtos p ON p.id = b.produto_id AND p.deleted_at IS NULL
      WHERE b.codigo_barras = $1 AND b.ativo
      UNION ALL
     SELECT p.id, p.codigo_produto, p.descricao, p.unidade_medida,
            NULL, 1::numeric, 'CODIGO_PRODUTO'
       FROM produtos p
      WHERE p.codigo_produto = $1 AND p.deleted_at IS NULL
      LIMIT 1`,
    [codigo],
  );
  return rows[0] ?? null;
}

/** Resolve muitos códigos de uma vez — usado na sincronização em lote. */
export async function resolverCodigosEmLote(codigos, { client } = {}) {
  if (!codigos.length) return new Map();
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT DISTINCT ON (chave) chave, produto_id, fator_conversao FROM (
        SELECT b.codigo_barras AS chave, p.id AS produto_id, b.fator_conversao, 1 AS prioridade
          FROM produtos_codigos_barras b
          JOIN produtos p ON p.id = b.produto_id AND p.deleted_at IS NULL
         WHERE b.codigo_barras = ANY($1::text[]) AND b.ativo
        UNION ALL
        SELECT p.codigo_produto, p.id, 1::numeric, 2
          FROM produtos p
         WHERE p.codigo_produto = ANY($1::text[]) AND p.deleted_at IS NULL
     ) t ORDER BY chave, prioridade`,
    [codigos],
  );
  return new Map(rows.map((r) => [r.chave, r]));
}

export async function criar(dados, { client }) {
  const { rows } = await client.query(
    `INSERT INTO produtos
       (codigo_produto, descricao, descricao_reduzida, unidade_medida, categoria,
        subcategoria, fabricante, foto_url, marcado_critico, ativo,
        origem_cadastro, created_by, updated_by)
     VALUES ($1,$2,$3,COALESCE($4,'UN'),$5,$6,$7,$8,COALESCE($9,FALSE),
             COALESCE($10,TRUE),COALESCE($11,'MANUAL'),$12,$12)
     RETURNING id`,
    [
      dados.codigo_produto, dados.descricao, dados.descricao_reduzida ?? null,
      dados.unidade_medida ?? null, dados.categoria ?? null, dados.subcategoria ?? null,
      dados.fabricante ?? null, dados.foto_url ?? null, dados.marcado_critico ?? null,
      dados.ativo ?? null, dados.origem_cadastro ?? null, dados.autor_id ?? null,
    ],
  );
  return rows[0].id;
}

/**
 * Cria produtos ausentes em lote e devolve o mapa código → id.
 * Usado pela importação quando o parâmetro manda criar automaticamente (RN-04).
 */
export async function criarAusentesEmLote(itens, autorId, { client }) {
  if (!itens.length) return new Map();

  const codigos = itens.map((i) => i.codigo_produto);
  const descricoes = itens.map((i) => i.descricao ?? i.codigo_produto);

  const { rows } = await client.query(
    `INSERT INTO produtos (codigo_produto, descricao, origem_cadastro, ativo, created_by, updated_by)
     SELECT c.codigo, c.descricao, 'IMPORTACAO', FALSE, $3, $3
       FROM UNNEST($1::text[], $2::text[]) AS c(codigo, descricao)
     ON CONFLICT DO NOTHING
     RETURNING id, codigo_produto`,
    [codigos, descricoes, autorId ?? null],
  );

  return new Map(rows.map((r) => [r.codigo_produto, r.id]));
}

/**
 * Cria produtos da importação de cadastro, em lote, com todos os campos.
 *
 * Separado de `criarAusentesEmLote` (que nasce só com código+descrição, ativo
 * FALSE, porque lá o produto é um efeito colateral da importação de SALDO e
 * precisa de revisão) — aqui o cadastro é o objetivo declarado da pessoa, com
 * categoria/unidade/fabricante vindos do arquivo, e o produto nasce ATIVO
 * salvo se a planilha disser o contrário.
 *
 * `ON CONFLICT DO NOTHING` cobre a corrida com um cadastro manual feito entre
 * a validação e a confirmação: o índice único parcial `produtos_codigo_uk`
 * decide, não uma checagem anterior em memória. O que não entrou simplesmente
 * não volta no RETURNING e é contado como já existente.
 */
export async function criarLoteImportacao(itens, autorId, { client }) {
  if (!itens.length) return new Map();

  const colunas = [
    'codigo_produto', 'descricao', 'descricao_reduzida', 'unidade_medida',
    'categoria', 'subcategoria', 'fabricante',
  ];

  const { rows } = await client.query(
    `INSERT INTO produtos
       (codigo_produto, descricao, descricao_reduzida, unidade_medida, categoria,
        subcategoria, fabricante, marcado_critico, ativo, origem_cadastro,
        created_by, updated_by)
     -- NULLIF em todo campo opcional: coluna em branco na planilha precisa
     -- virar NULL, nunca string vazia. Uma categoria vazia entraria no
     -- SELECT DISTINCT que alimenta o seletor da auditoria cíclica como uma
     -- categoria anônima, e um fabricante vazio escaparia de qualquer filtro
     -- "sem fabricante" escrito com IS NULL.
     SELECT p.codigo_produto, p.descricao, NULLIF(p.descricao_reduzida, ''),
            COALESCE(NULLIF(p.unidade_medida, ''), 'UN'),
            NULLIF(p.categoria, ''), NULLIF(p.subcategoria, ''), NULLIF(p.fabricante, ''),
            p.marcado_critico, p.ativo, 'IMPORTACAO', $10, $10
       FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
                   $6::text[], $7::text[], $8::boolean[], $9::boolean[])
            AS p(codigo_produto, descricao, descricao_reduzida, unidade_medida,
                 categoria, subcategoria, fabricante, marcado_critico, ativo)
     ON CONFLICT DO NOTHING
     RETURNING id, codigo_produto`,
    [
      ...colunas.map((coluna) => itens.map((item) => item[coluna] ?? '')),
      itens.map((item) => item.marcado_critico === true),
      itens.map((item) => item.ativo !== false),
      autorId ?? null,
    ],
  );

  return new Map(rows.map((r) => [r.codigo_produto, r.id]));
}

/**
 * Vincula códigos de barras em lote.
 *
 * `ON CONFLICT DO NOTHING` pelo mesmo motivo do INSERT de produtos: o índice
 * único parcial `codigos_barras_uk` (um código ativo aponta para um único
 * produto em toda a rede, RN-10) é a autoridade. Um código que outro
 * usuário vinculou entre a validação e a confirmação não entra — e não
 * derruba a importação inteira.
 */
export async function adicionarCodigosBarrasEmLote(itens, autorId, { client }) {
  if (!itens.length) return 0;

  const { rows } = await client.query(
    `INSERT INTO produtos_codigos_barras
       (produto_id, codigo_barras, tipo, principal, fator_conversao, created_by, updated_by)
     SELECT c.produto_id, c.codigo_barras, c.tipo,
            NOT EXISTS (SELECT 1 FROM produtos_codigos_barras x
                         WHERE x.produto_id = c.produto_id AND x.principal AND x.ativo),
            1, $4, $4
       FROM UNNEST($1::bigint[], $2::text[], $3::text[])
            AS c(produto_id, codigo_barras, tipo)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [
      itens.map((i) => i.produto_id),
      itens.map((i) => i.codigo_barras),
      itens.map((i) => i.tipo),
      autorId ?? null,
    ],
  );
  return rows.length;
}

/** Troca o SKU de produtos existentes (`{ produto_id, codigo_produto }`). */
export async function renomearCodigosEmLote(itens, autorId, { client }) {
  if (!itens.length) return;
  await client.query(
    `UPDATE produtos p SET codigo_produto = c.codigo_produto, updated_by = $3
       FROM UNNEST($1::bigint[], $2::text[]) AS c(produto_id, codigo_produto)
      WHERE p.id = c.produto_id AND p.deleted_at IS NULL`,
    [itens.map((i) => i.produto_id), itens.map((i) => i.codigo_produto), autorId ?? null],
  );
}

/**
 * Mapa codigo_barras → { produto_id, codigo_produto } entre os códigos ATIVOS.
 *
 * A importação usa isto para avisar, antes de gravar, que um EAN do arquivo já
 * pertence a outro produto — e dizer a qual. Só códigos ativos, porque é
 * exatamente esse o recorte do índice único que barraria o INSERT depois.
 */
export async function mapearCodigosBarras(codigos, { client } = {}) {
  if (!codigos.length) return new Map();
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT b.codigo_barras, b.produto_id, p.codigo_produto
       FROM produtos_codigos_barras b
       JOIN produtos p ON p.id = b.produto_id AND p.deleted_at IS NULL
      WHERE b.codigo_barras = ANY($1::text[]) AND b.ativo`,
    [codigos],
  );
  return new Map(
    rows.map((r) => [r.codigo_barras, { produto_id: r.produto_id, codigo_produto: r.codigo_produto }]),
  );
}

/**
 * Condição SQL de "produto provisório": criado pela importação de SALDO
 * (`criarAusentesEmLote`) e ainda não completado — inativo, sem categoria e sem
 * fabricante. É o produto que a importação de SKUs pode completar em vez de
 * ignorar como "já existe".
 *
 * Ter código de barras NÃO tira o produto desta condição (19/11/2026): o saldo
 * importado traz o EAN junto e precisa gravá-lo no produto que cria; senão a
 * leitura do código na contagem nunca o reconhecia e a auditoria não fechava.
 */
const PROVISORIO = `(p.origem_cadastro = 'IMPORTACAO' AND NOT p.ativo
   AND p.categoria IS NULL AND p.fabricante IS NULL)`;

/**
 * Mapa código_produto → { id, descricao, ativo, provisorio }.
 *
 * Devolve o registro, e não só o id, porque a validação da importação precisa
 * comparar a descrição do arquivo com a do cadastro (RN-03).
 */
export async function mapearCodigos(codigos, { client } = {}) {
  if (!codigos.length) return new Map();
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT p.id, p.codigo_produto, p.descricao, p.categoria, p.ativo,
            ${PROVISORIO} AS provisorio
       FROM produtos p
      WHERE p.codigo_produto = ANY($1::text[]) AND p.deleted_at IS NULL`,
    [codigos],
  );
  return new Map(
    rows.map((r) => [
      r.codigo_produto,
      {
        id: r.id, descricao: r.descricao, categoria: r.categoria, ativo: r.ativo,
        provisorio: r.provisorio,
      },
    ]),
  );
}

/**
 * Completa, em lote, produtos provisórios com os dados da importação de SKUs.
 *
 * O WHERE repete a condição de provisório: se alguém editou o produto pela
 * tela entre a validação e a confirmação, ele deixou de ser provisório e
 * NÃO é sobrescrito — a mesma regra de "SKU existente nunca é sobrescrito".
 *
 * @returns {Map<string, string>} codigo_produto → id dos que foram completados
 */
export async function completarProvisoriosEmLote(itens, autorId, { client }) {
  if (!itens.length) return new Map();

  const colunas = [
    'codigo_produto', 'descricao', 'descricao_reduzida', 'unidade_medida',
    'categoria', 'subcategoria', 'fabricante',
  ];

  const { rows } = await client.query(
    `UPDATE produtos p SET
        descricao          = d.descricao,
        descricao_reduzida = NULLIF(d.descricao_reduzida, ''),
        unidade_medida     = COALESCE(NULLIF(d.unidade_medida, ''), 'UN'),
        categoria          = NULLIF(d.categoria, ''),
        subcategoria       = NULLIF(d.subcategoria, ''),
        fabricante         = NULLIF(d.fabricante, ''),
        marcado_critico    = d.marcado_critico,
        ativo              = d.ativo,
        updated_by         = $10
       FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
                   $6::text[], $7::text[], $8::boolean[], $9::boolean[])
            AS d(codigo_produto, descricao, descricao_reduzida, unidade_medida,
                 categoria, subcategoria, fabricante, marcado_critico, ativo)
      WHERE p.codigo_produto = d.codigo_produto
        AND p.deleted_at IS NULL AND ${PROVISORIO}
     RETURNING p.id, p.codigo_produto`,
    [
      ...colunas.map((coluna) => itens.map((item) => item[coluna] ?? '')),
      itens.map((item) => item.marcado_critico === true),
      itens.map((item) => item.ativo !== false),
      autorId ?? null,
    ],
  );

  return new Map(rows.map((r) => [r.codigo_produto, r.id]));
}

/**
 * Grava a categoria em produtos já cadastrados que ainda estão SEM categoria.
 * O `categoria IS NULL` do WHERE é a garantia de nunca sobrescrever uma categoria que alguém
 * definiu (pela tela ou por outra importação), mesmo que ela tenha mudado entre a prévia e a
 * confirmação.
 *
 * @returns {number} quantos produtos receberam categoria
 */
export async function preencherCategoriasEmLote(itens, autorId, { client }) {
  if (!itens.length) return 0;
  const { rowCount } = await client.query(
    `UPDATE produtos p SET categoria = d.categoria, updated_by = $3
       FROM UNNEST($1::bigint[], $2::text[]) AS d(id, categoria)
      WHERE p.id = d.id AND p.deleted_at IS NULL AND p.categoria IS NULL`,
    [itens.map((i) => i.produto_id), itens.map((i) => i.categoria), autorId ?? null],
  );
  return rowCount;
}

export async function atualizar(id, dados, { client }) {
  const { rowCount } = await client.query(
    `UPDATE produtos SET
        codigo_produto     = COALESCE($2, codigo_produto),
        descricao          = COALESCE($3, descricao),
        descricao_reduzida = COALESCE($4, descricao_reduzida),
        unidade_medida     = COALESCE($5, unidade_medida),
        categoria          = COALESCE($6, categoria),
        subcategoria       = COALESCE($7, subcategoria),
        fabricante         = COALESCE($8, fabricante),
        foto_url           = COALESCE($9, foto_url),
        marcado_critico    = COALESCE($10, marcado_critico),
        ativo              = COALESCE($11, ativo),
        updated_by         = $12
      WHERE id = $1 AND deleted_at IS NULL`,
    [
      id, dados.codigo_produto ?? null, dados.descricao ?? null,
      dados.descricao_reduzida ?? null, dados.unidade_medida ?? null,
      dados.categoria ?? null, dados.subcategoria ?? null, dados.fabricante ?? null,
      dados.foto_url ?? null, dados.marcado_critico ?? null, dados.ativo ?? null,
      dados.autor_id ?? null,
    ],
  );
  if (!rowCount) return null;
  return buscarPorId(id, { client });
}

export async function desativar(id, autorId, { client }) {
  const { rowCount } = await client.query(
    `UPDATE produtos SET deleted_at = now(), deleted_by = $2, ativo = FALSE, updated_by = $2
      WHERE id = $1 AND deleted_at IS NULL`,
    [id, autorId],
  );
  if (!rowCount) return false;

  // Código ativo de produto excluído continuaria ocupando o índice único
  // `codigos_barras_uk`, e o mesmo EAN não entraria mais em outro produto.
  await client.query(
    `UPDATE produtos_codigos_barras
        SET ativo = FALSE, principal = FALSE, updated_by = $2
      WHERE produto_id = $1 AND ativo`,
    [id, autorId],
  );
  return true;
}

/** Códigos dos produtos desta lista que já saíram do catálogo. */
export async function listarCodigosExcluidos(ids, { client }) {
  const { rows } = await client.query(
    `SELECT codigo_produto
       FROM produtos
      WHERE id = ANY($1::bigint[]) AND deleted_at IS NOT NULL
      ORDER BY codigo_produto`,
    [ids],
  );
  return rows.map((r) => r.codigo_produto);
}

/**
 * Apaga o catálogo inteiro, em exclusão lógica: auditorias passadas continuam
 * apontando para estes produtos. Os códigos de barras ativos saem junto: um
 * código que sobrasse de produto excluído faria a reimportação do mesmo EAN ser
 * ignorada pelo índice único `codigos_barras_uk`.
 */
export async function apagarCatalogo(autorId, { client }) {
  const { rows } = await client.query(
    `WITH produtos_apagados AS (
       UPDATE produtos
          SET deleted_at = now(), deleted_by = $1, ativo = FALSE, updated_by = $1
        WHERE deleted_at IS NULL
        RETURNING id
     ), codigos_desativados AS (
       UPDATE produtos_codigos_barras
          SET ativo = FALSE, principal = FALSE, updated_by = $1
        WHERE ativo
        RETURNING id
     )
     SELECT (SELECT count(*)::int FROM produtos_apagados) AS produtos,
            (SELECT count(*)::int FROM codigos_desativados) AS codigos_barras`,
    [autorId],
  );
  return rows[0];
}

// --- códigos de barras -----------------------------------------------------

export async function adicionarCodigoBarras(dados, { client }) {
  const { rows } = await client.query(
    `INSERT INTO produtos_codigos_barras
       (produto_id, codigo_barras, tipo, principal, fator_conversao, created_by, updated_by)
     VALUES ($1, $2, COALESCE($3,'EAN13'), COALESCE($4,FALSE), COALESCE($5,1), $6, $6)
     RETURNING id, produto_id, codigo_barras, tipo, principal, fator_conversao`,
    [
      dados.produto_id, dados.codigo_barras, dados.tipo ?? null,
      dados.principal ?? null, dados.fator_conversao ?? null, dados.autor_id ?? null,
    ],
  );
  return rows[0];
}

export async function removerCodigoBarras(id, autorId, { client }) {
  // Desativa em vez de apagar: bipagens antigas referenciam este código, e a
  // trilha precisa continuar explicando o que foi lido.
  const { rows } = await client.query(
    `UPDATE produtos_codigos_barras
        SET ativo = FALSE, principal = FALSE, updated_by = $2
      WHERE id = $1 AND ativo
      RETURNING id, produto_id, codigo_barras`,
    [id, autorId],
  );
  return rows[0] ?? null;
}

export default {
  listar,
  listarCategorias,
  resumo,
  contarPorCategorias,
  buscarPorId,
  buscarProdutoDoCodigoBarras,
  buscarPorCodigo,
  resolverCodigo,
  resolverCodigosEmLote,
  criar,
  criarAusentesEmLote,
  criarLoteImportacao,
  completarProvisoriosEmLote,
  preencherCategoriasEmLote,
  adicionarCodigosBarrasEmLote,
  renomearCodigosEmLote,
  mapearCodigosBarras,
  mapearCodigos,
  atualizar,
  desativar,
  listarCodigosExcluidos,
  apagarCatalogo,
  adicionarCodigoBarras,
  removerCodigoBarras,
};
