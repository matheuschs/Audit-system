import { pool } from '../config/database.js';
import { Filtros, decodificarCursor, montarPagina } from './base/paginacao.js';

/**
 * Não conformidades em REDE.
 *
 * "Não conformidade" é a divergência confirmada — vocabulário que o próprio
 * projeto já usava antes desta página existir (`nao_conformidades` no módulo
 * de Desempenho). O que faltava era enxergá-las através das auditorias: até
 * aqui só existia a lista de UMA auditoria (`resultado.repository.listar`,
 * consumida por `/auditorias/:id/divergencias`).
 *
 * Aqui é o APURADO** (auditoria finalizada, número congelado pela RN-31) —
 * o histórico de ocorrências e reincidências. Um filtro explícito
 * (`status_auditoria`) permite alargar esta lista para auditorias em
 * andamento quando alguém quiser, mas o padrão é o congelado, para o número
 * bater com o cartão da Central que trouxe o usuário até aqui.
 */

const DIVERGENTE = `r.classificacao NOT IN ('CONFORME', 'CONFORME_APOS_RECONTAGEM')`;

const JOIN_BASE = `
       JOIN auditorias a ON a.id = r.auditoria_id
       JOIN lojas l ON l.id = a.loja_id
       LEFT JOIN regionais rg ON rg.id = l.regional_id`;

/**
 * Uma linha por loja do escopo: a ÚLTIMA auditoria finalizada (números congelados, RN-31), a
 * acuracidade financeira da anterior (para a variação) e quantas auditorias a loja já tem.
 * Loja sem auditoria finalizada volta com `ultima_auditoria_id = NULL`.
 *
 * `escopo` é a função de `montarEscopoDeLoja` (colunas `l.id` e `l.regional_id`).
 */
export async function lojasComUltimaAuditoria(filtros, escopo) {
  const f = new Filtros();
  f.sempre(`l.deleted_at IS NULL AND l.status = 'ATIVA'`);
  const escopoFragmento = escopo(f.proximoIndice());
  f.condicoes.push(escopoFragmento.sql);
  f.parametros.push(...escopoFragmento.parametros);
  f.seDefinido(filtros.regionalId, 'l.regional_id = ?::bigint');
  f.seDefinido(filtros.uf, 'l.estado = ?', (v) => String(v).toUpperCase());
  if (filtros.q) {
    const termo = `%${filtros.q}%`;
    f.sempre('(l.codigo_loja ILIKE ? OR l.nome_loja ILIKE ?)', termo, termo);
  }

  const { rows } = await pool.query(
    `SELECT l.id AS loja_id, l.codigo_loja, l.nome_loja, l.estado, l.cidade, l.canal,
            rg.nome AS regional_nome,
            u.auditoria_id AS ultima_auditoria_id, u.numero, u.tipo, u.finalizada_em,
            u.acuracidade_sku, u.acuracidade_financeira_custo, u.skus_divergentes,
            u.divergencia_absoluta_custo, u.criticas,
            ant.acuracidade_financeira_custo AS financeira_anterior,
            (SELECT COUNT(*) FROM auditorias x
               JOIN auditoria_indicadores xi ON xi.auditoria_id = x.id
              WHERE x.loja_id = l.id AND x.status = 'FINALIZADA') AS total_auditorias
       FROM lojas l
       LEFT JOIN regionais rg ON rg.id = l.regional_id
       LEFT JOIN LATERAL (
         SELECT a.id AS auditoria_id, a.numero, a.tipo, a.finalizada_em,
                i.acuracidade_sku, i.acuracidade_financeira_custo, i.skus_divergentes,
                i.divergencia_absoluta_custo,
                (SELECT COUNT(*) FROM auditoria_itens_resultado r
                  WHERE r.auditoria_id = a.id AND r.criticidade_codigo = 'CRITICA'
                    AND ${DIVERGENTE}) AS criticas
           FROM auditorias a
           JOIN auditoria_indicadores i ON i.auditoria_id = a.id
          WHERE a.loja_id = l.id AND a.status = 'FINALIZADA' AND a.finalizada_em IS NOT NULL
          ORDER BY a.finalizada_em DESC, a.id DESC
          LIMIT 1
       ) u ON TRUE
       LEFT JOIN LATERAL (
         SELECT i.acuracidade_financeira_custo
           FROM auditorias a
           JOIN auditoria_indicadores i ON i.auditoria_id = a.id
          WHERE a.loja_id = l.id AND a.status = 'FINALIZADA' AND a.finalizada_em IS NOT NULL
            AND a.id <> u.auditoria_id
          ORDER BY a.finalizada_em DESC, a.id DESC
          LIMIT 1
       ) ant ON u.auditoria_id IS NOT NULL
      ${f.where}
      ORDER BY l.nome_loja`,
    f.parametros,
  );
  return rows;
}

/**
 * Recorte comum. `status_auditoria` é o único filtro que muda o UNIVERSO
 * (e não apenas o subconjunto), por isso vem explícito em vez de embutido.
 */
function aplicarFiltros(f, filtros) {
  f.sempre(DIVERGENTE);

  if (filtros.statusAuditoria?.length) {
    f.sempre('a.status = ANY(?::text[])', filtros.statusAuditoria);
  } else {
    f.sempre(`a.status = 'FINALIZADA'`);
  }

  f.seDefinido(filtros.lojaId, 'a.loja_id = ?::bigint');
  f.seDefinido(filtros.regionalId, 'l.regional_id = ?::bigint');
  f.seDefinido(filtros.marcaId, 'l.marca_id = ?::bigint');
  f.seDefinido(filtros.uf, 'l.estado = ?', (v) => String(v).toUpperCase());
  f.seDefinido(filtros.criticidade, 'r.criticidade_codigo = ?');
  f.seDefinido(filtros.statusTratativa, 'r.status_tratativa = ?');

  if (filtros.classificacao?.length) {
    f.sempre('r.classificacao = ANY(?::text[])', filtros.classificacao);
  }
  if (filtros.q) {
    const termo = `%${filtros.q}%`;
    f.sempre('(p.codigo_produto ILIKE ? OR p.descricao ILIKE ? OR l.nome_loja ILIKE ?)', termo, termo, termo);
  }
  if (filtros.auditorId) {
    f.sempre(
      `EXISTS (SELECT 1 FROM auditoria_participantes ap
                WHERE ap.auditoria_id = a.id AND ap.usuario_id = ?::bigint AND ap.ativo)`,
      filtros.auditorId,
    );
  }
}

/**
 * A data que recorta o período depende do universo: auditoria finalizada tem
 * `finalizada_em`; auditoria em andamento, não. `COALESCE` com
 * `analise_iniciada_em` mantém o filtro de período coerente nos dois casos
 * em vez de simplesmente sumir com as linhas ainda abertas.
 */
const DATA_REFERENCIA = `COALESCE(a.finalizada_em, a.analise_iniciada_em, a.contagem_finalizada_em)`;

/**
 * Contadores por gravidade e classificação, com o período anterior na MESMA
 * varredura — é o que a Central mostra e o que o cabeçalho da página repete,
 * sem duas contagens que poderiam divergir.
 */
export async function resumo(filtros, escopo) {
  const f = new Filtros();
  aplicarFiltros(f, filtros);

  const escopoFragmento = escopo(f.proximoIndice());
  f.condicoes.push(escopoFragmento.sql);
  f.parametros.push(...escopoFragmento.parametros);

  const pInicio = `$${f.adicionarParametro(filtros.periodoInicio)}`;
  const pFim = `$${f.adicionarParametro(filtros.periodoFim)}`;
  const aInicio = `$${f.adicionarParametro(filtros.anteriorInicio)}`;
  const aFim = `$${f.adicionarParametro(filtros.anteriorFim)}`;

  // O BETWEEN largo (início do período ANTERIOR até o fim do atual) evita
  // varrer o histórico inteiro só para descartá-lo nos FILTER — o índice por
  // data continua servindo. Reaproveita os mesmos placeholders já criados,
  // em vez de repetir os valores.
  f.condicoes.push(`${DATA_REFERENCIA} BETWEEN ${aInicio} AND ${pFim}`);

  const atual = `${DATA_REFERENCIA} BETWEEN ${pInicio} AND ${pFim}`;
  const anterior = `${DATA_REFERENCIA} BETWEEN ${aInicio} AND ${aFim}`;
  const grau = (codigo) => `count(*) FILTER (WHERE ${atual} AND r.criticidade_codigo = '${codigo}')`;

  const { rows } = await pool.query(
    `SELECT
       count(*) FILTER (WHERE ${atual})                        AS total,
       count(*) FILTER (WHERE ${anterior})                     AS total_anterior,
       ${grau('CRITICA')}                                      AS criticas,
       count(*) FILTER (WHERE ${anterior} AND r.criticidade_codigo = 'CRITICA') AS criticas_anterior,
       ${grau('ALTA')}                                         AS altas,
       ${grau('MEDIA')}                                        AS medias,
       ${grau('BAIXA')}                                        AS baixas,
       count(*) FILTER (WHERE ${atual} AND ${DATA_REFERENCIA} >= now() - INTERVAL '7 days') AS recentes,
       count(*) FILTER (WHERE ${atual} AND r.classificacao = 'FALTA')          AS faltas,
       count(*) FILTER (WHERE ${atual} AND r.classificacao = 'SOBRA')          AS sobras,
       count(*) FILTER (WHERE ${atual} AND r.classificacao = 'NAO_LOCALIZADO') AS nao_localizados,
       count(*) FILTER (WHERE ${atual} AND r.classificacao = 'INESPERADO')     AS inesperados,
       COALESCE(sum(ABS(r.valor_divergencia_custo)) FILTER (WHERE ${atual}), 0) AS valor_absoluto_custo,
       COALESCE(sum(ABS(r.valor_divergencia_custo)) FILTER (WHERE ${anterior}), 0) AS valor_absoluto_custo_anterior,
       -- O mesmo valor absoluto, separado pelo SINAL da divergência (final −
       -- teórica): negativo é falta (perda), positivo é sobra. Faltas + sobras
       -- fecha com valor_absoluto_custo — mesma varredura, mesmas linhas.
       COALESCE(sum(ABS(r.valor_divergencia_custo))
                  FILTER (WHERE ${atual} AND r.valor_divergencia_custo < 0), 0) AS faltas_custo,
       COALESCE(sum(r.valor_divergencia_custo)
                  FILTER (WHERE ${atual} AND r.valor_divergencia_custo > 0), 0) AS sobras_custo
     FROM auditoria_itens_resultado r
     JOIN produtos p ON p.id = r.produto_id
     ${JOIN_BASE}
     ${f.where}`,
    f.parametros,
  );
  return rows[0];
}

const ORDENACOES = Object.freeze({
  impacto_desc: { expressao: 'abs(r.valor_divergencia_custo)', direcao: 'DESC', tipo: 'numeric' },
  impacto_asc: { expressao: 'abs(r.valor_divergencia_custo)', direcao: 'ASC', tipo: 'numeric' },
  criticidade_desc: { expressao: 'COALESCE(r.criticidade_ordem, 0)', direcao: 'DESC', tipo: 'smallint' },
  recente: { expressao: DATA_REFERENCIA, direcao: 'DESC', tipo: 'timestamptz' },
});

/**
 * A lista paginada. Mesmas ordenações e mesma disciplina de keyset da lista
 * por auditoria (`resultado.repository.listar`) — o gestor que vem da tela de
 * uma auditoria encontra aqui os mesmos critérios, não um segundo conjunto.
 */
export async function listar(filtros, escopo, { limite = 50 } = {}) {
  const f = new Filtros();
  aplicarFiltros(f, filtros);
  f.sempre(`${DATA_REFERENCIA} BETWEEN ? AND ?`, filtros.periodoInicio, filtros.periodoFim);

  const escopoFragmento = escopo(f.proximoIndice());
  f.condicoes.push(escopoFragmento.sql);
  f.parametros.push(...escopoFragmento.parametros);

  const ordem = ORDENACOES[filtros.ordenar] ?? ORDENACOES.impacto_desc;

  const cursor = decodificarCursor(filtros.cursor);
  if (cursor) {
    const comparador = ordem.direcao === 'DESC' ? '<' : '>';
    f.sempre(`(${ordem.expressao}, r.id) ${comparador} (?::${ordem.tipo}, ?::bigint)`, cursor.v, cursor.id);
  }

  const indiceLimite = f.adicionarParametro(limite + 1);

  const { rows } = await pool.query(
    `SELECT r.id AS item_resultado_id, r.classificacao, r.status_tratativa,
            r.criticidade_codigo, r.criticidade_nome, r.criticidade_cor_hex,
            r.divergencia_quantidade, r.valor_divergencia_custo, r.custo_estimado,
            p.id AS produto_id, p.codigo_produto, p.descricao AS produto_descricao,
            a.id AS auditoria_id, a.numero AS auditoria_numero, a.status AS auditoria_status,
            l.id AS loja_id, l.codigo_loja, l.nome_loja,
            l.regional_id, rg.nome AS regional_nome,
            ${DATA_REFERENCIA} AS ocorrido_em,
            ${ordem.expressao} AS _ordenacao,
            -- Reincidência (RN-26) lida direto da view materializada que já
            -- existe para isso: quantas auditorias DIFERENTES desta loja
            -- tiveram divergência confirmada deste mesmo produto.
            (SELECT count(DISTINCT mv.auditoria_id)
               FROM mv_divergencias_confirmadas mv
              WHERE mv.produto_id = r.produto_id AND mv.loja_id = a.loja_id) AS ocorrencias_na_loja,
            -- Os setores em que esta SKU foi bipada NAQUELA auditoria. Esta
            -- tela é de rede (várias auditorias, várias lojas), e setor só
            -- existe dentro de uma auditoria — por isso o subselect é preso a
            -- r.auditoria_id, nunca a loja. Mesma definicao de
            -- auditoriaRepo.setoresPorProduto, a fonte que roteia a
            -- recontagem, para as duas nunca discordarem.
            (SELECT COALESCE(
                      json_agg(json_build_object('id', ar.id::text, 'codigo', ar.codigo, 'nome', ar.nome)
                               ORDER BY ar.ordem, ar.id),
                      '[]'::json)
               FROM (SELECT DISTINCT ci.area_id
                       FROM auditoria_contagem_itens ci
                       JOIN auditoria_contagens c ON c.id = ci.contagem_id
                      WHERE c.auditoria_id = r.auditoria_id
                        AND ci.produto_id = r.produto_id
                        AND (ci.total_scans > 0 OR ci.quantidade <> 0)) d
               JOIN auditoria_areas ar ON ar.id = d.area_id AND NOT ar.padrao) AS setores_bipados
       FROM auditoria_itens_resultado r
       JOIN produtos p ON p.id = r.produto_id
       ${JOIN_BASE}
       ${f.where}
      ORDER BY ${ordem.expressao} ${ordem.direcao}, r.id ${ordem.direcao}
      LIMIT $${indiceLimite}`,
    f.parametros,
  );

  const pagina = montarPagina(rows, limite, (linha) => ({
    v: linha._ordenacao, id: String(linha.item_resultado_id),
  }));
  for (const linha of pagina.data) delete linha._ordenacao;
  return pagina;
}

/**
 * Produtos que voltaram a divergir na MESMA loja dentro da janela (RN-26).
 *
 * `escopoMv` usa as colunas da view (`m.loja_id`/`m.regional_id`), não as de
 * `auditorias`/`lojas` — quem monta o fragmento é o service, que sabe qual
 * das duas formas cada consulta pede.
 */
export async function reincidencias(escopoMv, filtros, {
  minOcorrencias = 2, janelaMeses = 12, limite = 20,
} = {}) {
  const f = new Filtros();
  f.seDefinido(filtros.lojaId, 'm.loja_id = ?::bigint');
  f.seDefinido(filtros.regionalId, 'm.regional_id = ?::bigint');
  f.seDefinido(filtros.marcaId, 'm.marca_id = ?::bigint');
  f.seDefinido(filtros.uf, 'm.estado = ?', (v) => String(v).toUpperCase());
  f.seDefinido(filtros.criticidade, 'm.criticidade_codigo = ?');
  f.sempre(`m.finalizada_em >= now() - (?::int * INTERVAL '1 month')`, janelaMeses);

  const escopoFragmento = escopoMv(f.proximoIndice());
  f.condicoes.push(escopoFragmento.sql);
  f.parametros.push(...escopoFragmento.parametros);

  const indiceMinimo = f.adicionarParametro(minOcorrencias);
  const indiceLimite = f.adicionarParametro(limite);

  const { rows } = await pool.query(
    `SELECT reinc.produto_id, reinc.loja_id, reinc.ocorrencias, reinc.ultima_ocorrencia,
            reinc.valor_absoluto_custo,
            p.codigo_produto, p.descricao AS produto_descricao,
            l.codigo_loja, l.nome_loja
       FROM (
         SELECT m.produto_id, m.loja_id,
                count(DISTINCT m.auditoria_id)     AS ocorrencias,
                max(m.finalizada_em)                AS ultima_ocorrencia,
                sum(ABS(m.valor_divergencia_custo)) AS valor_absoluto_custo
           FROM mv_divergencias_confirmadas m
           ${f.where}
          GROUP BY m.produto_id, m.loja_id
         HAVING count(DISTINCT m.auditoria_id) >= $${indiceMinimo}
       ) reinc
       JOIN produtos p ON p.id = reinc.produto_id
       JOIN lojas l ON l.id = reinc.loja_id
      ORDER BY reinc.ocorrencias DESC, reinc.valor_absoluto_custo DESC
      LIMIT $${indiceLimite}`,
    f.parametros,
  );
  return rows;
}

export default { resumo, listar, reincidencias, lojasComUltimaAuditoria };