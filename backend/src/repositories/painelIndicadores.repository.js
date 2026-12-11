import { pool } from '../config/database.js';
import { conformidadeUnidadesSql, somaConformidadeSql } from './base/conformidadeSql.js';

/**
 * Consultas "entre auditorias" — dashboard executivo, rankings, evolução e
 * distribuições. Tudo aqui é leitura agregada, nunca por auditoria isolada
 * (isso já mora em `resultado.repository.js`/`indicador.repository.js`).
 *
 * Toda função recebe `escopo` — o fragmento `{ sql, parametros }` de
 * `permissaoService.filtroEscopoSql` — e aplica como mais uma condição do
 * WHERE. É o mesmo padrão de `auditoriaRepo.listar`: o filtro de visibilidade
 * (RN-35) vive na query, nunca é aplicado depois em memória.
 */

/** Atualiza a view materializada usada por ranking de produtos e reincidência (RN-26). */
export async function atualizarDivergenciasConfirmadas() {
  await pool.query('REFRESH MATERIALIZED VIEW CONCURRENTLY mv_divergencias_confirmadas');
}

/** Conformidade em UNIDADES (RN-23) entre auditorias: definição única em `base/conformidadeSql.js`. */
const CONFORMIDADE_UNIDADES = conformidadeUnidadesSql('i');

/**
 * Limite superior EXCLUSIVO de um `periodo_fim` que chega como dia civil
 * ('AAAA-MM-DD'): o dia seguinte. A API trata o fim como INCLUSIVO (o último
 * dia inteiro entra); comparar `<= 'AAAA-MM-DD'` só alcançava a meia-noite
 * desse dia e deixava de fora tudo que foi finalizado nele. O dia continua
 * sendo lido no fuso da sessão, o mesmo do `periodo_inicio` — só a
 * inclusividade do fim muda. Dono único: toda janela de período deste arquivo
 * passa por aqui.
 */
const fimExclusivo = (placeholder) => `(${placeholder}::date + 1)`;

function condicaoPeriodo(coluna, { periodoInicio, periodoFim }, filtros, parametros) {
  if (periodoInicio) {
    parametros.push(periodoInicio);
    filtros.push(`${coluna} >= $${parametros.length}`);
  }
  if (periodoFim) {
    parametros.push(periodoFim);
    filtros.push(`${coluna} < ${fimExclusivo(`$${parametros.length}`)}`);
  }
}

/**
 * Filtros opcionais comuns a quase toda consulta de rede deste arquivo
 * (regional/marca/UF/loja) — extraído porque a lista de indicadores novos
 * (seção 44) repete exatamente as mesmas quatro condições que
 * `dashboardExecutivo` já tinha.
 */
// Colunas dos filtros conforme a forma da consulta: JOIN `auditorias a`/`lojas l`,
// ou a view congelada `mv_divergencias_confirmadas` (sem prefixo, ou como `m`).
const COLUNAS_AUDITORIA_LOJA = { regional: 'l.regional_id', marca: 'l.marca_id', uf: 'l.estado', loja: 'a.loja_id' };
const COLUNAS_MV = { regional: 'regional_id', marca: 'marca_id', uf: 'estado', loja: 'loja_id' };
const COLUNAS_MV_M = { regional: 'm.regional_id', marca: 'm.marca_id', uf: 'm.estado', loja: 'm.loja_id' };

function condicoesOpcionais(filtros, condicoes, parametros, colunas = COLUNAS_AUDITORIA_LOJA) {
  const aplicar = (valor, coluna) => {
    if (!valor) return;
    parametros.push(valor);
    condicoes.push(`${coluna} = $${parametros.length}`);
  };
  aplicar(filtros.regionalId, colunas.regional);
  aplicar(filtros.marcaId, colunas.marca);
  aplicar(filtros.uf && String(filtros.uf).toUpperCase(), colunas.uf);
  aplicar(filtros.lojaId, colunas.loja);
}

/**
 * Totais agregados para o dashboard executivo (seção 33), com o período
 * ANTERIOR na mesma varredura quando `filtros.anteriorInicio`/`anteriorFim`
 * vêm preenchidos (seção 12 do pedido de Indicadores — toda métrica mostra a
 * variação vs. período anterior). Mesmo padrão de `central.repository.js#conformidade`:
 * um único `BETWEEN` largo no WHERE, e cada agregação filtrada por `FILTER
 * (WHERE atual/anterior)` — evita duas idas ao banco que poderiam ver estados
 * diferentes no meio de um encerramento.
 *
 * `acuracidade_sku_media` deixou de ser `AVG(i.acuracidade_sku)` (média
 * simples entre auditorias) e passou a ser a MESMA média ponderada por
 * `total_skus` que "Conformidade geral" e a Central já usam — as duas
 * perguntas ("acuracidade de SKU" e "conformidade") são o mesmo número por
 * definição neste sistema; tê-las calculadas de dois jeitos na mesma tela é
 * exatamente o que a seção 30 do pedido proíbe.
 */
export async function dashboardExecutivo(filtros, escopo) {
  const parametros = [...escopo.parametros];
  const condicoes = [`a.status = 'FINALIZADA'`, escopo.sql];
  condicoesOpcionais(filtros, condicoes, parametros);

  // Sem `periodo_inicio`/`periodo_fim` (uso original da tela, ainda válido —
  // ver teste "inclui as três auditorias sem filtro"), `atual` cobre TODO o
  // histórico, e não existe período anterior para comparar: `anterior` fica
  // `FALSE`, e os campos `_anterior` voltam `NULL` — o service já trata isso
  // como "sem tendência", nunca como zero.
  let atual = 'TRUE';
  let anterior = 'FALSE';
  let pFim = null;

  if (filtros.periodoInicio) {
    parametros.push(filtros.periodoInicio);
    atual = `a.finalizada_em >= $${parametros.length}`;
  }
  if (filtros.periodoFim) {
    parametros.push(filtros.periodoFim);
    pFim = `$${parametros.length}`;
    atual += ` AND a.finalizada_em < ${fimExclusivo(pFim)}`;
  }

  const temAnterior = Boolean(filtros.anteriorInicio && filtros.anteriorFim);
  if (temAnterior) {
    parametros.push(filtros.anteriorInicio, filtros.anteriorFim);
    const [aInicio, aFim] = [`$${parametros.length - 1}`, `$${parametros.length}`];
    anterior = `a.finalizada_em >= ${aInicio} AND a.finalizada_em < ${fimExclusivo(aFim)}`;
    // Estreita a varredura pela janela combinada (do início do período
    // anterior até o fim do atual) só quando HÁ os dois períodos — sem isso,
    // a query varre o histórico inteiro como sempre fez.
    condicoes.push(`a.finalizada_em >= ${aInicio} AND a.finalizada_em < ${fimExclusivo(pFim)}`);
  }

  // `COALESCE(..., 0)` só se aplica às colunas do período ATUAL — zero
  // divergência ali é um fato real. Nas colunas `_anterior`, sem janela
  // anterior (`temAnterior` falso) o valor certo é `NULL` (sem período para
  // comparar), nunca `0` (que `comparar()` leria como "caiu para zero" e
  // desenharia uma tendência que ninguém pediu). Por isso o COALESCE nelas
  // fica condicionado a `temAnterior` — sem janela, nem o FILTER roda de
  // verdade (é sempre FALSE), então o valor cru já seria NULL, mas o
  // COALESCE incondicional escondia isso.
  const coalesceAnterior = (expressao) => (temAnterior ? `COALESCE(${expressao}, 0)` : expressao);

  const { rows } = await pool.query(
    `SELECT
       COUNT(*) FILTER (WHERE ${atual})                             AS total_auditorias,
       COUNT(DISTINCT a.loja_id) FILTER (WHERE ${atual})             AS total_lojas,
       ${conformidadeUnidadesSql('i', atual)}      AS acuracidade_sku_media,
       ${conformidadeUnidadesSql('i', anterior)}   AS acuracidade_sku_media_anterior,
       AVG(i.acuracidade_financeira_custo) FILTER (WHERE ${atual})   AS acuracidade_financeira_media,
       AVG(i.acuracidade_financeira_custo) FILTER (WHERE ${anterior}) AS acuracidade_financeira_media_anterior,
       COALESCE(SUM(i.valor_falta_custo) FILTER (WHERE ${atual}), 0) AS valor_falta_custo,
       ${coalesceAnterior(`SUM(i.valor_falta_custo) FILTER (WHERE ${anterior})`)} AS valor_falta_custo_anterior,
       COALESCE(SUM(i.valor_sobra_custo) FILTER (WHERE ${atual}), 0) AS valor_sobra_custo,
       ${coalesceAnterior(`SUM(i.valor_sobra_custo) FILTER (WHERE ${anterior})`)} AS valor_sobra_custo_anterior,
       COALESCE(SUM(i.divergencia_absoluta_custo) FILTER (WHERE ${atual}), 0) AS divergencia_absoluta_custo,
       ${coalesceAnterior(`SUM(i.divergencia_absoluta_custo) FILTER (WHERE ${anterior})`)} AS divergencia_absoluta_custo_anterior,
       COALESCE(SUM(i.total_skus) FILTER (WHERE ${atual}), 0)        AS total_skus,
       COALESCE(SUM(i.skus_divergentes) FILTER (WHERE ${atual}), 0)  AS total_skus_divergentes
     FROM auditoria_indicadores i
     JOIN auditorias a ON a.id = i.auditoria_id
     JOIN lojas l ON l.id = a.loja_id
     WHERE ${condicoes.join(' AND ')}`,
    parametros,
  );
  return rows[0];
}

/**
 * Conformidade por regional (seção 44-17) — mesma fórmula ponderada de
 * `dashboardExecutivo`/`evolucaoConformidadeRede`, agrupada por regional, só
 * do período atual (o mockup não pede variação por regional, só o ranking).
 * Pior primeiro, mesma convenção de `rankingLojas`.
 */
export async function conformidadePorRegional(filtros, escopo) {
  return conformidadeAgrupada(filtros, escopo, {
    colunas: 'l.regional_id, rg.nome AS regional_nome',
    juncao: 'LEFT JOIN regionais rg ON rg.id = l.regional_id',
    agrupar: 'l.regional_id, rg.nome',
  });
}

/**
 * Conformidade por marca — o recorte "qual marca da rede está pior", que a
 * tela de Indicadores ganhou ao lado de regional e UF. Mesma fórmula, mesmos
 * filtros e mesmo escopo (RN-35) de `conformidadePorRegional`.
 */
export async function conformidadePorMarca(filtros, escopo) {
  return conformidadeAgrupada(filtros, escopo, {
    colunas: 'l.marca_id, m.nome AS marca_nome',
    juncao: 'LEFT JOIN marcas m ON m.id = l.marca_id',
    agrupar: 'l.marca_id, m.nome',
  });
}

/** Conformidade por UF (`lojas.estado`, texto livre de 2 letras). */
export async function conformidadePorUf(filtros, escopo) {
  return conformidadeAgrupada(filtros, escopo, {
    colunas: 'l.estado AS uf',
    juncao: '',
    agrupar: 'l.estado',
  });
}

/**
 * Os três recortes só diferem em quais colunas agrupam: média ponderada por
 * `total_skus` (a mesma de `dashboardExecutivo`), só do período atual, pior
 * primeiro. `colunas`/`juncao`/`agrupar` são fragmentos FIXOS escritos acima
 * — nunca vêm do cliente, por isso entram no SQL sem parâmetro.
 */
async function conformidadeAgrupada(filtros, escopo, { colunas, juncao, agrupar }) {
  const parametros = [...escopo.parametros];
  const condicoes = [`a.status = 'FINALIZADA'`, escopo.sql];
  condicaoPeriodo('a.finalizada_em', filtros, condicoes, parametros);
  condicoesOpcionais(filtros, condicoes, parametros);

  const { rows } = await pool.query(
    `SELECT ${colunas},
            ${CONFORMIDADE_UNIDADES} AS conformidade,
            COUNT(*) AS total_auditorias
       FROM auditoria_indicadores i
       JOIN auditorias a ON a.id = i.auditoria_id
       JOIN lojas l ON l.id = a.loja_id
       ${juncao}
      WHERE ${condicoes.join(' AND ')}
      GROUP BY ${agrupar}
      ORDER BY conformidade ASC NULLS LAST`,
    parametros,
  );
  return rows;
}

/**
 * Evolução da divergência financeira (seção 44-19) — faltas e sobras por
 * balde de tempo, mesmo desenho de bucketização de `evolucaoConformidadeRede`,
 * mas somando valor em vez de ponderar percentual. As duas colunas viajam
 * separadas de propósito: a tela precisa mostrar falta E sobra lado a lado,
 * nunca a diferença líquida escondendo os dois componentes (RN-25).
 */
export async function evolucaoDivergenciaFinanceira(filtros, escopo, { granularidade = 'month' } = {}) {
  const parametros = [...escopo.parametros];
  // `finalizada_em IS NOT NULL`: uma auditoria FINALIZADA sem data de
  // finalização é um estado inconsistente (não deveria existir, mas dado de
  // teste/migração pode produzi-lo) — sem este filtro, `date_trunc` sobre
  // NULL devolve `instante: NULL`, e esse "balde sem tempo" ainda entra no
  // GROUP BY como uma linha a mais (achado real: ponto extra na série,
  // formatado no frontend como "dez. de 69" — `new Date(null)` vira
  // 1970-01-01, exibido um dia antes no fuso de São Paulo).
  const condicoes = [`a.status = 'FINALIZADA'`, `a.finalizada_em IS NOT NULL`, escopo.sql];
  condicaoPeriodo('a.finalizada_em', filtros, condicoes, parametros);
  condicoesOpcionais(filtros, condicoes, parametros);

  parametros.push(granularidade);
  const pGrao = `$${parametros.length}`;

  const { rows } = await pool.query(
    `SELECT date_trunc(${pGrao}, a.finalizada_em) AS instante,
            COALESCE(sum(i.valor_falta_custo), 0) AS valor_falta_custo,
            COALESCE(sum(i.valor_sobra_custo), 0) AS valor_sobra_custo,
            count(*)                              AS auditorias
       FROM auditoria_indicadores i
       JOIN auditorias a ON a.id = i.auditoria_id
       JOIN lojas l ON l.id = a.loja_id
      WHERE ${condicoes.join(' AND ')}
      GROUP BY 1
      ORDER BY 1`,
    parametros,
  );
  return rows;
}

/**
 * Distribuição de auditorias por STATUS (seção 44-20), filtrada pelo período
 * de CRIAÇÃO — diferente de `central.repository.js#panoramaAuditorias`, que
 * deliberadamente NÃO recorta a fila de agora por período (ver nota no topo
 * daquele arquivo). Aqui a pergunta é outra: "das auditorias que entraram
 * neste período, quantas estão em cada status", não "o que está pendente
 * agora" — por isso todos os status entram, sem a exceção da fila.
 */
export async function distribuicaoStatusAuditorias(filtros, escopo) {
  const parametros = [...escopo.parametros];
  const condicoes = [escopo.sql];
  condicaoPeriodo('a.created_at', filtros, condicoes, parametros);
  condicoesOpcionais(filtros, condicoes, parametros);

  const { rows } = await pool.query(
    `SELECT a.status, COUNT(*) AS total
       FROM auditorias a
       JOIN lojas l ON l.id = a.loja_id
      WHERE ${condicoes.join(' AND ')}
      GROUP BY a.status`,
    parametros,
  );
  return rows;
}

/** Auditorias FINALIZADAS por tipo (seção 44-21), período por encerramento. */
export async function distribuicaoTipoAuditoria(filtros, escopo) {
  const parametros = [...escopo.parametros];
  const condicoes = [`a.status = 'FINALIZADA'`, escopo.sql];
  condicaoPeriodo('a.finalizada_em', filtros, condicoes, parametros);
  condicoesOpcionais(filtros, condicoes, parametros);

  const { rows } = await pool.query(
    `SELECT a.tipo, COUNT(*) AS total
       FROM auditorias a
       JOIN lojas l ON l.id = a.loja_id
      WHERE ${condicoes.join(' AND ')}
      GROUP BY a.tipo`,
    parametros,
  );
  return rows;
}

/** Contagem de itens por classificação — inclui CONFORME (não vem da view, que só guarda divergência). */
export async function distribuicaoClassificacao(filtros, escopo) {
  const parametros = [...escopo.parametros];
  const condicoes = [`a.status = 'FINALIZADA'`, escopo.sql];
  condicaoPeriodo('a.finalizada_em', filtros, condicoes, parametros);
  condicoesOpcionais(filtros, condicoes, parametros);

  const { rows } = await pool.query(
    `SELECT r.classificacao, COUNT(*) AS total
       FROM auditoria_itens_resultado r
       JOIN auditorias a ON a.id = r.auditoria_id
       JOIN lojas l ON l.id = a.loja_id
      WHERE ${condicoes.join(' AND ')}
      GROUP BY r.classificacao`,
    parametros,
  );
  return rows;
}

/**
 * Divergências por categoria do produto (`produtos.categoria`): quantos itens divergentes cada
 * categoria tem e quanto isso soma em valor absoluto a custo. Produto sem categoria agrupa em
 * `categoria = NULL` (a tela chama de "Sem categoria"). Conforme não entra.
 */
export async function distribuicaoCategoria(filtros, escopo) {
  const parametros = [...escopo.parametros];
  const condicoes = [
    `a.status = 'FINALIZADA'`,
    `r.classificacao NOT IN ('CONFORME', 'CONFORME_APOS_RECONTAGEM')`,
    escopo.sql,
  ];
  condicaoPeriodo('a.finalizada_em', filtros, condicoes, parametros);
  condicoesOpcionais(filtros, condicoes, parametros);

  const { rows } = await pool.query(
    `SELECT p.categoria, COUNT(*) AS total, SUM(abs(r.valor_divergencia_custo)) AS valor_absoluto
       FROM auditoria_itens_resultado r
       JOIN auditorias a ON a.id = r.auditoria_id
       JOIN lojas l ON l.id = a.loja_id
       JOIN produtos p ON p.id = r.produto_id
      WHERE ${condicoes.join(' AND ')}
      GROUP BY p.categoria
      ORDER BY total DESC`,
    parametros,
  );
  return rows;
}

/** Contagem de itens por faixa de criticidade. */
export async function distribuicaoCriticidade(filtros, escopo) {
  const parametros = [...escopo.parametros];
  const condicoes = [`a.status = 'FINALIZADA'`, `r.criticidade_codigo IS NOT NULL`, escopo.sql];
  condicaoPeriodo('a.finalizada_em', filtros, condicoes, parametros);
  condicoesOpcionais(filtros, condicoes, parametros);

  const { rows } = await pool.query(
    `SELECT r.criticidade_codigo, r.criticidade_nome, r.criticidade_cor_hex, COUNT(*) AS total
       FROM auditoria_itens_resultado r
       JOIN auditorias a ON a.id = r.auditoria_id
       JOIN lojas l ON l.id = a.loja_id
      WHERE ${condicoes.join(' AND ')}
      GROUP BY r.criticidade_codigo, r.criticidade_nome, r.criticidade_cor_hex, r.criticidade_ordem
      ORDER BY r.criticidade_ordem`,
    parametros,
  );
  return rows;
}

/** Contagem de justificativas aprovadas por motivo de divergência. */
export async function distribuicaoMotivos(filtros, escopo) {
  const parametros = [...escopo.parametros];
  const condicoes = [`a.status = 'FINALIZADA'`, `j.status = 'APROVADA'`, escopo.sql];
  condicaoPeriodo('a.finalizada_em', filtros, condicoes, parametros);
  condicoesOpcionais(filtros, condicoes, parametros);

  const { rows } = await pool.query(
    `SELECT m.codigo, m.nome, m.categoria, COUNT(*) AS total
       FROM auditoria_justificativas j
       JOIN auditoria_itens_resultado r ON r.id = j.item_resultado_id
       JOIN auditorias a ON a.id = r.auditoria_id
       JOIN lojas l ON l.id = a.loja_id
       JOIN motivos_divergencia m ON m.id = j.motivo_id
      WHERE ${condicoes.join(' AND ')}
      GROUP BY m.codigo, m.nome, m.categoria
      ORDER BY total DESC`,
    parametros,
  );
  return rows;
}

const ORDENACOES_LOJA = {
  acuracidade: 'acuracidade_financeira_media DESC NULLS LAST',
  perda: 'divergencia_absoluta_custo DESC',
  conformidade_asc: 'acuracidade_sku_media ASC NULLS LAST',
  conformidade_desc: 'acuracidade_sku_media DESC NULLS LAST',
};

/** Ranking de lojas por acuracidade média (melhor primeiro) ou perda total (maior primeiro, seção 31). */
export async function rankingLojas(filtros, escopo, { ordenar = 'acuracidade', limit = 20 } = {}) {
  const parametros = [...escopo.parametros];
  const condicoes = [`a.status = 'FINALIZADA'`, escopo.sql];
  condicaoPeriodo('a.finalizada_em', filtros, condicoes, parametros);
  condicoesOpcionais(filtros, condicoes, parametros);

  parametros.push(limit);

  const { rows } = await pool.query(
    `SELECT l.id AS loja_id, l.codigo_loja, l.nome_loja, l.estado, l.cidade,
            COUNT(*) AS total_auditorias,
            ${CONFORMIDADE_UNIDADES} AS acuracidade_sku_media,
            AVG(i.acuracidade_financeira_custo) AS acuracidade_financeira_media,
            COALESCE(SUM(i.divergencia_absoluta_custo), 0) AS divergencia_absoluta_custo
       FROM auditoria_indicadores i
       JOIN auditorias a ON a.id = i.auditoria_id
       JOIN lojas l ON l.id = a.loja_id
      WHERE ${condicoes.join(' AND ')}
      GROUP BY l.id, l.codigo_loja, l.nome_loja, l.estado, l.cidade
      ORDER BY ${ORDENACOES_LOJA[ordenar] ?? ORDENACOES_LOJA.acuracidade}
      LIMIT $${parametros.length}`,
    parametros,
  );
  return rows;
}

/**
 * Ranking de produtos (seção 30). `tipo` decide a lente:
 *  - perda/sobra: soma do valor absoluto em R$ (falta+não localizado / sobra)
 *  - falta: frequência de ocorrências de falta+não localizado (não valor —
 *    acha o produto que falha sempre, mesmo com custo unitário baixo)
 *  - reincidencia: em quantas lojas o produto cruzou o limiar de reincidência
 *    da RN-26 dentro da janela configurada
 *  - risco: score composto (seção 29, Fase 8+) — ver scoreRiscoProdutos abaixo
 */
export async function rankingProdutos(filtros, escopo, {
  tipo = 'perda', limit = 20, minOcorrenciasReincidencia = 2, pesosRisco,
} = {}) {
  const parametros = [...escopo.parametros];
  const condicoes = [escopo.sql];
  condicaoPeriodo('finalizada_em', filtros, condicoes, parametros);
  condicoesOpcionais(filtros, condicoes, parametros, COLUNAS_MV);

  const where = condicoes.join(' AND ');

  if (tipo === 'risco') {
    return scoreRiscoProdutos(where, parametros, { limit, pesos: pesosRisco });
  }

  if (tipo === 'reincidencia') {
    parametros.push(minOcorrenciasReincidencia);
    const indiceMinimo = parametros.length;
    parametros.push(limit);

    const { rows } = await pool.query(
      `SELECT p.id AS produto_id, p.codigo_produto, p.descricao,
              COUNT(*) AS total_lojas_reincidentes
         FROM (
           SELECT produto_id, loja_id, COUNT(DISTINCT auditoria_id) AS ocorrencias
             FROM mv_divergencias_confirmadas
            WHERE ${where}
            GROUP BY produto_id, loja_id
           HAVING COUNT(DISTINCT auditoria_id) >= $${indiceMinimo}
         ) reincidentes
         JOIN produtos p ON p.id = reincidentes.produto_id
        GROUP BY p.id, p.codigo_produto, p.descricao
        ORDER BY total_lojas_reincidentes DESC
        LIMIT $${parametros.length}`,
      parametros,
    );
    return rows;
  }

  const classificacoes = tipo === 'sobra' ? ['SOBRA'] : ['FALTA', 'NAO_LOCALIZADO'];
  parametros.push(classificacoes);
  const indiceClassificacoes = parametros.length;
  parametros.push(limit);

  const agregado = tipo === 'falta'
    ? 'COUNT(*)'
    : 'COALESCE(SUM(ABS(valor_divergencia_custo)), 0)';

  const { rows } = await pool.query(
    `SELECT p.id AS produto_id, p.codigo_produto, p.descricao,
            ${agregado} AS valor
       FROM mv_divergencias_confirmadas m
       JOIN produtos p ON p.id = m.produto_id
      WHERE ${where} AND m.classificacao = ANY($${indiceClassificacoes}::text[])
      GROUP BY p.id, p.codigo_produto, p.descricao
      ORDER BY valor DESC
      LIMIT $${parametros.length}`,
    parametros,
  );
  return rows;
}

const PESOS_RISCO_PADRAO = Object.freeze({
  frequencia: 0.4, valor: 0.3, quantidade: 0.2, recencia: 0.1,
});

/**
 * Score de risco do produto (seção 29, Fase 8+) — sem IA, uma soma ponderada
 * de quatro sinais, cada um normalizado por percentil **dentro do próprio
 * recorte da consulta** (rede inteira por padrão; só de uma regional/marca/UF
 * quando o chamador filtra por isso — "normalização por percentil dentro da
 * regional" do desenho original é exatamente o que sobra ao aplicar o filtro
 * antes do `percent_rank()`, não uma segunda dimensão de agrupamento).
 *
 * As quatro dimensões, todas em `mv_divergencias_confirmadas`:
 *  - frequência: quantas vezes o produto teve divergência confirmada
 *  - valor: soma do impacto financeiro absoluto
 *  - quantidade: soma da quantidade divergente absoluta — um sinal
 *    deliberadamente distinto de "valor": um item barato que falta aos
 *    montes é um problema operacional diferente de um item caro que falta
 *    pouco, mesmo com valor em R$ parecido
 *  - recência: quão perto de agora foi a última ocorrência
 *
 * `percent_rank()` (não min-max) de propósito: um único outlier gigante não
 * arrasta os demais produtos para perto de zero, porque a normalização é pela
 * ORDEM dentro do conjunto, não pela distância até o extremo.
 *
 * Consequência que vale documentar, não corrigir: `finalizada_em` é uma
 * coluna da AUDITORIA, uma só data para todo produto que divergiu ali dentro
 * — então é comum vários produtos empatarem em "última ocorrência" (todos os
 * que só divergiram na mesma auditoria). `percent_rank()` empata quem empata
 * no valor, e quando o recorte inteiro empata (ex.: um recorte pequeno, tudo
 * da mesma auditoria), a dimensão de recência degenera para 0 em todo mundo
 * — não "todos têm a pior recência", é "não há comparação possível, e o
 * percentil de quem não pode ser comparado é zero por definição". Com um
 * histórico de meses/vários encerramentos, essa degeneração desaparece
 * sozinha; é um efeito real só em recortes pequenos ou muito recentes.
 */
async function scoreRiscoProdutos(where, parametrosBase, { limit = 20, pesos } = {}) {
  const p = { ...PESOS_RISCO_PADRAO, ...pesos };
  const parametros = [...parametrosBase, p.frequencia, p.valor, p.quantidade, p.recencia, limit];
  const [iFreq, iValor, iQtd, iRec, iLimit] = [
    parametrosBase.length + 1, parametrosBase.length + 2,
    parametrosBase.length + 3, parametrosBase.length + 4, parametrosBase.length + 5,
  ];

  const { rows } = await pool.query(
    `WITH base AS (
       SELECT produto_id,
              COUNT(*)                            AS frequencia,
              SUM(ABS(valor_divergencia_custo))   AS valor,
              SUM(ABS(divergencia_quantidade))    AS quantidade,
              MAX(finalizada_em)                  AS ultima_ocorrencia
         FROM mv_divergencias_confirmadas
        WHERE ${where}
        GROUP BY produto_id
     ), percentis AS (
       SELECT produto_id, ultima_ocorrencia,
              percent_rank() OVER (ORDER BY frequencia)        AS pct_frequencia,
              percent_rank() OVER (ORDER BY valor)              AS pct_valor,
              percent_rank() OVER (ORDER BY quantidade)         AS pct_quantidade,
              -- ASC: quem tem a ocorrência mais RECENTE (maior data) fica
              -- perto de 1 — é o produto que voltou a divergir há pouco.
              percent_rank() OVER (ORDER BY ultima_ocorrencia ASC) AS pct_recencia
         FROM base
     )
     SELECT p.id AS produto_id, p.codigo_produto, p.descricao,
            round((
              pct_frequencia * $${iFreq} + pct_valor * $${iValor}
              + pct_quantidade * $${iQtd} + pct_recencia * $${iRec}
            )::numeric * 100, 1) AS valor
       FROM percentis pe
       JOIN produtos p ON p.id = pe.produto_id
      ORDER BY valor DESC
      LIMIT $${iLimit}`,
    parametros,
  );
  return rows;
}

/**
 * Série temporal de conformidade da REDE (não de uma loja) — a evolução que
 * a tela de Indicadores desenha.
 *
 * Vizinha de `evolucaoLoja` de propósito: uma responde "como esta loja variou
 * de auditoria para auditoria", esta responde "como a rede (ou o recorte
 * filtrado) variou ao longo do tempo". Mesma base congelada, perguntas
 * diferentes — e é por isso que o eixo aqui é o CALENDÁRIO (agrupado por
 * dia/semana/mês) e não a ordem das auditorias.
 *
 * Média ponderada por `total_skus`, mesma razão de `historicoAnual`: uma
 * auditoria dirigida de 300 SKUs não pode pesar igual a uma geral de 40 mil.
 *
 * `granularidade` chega validada pelo schema ('day'|'week'|'month') — nunca
 * texto cru do cliente dentro do `date_trunc`.
 */
export async function evolucaoConformidadeRede(filtros, escopo, { granularidade = 'month' } = {}) {
  const parametros = [...escopo.parametros];
  // `finalizada_em IS NOT NULL`: mesma proteção de `evolucaoDivergenciaFinanceira`
  // acima — uma FINALIZADA sem data de finalização não tem onde cair no
  // eixo do tempo, e sem este filtro `date_trunc(NULL)` produz um ponto
  // extra com `instante: null` na série.
  const condicoes = [`a.status = 'FINALIZADA'`, `a.finalizada_em IS NOT NULL`, escopo.sql];

  condicaoPeriodo('a.finalizada_em', filtros, condicoes, parametros);
  condicoesOpcionais(filtros, condicoes, parametros);

  parametros.push(granularidade);
  const pGrao = `$${parametros.length}`;

  const { rows } = await pool.query(
    `SELECT date_trunc(${pGrao}, a.finalizada_em) AS instante,
            ${CONFORMIDADE_UNIDADES}  AS conformidade,
            -- Série financeira do mesmo gráfico (linha dupla, seção 44-14):
            -- ponderada por valor_teorico_custo, mesmo padrão de historicoAnual
            -- (soma_ponderada/peso_financeiro) — a base da RN-24 não existe em
            -- coluna própria para resomar, então pesa-se pelo valor teórico.
            sum(i.acuracidade_financeira_custo * i.valor_teorico_custo)
              FILTER (WHERE i.acuracidade_financeira_custo IS NOT NULL)
              / NULLIF(sum(i.valor_teorico_custo)
                  FILTER (WHERE i.acuracidade_financeira_custo IS NOT NULL), 0)
                                                  AS conformidade_financeira,
            count(*)                             AS auditorias,
            COALESCE(sum(i.skus_divergentes), 0) AS skus_divergentes
       FROM auditoria_indicadores i
       JOIN auditorias a ON a.id = i.auditoria_id
       JOIN lojas l ON l.id = a.loja_id
      WHERE ${condicoes.join(' AND ')}
      GROUP BY 1
      ORDER BY 1`,
    parametros,
  );
  return rows;
}

/** As auditorias finalizadas de uma loja, da mais recente para a mais antiga: as opções de "a partir de". */
export async function auditoriasFinalizadasDaLoja(lojaId) {
  const { rows } = await pool.query(
    `SELECT a.id AS auditoria_id, a.numero, a.finalizada_em
       FROM auditorias a
       JOIN auditoria_indicadores i ON i.auditoria_id = a.id
      WHERE a.loja_id = $1 AND a.status = 'FINALIZADA' AND a.finalizada_em IS NOT NULL
      ORDER BY a.finalizada_em DESC`,
    [lojaId],
  );
  return rows;
}

/** Série temporal de acuracidade de uma loja — para a linha de tendência (seção 32). */
export async function evolucaoLoja(lojaId, filtros) {
  const parametros = [lojaId];
  const condicoes = [`a.loja_id = $1`, `a.status = 'FINALIZADA'`];
  condicaoPeriodo('a.finalizada_em', filtros, condicoes, parametros);
  if (filtros.auditoriaInicialId) {
    // A auditoria escolhida precisa ser desta loja e estar finalizada; se não for, a subconsulta
    // devolve NULL e a série vem vazia (nunca a de outra loja).
    parametros.push(filtros.auditoriaInicialId);
    condicoes.push(`a.finalizada_em >= (SELECT x.finalizada_em FROM auditorias x
                                         WHERE x.id = $${parametros.length} AND x.loja_id = $1
                                           AND x.status = 'FINALIZADA')`);
  }

  const { rows } = await pool.query(
    `SELECT a.id AS auditoria_id, a.numero, a.finalizada_em,
            i.acuracidade_sku, i.acuracidade_financeira_custo,
            i.divergencia_absoluta_custo
       FROM auditoria_indicadores i
       JOIN auditorias a ON a.id = i.auditoria_id
      WHERE ${condicoes.join(' AND ')}
      ORDER BY a.finalizada_em ASC`,
    parametros,
  );
  return rows;
}

/**
 * Linhas de divergência confirmada em rede, para a exportação (não é
 * ranking, é o detalhe). Ao contrário de `rankingProdutos`, esta consulta
 * junta `mv_divergencias_confirmadas` a `auditorias` e `lojas` para trazer
 * número da auditoria e nome da loja — e as duas têm colunas de mesmo nome
 * (`finalizada_em`, `regional_id`, `marca_id`, `estado`). Por isso o escopo
 * (RN-35) e os filtros aqui usam `m.` explícito, e não o estilo sem prefixo
 * de `rankingProdutos`: sem o prefixo, a query falharia com "column
 * reference is ambiguous", não com o resultado errado — mas mais vale não
 * arriscar.
 */
export async function listarDivergenciasParaExportar(filtros, escopo, { limit = 50_000 } = {}) {
  const parametros = [...escopo.parametros];
  const condicoes = [escopo.sql];
  condicaoPeriodo('m.finalizada_em', filtros, condicoes, parametros);
  condicoesOpcionais(filtros, condicoes, parametros, COLUNAS_MV_M);

  parametros.push(limit);

  const { rows } = await pool.query(
    `SELECT l.codigo_loja, l.nome_loja, a.numero AS auditoria_numero,
            p.codigo_produto, p.descricao AS produto_descricao,
            m.classificacao, m.criticidade_codigo,
            m.valor_divergencia_custo, m.valor_divergencia_venda, m.finalizada_em
       FROM mv_divergencias_confirmadas m
       JOIN auditorias a ON a.id = m.auditoria_id
       JOIN lojas l ON l.id = m.loja_id
       JOIN produtos p ON p.id = m.produto_id
      WHERE ${condicoes.join(' AND ')}
      ORDER BY m.finalizada_em DESC
      LIMIT $${parametros.length}`,
    parametros,
  );
  return rows;
}

// ---------------------------------------------------------------------------
// Histórico de conformidade por loja (seção 32-B)
// ---------------------------------------------------------------------------

/**
 * Monta as condições comuns às três consultas do histórico.
 *
 * O recorte é sempre "auditorias FINALIZADAS desta loja": só elas têm
 * indicador congelado (RN-31), e é por isso que não existe filtro de status
 * aqui — um filtro cujo único valor útil é `FINALIZADA` seria decorativo.
 *
 * O escopo (RN-35) NÃO entra nestas queries: quem pode ver a loja já foi
 * decidido antes, no service, por `podeAcessarLoja`. Repetir o filtro aqui
 * daria a impressão de duas camadas de defesa onde há uma só — e uma
 * verificação que parece existir mas não decide nada é pior que nenhuma.
 */
function condicoesHistorico(lojaId, filtros) {
  const parametros = [lojaId];
  const condicoes = ['a.loja_id = $1', `a.status = 'FINALIZADA'`];

  if (filtros.anoInicio) {
    parametros.push(filtros.anoInicio);
    condicoes.push(`EXTRACT(YEAR FROM a.finalizada_em) >= $${parametros.length}`);
  }
  if (filtros.anoFim) {
    parametros.push(filtros.anoFim);
    condicoes.push(`EXTRACT(YEAR FROM a.finalizada_em) <= $${parametros.length}`);
  }
  if (filtros.tipo) {
    parametros.push(filtros.tipo);
    condicoes.push(`a.tipo = $${parametros.length}`);
  }

  return { condicoes, parametros };
}

/**
 * Conformidade agregada por ANO.
 *
 * Os contadores são somados e divididos só no fim (a conta acontece no
 * service) — média de percentuais faria uma auditoria dirigida de 300 SKUs
 * pesar igual a uma geral de 40 mil no indicador anual da loja.
 *
 * A acuracidade FINANCEIRA é diferente: vem como média ponderada dos valores
 * já congelados, porque a base da RN-24 (que inclui o valor dos itens
 * inesperados) não existe em coluna própria para ser resomada. Por isso as
 * duas somas separadas — `soma_ponderada` e `peso_financeiro` — em vez de um
 * AVG() simples, que ignoraria o tamanho de cada auditoria.
 */
export async function historicoAnual(lojaId, filtros) {
  const { condicoes, parametros } = condicoesHistorico(lojaId, filtros);

  const { rows } = await pool.query(
    `SELECT EXTRACT(YEAR FROM a.finalizada_em)::int              AS ano,
            COUNT(*)::int                                        AS total_auditorias,
            COALESCE(SUM(i.total_skus), 0)::bigint               AS total_skus,
            -- Sem COALESCE: sem base gravada (auditoria antiga) o contrato é null, nunca 0.
            SUM(i.unidades_corretas)                             AS unidades_corretas,
            SUM(i.unidades_base)                                 AS unidades_base,
            -- RN-23: conformidade em UNIDADES; soma e peso, para a mesma média ponderada pela
            -- base que a Central usa (a divisão acontece no service).
            ${somaConformidadeSql('i')}             AS soma_conformidade,
            COALESCE(SUM(i.skus_divergentes), 0)::bigint         AS skus_divergentes,
            COALESCE(SUM(i.skus_falta), 0)::bigint               AS skus_falta,
            COALESCE(SUM(i.skus_sobra), 0)::bigint               AS skus_sobra,
            COALESCE(SUM(i.skus_nao_localizados), 0)::bigint     AS skus_nao_localizados,
            COALESCE(SUM(i.divergencia_absoluta_custo), 0)       AS divergencia_absoluta_custo,
            COALESCE(SUM(i.valor_teorico_custo), 0)              AS valor_teorico_custo,
            SUM(i.acuracidade_financeira_custo * i.valor_teorico_custo)
              FILTER (WHERE i.acuracidade_financeira_custo IS NOT NULL)  AS soma_ponderada,
            SUM(i.valor_teorico_custo)
              FILTER (WHERE i.acuracidade_financeira_custo IS NOT NULL)  AS peso_financeiro,
            bool_or(i.acuracidade_custo_anomala)                 AS tem_anomalia
       FROM auditoria_indicadores i
       JOIN auditorias a ON a.id = i.auditoria_id
      WHERE ${condicoes.join(' AND ')}
      GROUP BY 1
      ORDER BY 1`,
    parametros,
  );
  return rows;
}

/**
 * Conformidade por ANO e CATEGORIA DE PRODUTO.
 *
 * Categoria aqui é `produtos.categoria` — a única dimensão de categoria que
 * este sistema tem de verdade (a mesma que recorta a auditoria cíclica e
 * alimenta `GET /produtos/categorias`).
 *
 * A linha com `categoria IS NULL` é devolvida junto, de propósito: é ela que
 * permite ao service dizer que fração do estoque auditado sequer tem
 * categoria cadastrada. Sem esse número, um gráfico montado sobre 0,02% dos
 * itens pareceria representar a loja inteira.
 *
 * Uma varredura só, agregando no banco — nunca item a item na aplicação.
 */
export async function historicoCategorias(lojaId, filtros) {
  const { condicoes, parametros } = condicoesHistorico(lojaId, filtros);

  if (filtros.categoria) {
    parametros.push(filtros.categoria);
    condicoes.push(`p.categoria = $${parametros.length}`);
  }

  const { rows } = await pool.query(
    `SELECT EXTRACT(YEAR FROM a.finalizada_em)::int      AS ano,
            p.categoria,
            COUNT(*)::bigint                             AS total_itens,
            -- RN-23: unidades certas (menor entre contado e saldo) e envolvidas (maior), por item.
            COALESCE(SUM(LEAST(COALESCE(r.quantidade_final, 0),
                               COALESCE(r.quantidade_teorica_ajustada, 0))), 0) AS unidades_corretas,
            COALESCE(SUM(GREATEST(COALESCE(r.quantidade_final, 0),
                                  COALESCE(r.quantidade_teorica_ajustada, 0))), 0) AS unidades_base,
            COALESCE(SUM(ABS(r.valor_divergencia_custo)), 0) AS divergencia_absoluta_custo
       FROM auditoria_itens_resultado r
       JOIN auditorias a ON a.id = r.auditoria_id
       JOIN produtos p ON p.id = r.produto_id
      WHERE ${condicoes.join(' AND ')}
      GROUP BY 1, 2
      ORDER BY 1, 2`,
    parametros,
  );
  return rows;
}

/**
 * As auditorias de cada ano — o detalhamento ao clicar num ponto do gráfico.
 *
 * Vem na mesma resposta do histórico, não num endpoint separado: é uma lista
 * por loja (dezenas de linhas, não milhares) e trazê-la junto evita uma
 * segunda ida ao servidor a cada ano que o usuário abrir.
 */
export async function auditoriasDoHistorico(lojaId, filtros) {
  const { condicoes, parametros } = condicoesHistorico(lojaId, filtros);

  const { rows } = await pool.query(
    `SELECT EXTRACT(YEAR FROM a.finalizada_em)::int AS ano,
            a.id AS auditoria_id, a.numero, a.tipo, a.finalizada_em,
            i.total_skus, i.skus_divergentes, i.unidades_corretas, i.unidades_base,
            i.acuracidade_sku, i.acuracidade_financeira_custo,
            i.divergencia_absoluta_custo
       FROM auditoria_indicadores i
       JOIN auditorias a ON a.id = i.auditoria_id
      WHERE ${condicoes.join(' AND ')}
      ORDER BY a.finalizada_em DESC`,
    parametros,
  );
  return rows;
}

/** Anos e tipos que a loja realmente possui — alimenta os selects do filtro. */
export async function periodosDisponiveis(lojaId) {
  const { rows } = await pool.query(
    `SELECT DISTINCT EXTRACT(YEAR FROM a.finalizada_em)::int AS ano, a.tipo
       FROM auditorias a
      WHERE a.loja_id = $1 AND a.status = 'FINALIZADA'
      ORDER BY 1 DESC`,
    [lojaId],
  );
  return rows;
}

export default {
  atualizarDivergenciasConfirmadas,
  dashboardExecutivo,
  conformidadePorRegional,
  conformidadePorMarca,
  conformidadePorUf,
  evolucaoDivergenciaFinanceira,
  distribuicaoStatusAuditorias,
  distribuicaoTipoAuditoria,
  distribuicaoClassificacao,
  distribuicaoCategoria,
  distribuicaoCriticidade,
  distribuicaoMotivos,
  rankingLojas,
  rankingProdutos,
  evolucaoConformidadeRede,
  evolucaoLoja,
  auditoriasFinalizadasDaLoja,
  listarDivergenciasParaExportar,
  historicoAnual,
  historicoCategorias,
  auditoriasDoHistorico,
  periodosDisponiveis,
};
