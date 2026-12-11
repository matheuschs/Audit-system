import { query } from '../config/database.js';
import { decodificarCursor, montarPagina } from './base/paginacao.js';

/** Importações de saldo e seus erros de validação. */

export async function criar(dados, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `INSERT INTO auditoria_importacoes
       (auditoria_id, arquivo_nome, arquivo_path, arquivo_hash, arquivo_bytes,
        formato, colunas_detectadas, usuario_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
     RETURNING id, auditoria_id, arquivo_nome, formato, status, created_at`,
    [
      dados.auditoria_id, dados.arquivo_nome, dados.arquivo_path, dados.arquivo_hash,
      dados.arquivo_bytes ?? 0, dados.formato,
      dados.colunas_detectadas ? JSON.stringify(dados.colunas_detectadas) : null,
      dados.usuario_id ?? null,
    ],
  );
  return rows[0];
}

export async function buscarPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT id, auditoria_id, arquivo_nome, arquivo_path, arquivo_hash, arquivo_bytes,
            formato, mapeamento, colunas_detectadas, total_linhas, linhas_validas,
            linhas_erro, linhas_aviso, status, mensagem_erro, usuario_id,
            created_at, validada_em, aplicada_em
       FROM auditoria_importacoes WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function listarDaAuditoria(auditoriaId) {
  const { rows } = await query(
    `SELECT i.id, i.arquivo_nome, i.formato, i.status, i.mapeamento, i.total_linhas, i.linhas_validas,
            i.linhas_erro, i.linhas_aviso, i.created_at, i.validada_em, i.aplicada_em,
            u.nome AS usuario_nome
       FROM auditoria_importacoes i
       LEFT JOIN usuarios u ON u.id = i.usuario_id
      WHERE i.auditoria_id = $1
      ORDER BY i.id DESC`,
    [auditoriaId],
  );
  return rows;
}

export async function registrarValidacao(id, dados, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `UPDATE auditoria_importacoes
        SET status = $2,
            mapeamento = $3::jsonb,
            total_linhas = $4,
            linhas_validas = $5,
            linhas_erro = $6,
            linhas_aviso = $7,
            mensagem_erro = $8,
            validada_em = now()
      WHERE id = $1
      RETURNING id, status, total_linhas, linhas_validas, linhas_erro, linhas_aviso`,
    [
      id, dados.status, JSON.stringify(dados.mapeamento ?? {}),
      dados.total_linhas ?? 0, dados.linhas_validas ?? 0,
      dados.linhas_erro ?? 0, dados.linhas_aviso ?? 0, dados.mensagem_erro ?? null,
    ],
  );
  return rows[0];
}

export async function marcarAplicada(id, { client }) {
  await client.query(
    `UPDATE auditoria_importacoes SET status = 'APLICADA', aplicada_em = now() WHERE id = $1`,
    [id],
  );
}

/** Substitui as ocorrências da importação — revalidar não acumula lixo. */
export async function substituirOcorrencias(importacaoId, ocorrencias, { client } = {}) {
  const executor = client ?? { query };

  await executor.query('DELETE FROM auditoria_importacao_erros WHERE importacao_id = $1', [
    importacaoId,
  ]);

  if (!ocorrencias.length) return 0;

  // Guardar 100 mil erros não ajuda ninguém e enche o banco: o relatório
  // mostra os primeiros e o resumo agregado dá a dimensão real.
  const LIMITE = 2000;
  const gravar = ocorrencias.slice(0, LIMITE);

  const { rowCount } = await executor.query(
    `INSERT INTO auditoria_importacao_erros
       (importacao_id, linha_numero, coluna, valor_original, erro_codigo, mensagem, severidade)
     SELECT $1, t.linha, t.coluna, t.valor, t.codigo, t.mensagem, t.severidade
       FROM UNNEST($2::int[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[])
            AS t(linha, coluna, valor, codigo, mensagem, severidade)`,
    [
      importacaoId,
      gravar.map((o) => o.linha_numero ?? 0),
      gravar.map((o) => o.coluna ?? null),
      gravar.map((o) => (o.valor_original === undefined ? null : String(o.valor_original ?? ''))),
      gravar.map((o) => o.erro_codigo),
      gravar.map((o) => o.mensagem),
      gravar.map((o) => o.severidade),
    ],
  );
  return rowCount;
}

export async function listarOcorrencias(importacaoId, { severidade, cursor, limite }) {
  const parametros = [importacaoId];
  let filtro = '';

  if (severidade) {
    parametros.push(severidade);
    filtro += ` AND severidade = $${parametros.length}`;
  }

  const idCursor = decodificarCursor(cursor);
  if (idCursor) {
    parametros.push(idCursor);
    filtro += ` AND id > $${parametros.length}`;
  }

  parametros.push(limite + 1);

  const { rows } = await query(
    `SELECT id, linha_numero, coluna, valor_original, erro_codigo, mensagem, severidade
       FROM auditoria_importacao_erros
      WHERE importacao_id = $1 ${filtro}
      ORDER BY id
      LIMIT $${parametros.length}`,
    parametros,
  );

  return montarPagina(rows, limite);
}

// --- prévia completa (linha a linha) ---------------------------------------

/** Substitui a prévia da importação — revalidar não acumula lixo (mesmo motivo de substituirOcorrencias). */
export async function substituirLinhas(importacaoId, linhas, { client } = {}) {
  const executor = client ?? { query };

  await executor.query('DELETE FROM auditoria_importacao_linhas WHERE importacao_id = $1', [
    importacaoId,
  ]);

  if (!linhas.length) return 0;

  const { rowCount } = await executor.query(
    `INSERT INTO auditoria_importacao_linhas
       (importacao_id, linha_numero, codigo_produto, descricao, quantidade,
        custo_unitario, preco_venda, situacao, mensagens, dados_extras)
     SELECT $1, t.linha, t.codigo, t.descricao, t.quantidade, t.custo, t.preco,
            t.situacao, t.mensagens::jsonb, t.extras::jsonb
       FROM UNNEST(
              $2::int[], $3::text[], $4::text[], $5::numeric[],
              $6::numeric[], $7::numeric[], $8::text[], $9::text[], $10::text[]
            ) AS t(linha, codigo, descricao, quantidade, custo, preco, situacao, mensagens, extras)`,
    [
      importacaoId,
      linhas.map((l) => l.linha_numero),
      linhas.map((l) => l.codigo_produto ?? null),
      linhas.map((l) => l.descricao ?? null),
      linhas.map((l) => l.quantidade ?? null),
      linhas.map((l) => l.custo_unitario ?? null),
      linhas.map((l) => l.preco_venda ?? null),
      linhas.map((l) => l.situacao),
      linhas.map((l) => JSON.stringify(l.mensagens ?? [])),
      linhas.map((l) => (l.dados_extras ? JSON.stringify(l.dados_extras) : null)),
    ],
  );
  return rowCount;
}

/**
 * Ordenações da prévia. `situacao_problemas` traz erro/aviso primeiro — texto
 * puro (`ERRO`/`AVISO`/`OK`) ordenaria alfabético errado (OK, ERRO, AVISO),
 * daí o CASE.
 *
 * Keyset sobre a chave composta (expressão, id), mesmo padrão de
 * `resultado.repository.js` (ORDENACOES/cursor `{v, id}`): paginar só por
 * `id > cursor` com ORDER BY diferente de id pularia ou repetiria linhas.
 */
const ORDENACOES_LINHAS = Object.freeze({
  linha_numero: { expressao: 'linha_numero', direcao: 'ASC', tipo: 'int' },
  situacao_problemas: {
    expressao: "CASE situacao WHEN 'ERRO' THEN 0 WHEN 'AVISO' THEN 1 ELSE 2 END",
    direcao: 'ASC',
    tipo: 'int',
  },
});

export async function listarLinhas(importacaoId, { busca, situacao, ordenar, cursor, limite }) {
  const parametros = [importacaoId];
  const condicoes = ['importacao_id = $1'];

  if (busca) {
    parametros.push(`%${busca}%`);
    condicoes.push(`(codigo_produto ILIKE $${parametros.length} OR descricao ILIKE $${parametros.length})`);
  }
  if (situacao) {
    parametros.push(situacao);
    condicoes.push(`situacao = $${parametros.length}`);
  }

  const ordem = ORDENACOES_LINHAS[ordenar] ?? ORDENACOES_LINHAS.linha_numero;

  const cursorDecodificado = decodificarCursor(cursor);
  if (cursorDecodificado) {
    const comparador = ordem.direcao === 'DESC' ? '<' : '>';
    parametros.push(cursorDecodificado.v, cursorDecodificado.id);
    condicoes.push(
      `(${ordem.expressao}, id) ${comparador} ($${parametros.length - 1}::${ordem.tipo}, $${parametros.length}::bigint)`,
    );
  }

  parametros.push(limite + 1);

  const { rows } = await query(
    `SELECT id, linha_numero, codigo_produto, descricao, quantidade, custo_unitario,
            preco_venda, situacao, mensagens, ${ordem.expressao} AS _ordenacao
       FROM auditoria_importacao_linhas
      WHERE ${condicoes.join(' AND ')}
      ORDER BY ${ordem.expressao} ${ordem.direcao}, id ${ordem.direcao}
      LIMIT $${parametros.length}`,
    parametros,
  );

  const pagina = montarPagina(rows, limite, (linha) => ({
    v: linha._ordenacao,
    id: String(linha.id),
  }));
  for (const linha of pagina.data) delete linha._ordenacao;
  return pagina;
}

export const ORDENACOES_LINHAS_VALIDAS = Object.keys(ORDENACOES_LINHAS);

// --- templates de mapeamento ----------------------------------------------

export async function listarMapeamentos(lojaId) {
  const { rows } = await query(
    `SELECT id, nome, loja_id, origem, mapa, delimitador, encoding, decimal_sep,
            milhar_sep, linha_cabecalho, padrao
       FROM importacao_mapeamentos
      WHERE ativo AND (loja_id IS NULL OR loja_id = $1)
      ORDER BY loja_id NULLS LAST, padrao DESC, nome`,
    [lojaId ?? null],
  );
  return rows;
}

export async function salvarMapeamento(dados, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `INSERT INTO importacao_mapeamentos
       (nome, loja_id, origem, mapa, delimitador, encoding, decimal_sep,
        linha_cabecalho, padrao, created_by, updated_by)
     VALUES ($1,$2,$3,$4::jsonb,COALESCE($5,';'),COALESCE($6,'utf-8'),
             COALESCE($7,','),COALESCE($8,1),COALESCE($9,FALSE),$10,$10)
     RETURNING id, nome, loja_id, mapa, delimitador, decimal_sep, linha_cabecalho, padrao`,
    [
      dados.nome, dados.loja_id ?? null, dados.origem ?? null, JSON.stringify(dados.mapa),
      dados.delimitador ?? null, dados.encoding ?? null, dados.decimal_sep ?? null,
      dados.linha_cabecalho ?? null, dados.padrao ?? null, dados.autor_id ?? null,
    ],
  );
  return rows[0];
}

export default {
  criar,
  buscarPorId,
  listarDaAuditoria,
  registrarValidacao,
  marcarAplicada,
  substituirOcorrencias,
  listarOcorrencias,
  substituirLinhas,
  listarLinhas,
  listarMapeamentos,
  salvarMapeamento,
};
