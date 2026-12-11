import { pool } from '../config/database.js';
import { conformidadeUnidadesSql } from './base/conformidadeSql.js';

/**
 * Consultas EXCLUSIVAS da Central de Auditoria.
 *
 * A Central é a visão executiva: o que ela precisa e mais ninguém precisa
 * mora aqui. Tudo o que também alimenta uma tela própria vive no repositório
 * daquele módulo, e a Central chama de lá:
 *
 *   · não conformidades, causas e reincidência → `naoConformidade.repository`
 *   · evolução da conformidade no tempo         → `painelIndicadores.repository`
 *   · atividade recente                          → já era a trilha (`auditLog.repository`),
 *     exposta pela tela "Auditoria do Sistema" — a Central não a repete
 *
 * Sobrou o que é só dela: o funil de auditorias com SLA, a conformidade do
 * período contra o anterior, e o retrato por loja que alimenta o índice de
 * saúde (RN-40).
 *
 * Duas convenções que valem para o arquivo inteiro:
 *
 * 1. **Período vs. situação atual.** O filtro de período recorta o que é
 *    DATADO (auditorias concluídas, conformidade). NUNCA recorta os
 *    contadores de fila — "em andamento", "atrasadas", "críticas" são a
 *    verdade de AGORA. Filtrar a fila por período produziria "0 auditorias
 *    atrasadas" só porque o usuário escolheu "hoje", que é exatamente o
 *    número que um cockpit não pode errar.
 *
 * 2. **Comparação com o período anterior** vem na MESMA varredura, por
 *    `FILTER`, e não numa segunda consulta: são as mesmas linhas, e duas
 *    idas ao banco poderiam pegar estados diferentes no meio de um
 *    encerramento.
 *
 * `escopo` é o fragmento `{ sql, parametros }` de
 * `permissaoService.filtroEscopoSql` montado com `proximoIndice: 1` — os
 * parâmetros dele abrem a lista, e as condições seguintes continuam a
 * numeração (RN-35 vive na query, nunca em memória depois).
 */

const ABERTA = `a.status NOT IN ('FINALIZADA', 'CANCELADA')`;
const DIVERGENTE = `r.classificacao NOT IN ('CONFORME', 'CONFORME_APOS_RECONTAGEM')`;
const TRATATIVA_ABERTA = `r.status_tratativa IN ('PENDENTE', 'JUSTIFICADA', 'REPROVADA')`;

// ---------------------------------------------------------------------------
// Montagem de condições
// ---------------------------------------------------------------------------

/**
 * Acumulador de WHERE com numeração de placeholder correta.
 *
 * Existe em vez do `Filtros` de `base/paginacao.js` porque aqui o fragmento
 * de escopo já chega com parâmetros posicionados (`$1`, `$2`…) — a numeração
 * precisa continuar de onde ele parou, e não recomeçar.
 */
function contexto(escopo) {
  return { condicoes: [escopo.sql], parametros: [...escopo.parametros] };
}

function onde(ctx, template, ...valores) {
  const sql = template.replace(/\?/g, () => {
    ctx.parametros.push(valores.shift());
    return `$${ctx.parametros.length}`;
  });
  ctx.condicoes.push(sql);
}

function param(ctx, valor) {
  ctx.parametros.push(valor);
  return `$${ctx.parametros.length}`;
}

/**
 * Filtros que recortam QUAIS auditorias entram — nunca o período, que é
 * aplicado por `FILTER` dentro de cada agregação (ver nota do topo).
 *
 * `auditor_id` vira um EXISTS sobre `auditoria_participantes`, exatamente
 * como `auditoriaRepo.listar` já faz: é o mesmo vínculo real, não uma
 * segunda noção de "auditoria do fulano".
 */
function filtrosDeAuditoria(ctx, f) {
  if (f.lojaId) onde(ctx, 'a.loja_id = ?::bigint', f.lojaId);
  if (f.regionalId) onde(ctx, 'l.regional_id = ?::bigint', f.regionalId);
  if (f.marcaId) onde(ctx, 'l.marca_id = ?::bigint', f.marcaId);
  if (f.uf) onde(ctx, 'l.estado = ?', String(f.uf).toUpperCase());
  if (f.status?.length) onde(ctx, 'a.status = ANY(?::text[])', f.status);
  if (f.auditorId) {
    onde(
      ctx,
      `EXISTS (SELECT 1 FROM auditoria_participantes ap
                WHERE ap.auditoria_id = a.id AND ap.usuario_id = ?::bigint AND ap.ativo)`,
      f.auditorId,
    );
  }
}

const JOIN_LOJA = `
       JOIN lojas l ON l.id = a.loja_id
       LEFT JOIN regionais rg ON rg.id = l.regional_id`;

/**
 * O dia de calendário de um limite de período, em UTC.
 *
 * `services/calculo/periodo.js` monta a janela como dia INTEIRO EM UTC
 * (`setUTCHours(0,0,0,0)`), mas a sessão do Postgres roda em
 * `America/Sao_Paulo` — e `timestamptz::date` converte usando o fuso da
 * SESSÃO. O resultado era um deslocamento de um dia: "hoje" começava às
 * 00:00 UTC, que em -03 ainda é ONTEM, e a comparação com `data_prevista`
 * (coluna DATE, sem fuso) puxava para dentro da janela auditorias previstas
 * para o dia anterior. Achado por teste, não em revisão de código.
 *
 * `AT TIME ZONE 'UTC'` antes do cast fixa a leitura no mesmo fuso em que a
 * janela foi construída, e o número deixa de depender da configuração do
 * servidor.
 */
const diaUTC = (limite) => `(${limite} AT TIME ZONE 'UTC')::date`;

/**
 * `date_trunc` no MESMO fuso da janela, devolvendo timestamptz.
 *
 * Mesma armadilha de `diaUTC`, agora na grade do gráfico: truncar em
 * -03 fazia a janela de 7 dias produzir 8 baldes, porque o primeiro instante
 * (00:00 UTC) cai no dia anterior em horário local. Ida e volta por UTC
 * mantém o tipo `timestamptz` — o driver continua devolvendo `Date`, e a
 * tela formata em UTC.
 */
const truncUTC = (grao, expressao) =>
  `(date_trunc(${grao}, ${expressao} AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`;

/**
 * As condições sobre a tabela LOJAS sozinha — o universo do usuário, não o
 * das auditorias dele.
 *
 * Só a cobertura precisa disto: todo o resto da Central parte de auditorias, e
 * uma loja sem auditoria nenhuma simplesmente não tem número. A cobertura é a
 * exceção porque a loja que nunca foi auditada é exatamente a que o indicador
 * existe para revelar.
 *
 * `escopoLojas` é uma função `(proximoIndice) => { sql, parametros }` montada
 * com `colunaLoja: 'l.id'` — as colunas aqui são as da própria loja, não as de
 * `auditorias a JOIN lojas l`.
 */
function condicoesDeLoja(ctx, f, escopoLojas) {
  const fragmento = escopoLojas(ctx.parametros.length + 1);
  ctx.parametros.push(...fragmento.parametros);

  // Só loja ATIVA e não excluída: uma loja encerrada ou em implantação não
  // deveria ter auditoria, e contá-la no denominador faria a cobertura cair
  // por um motivo que não é operacional.
  const condicoes = [fragmento.sql, `l.status = 'ATIVA'`, 'l.deleted_at IS NULL'];
  const restringir = (template, valor) => {
    ctx.parametros.push(valor);
    condicoes.push(template.replace('?', `$${ctx.parametros.length}`));
  };

  // Os MESMOS recortes que a tela aplicou às auditorias — sem eles, filtrar
  // por uma regional mostraria "2 de 40" contra a rede inteira.
  if (f.lojaId) restringir('l.id = ?::bigint', f.lojaId);
  if (f.regionalId) restringir('l.regional_id = ?::bigint', f.regionalId);
  if (f.marcaId) restringir('l.marca_id = ?::bigint', f.marcaId);
  if (f.uf) restringir('l.estado = ?', String(f.uf).toUpperCase());

  return condicoes.join(' AND ');
}

// ---------------------------------------------------------------------------
// 1. Panorama das auditorias (funil + SLA)
// ---------------------------------------------------------------------------

/**
 * Contadores do funil, do período e do SLA, numa varredura só.
 *
 * **Cumprimento de prazo (RN-39).** Uma auditoria cumpriu o prazo quando a
 * CONTAGEM começou até a data prevista (`iniciada_em::date <= data_prevista`)
 * — não quando terminou. É a mesma leitura que a notificação
 * `AGENDADA_VENCIDA` já usa, para não existirem duas definições de atraso.
 *
 * **Atraso tem duas leituras, ambas devolvidas de propósito.** `atrasadas` é
 * a fila de agora (o número que exige ação hoje). `venceram_no_periodo` é
 * quantas venceram DENTRO da janela escolhida — a única das duas comparável
 * com o período anterior, porque a fila de um mês atrás não é reconstruível
 * a partir do estado atual do banco.
 */
export async function panoramaAuditorias(f, escopo, { diasAlerta = 3 } = {}) {
  const ctx = contexto(escopo);
  filtrosDeAuditoria(ctx, f);

  const pInicio = param(ctx, f.periodoInicio);
  const pFim = param(ctx, f.periodoFim);
  const aInicio = param(ctx, f.anteriorInicio);
  const aFim = param(ctx, f.anteriorFim);
  const pAlerta = param(ctx, diasAlerta);

  const noPeriodo = `a.finalizada_em BETWEEN ${pInicio} AND ${pFim}`;
  const noAnterior = `a.finalizada_em BETWEEN ${aInicio} AND ${aFim}`;
  const previstaNoPeriodo = `a.data_prevista BETWEEN ${diaUTC(pInicio)} AND ${diaUTC(pFim)}`;
  const previstaNoAnterior = `a.data_prevista BETWEEN ${diaUTC(aInicio)} AND ${diaUTC(aFim)}`;
  const naoIniciouAtempo = `(a.iniciada_em IS NULL OR a.iniciada_em::date > a.data_prevista)`;

  const criadasNoPeriodo = `a.created_at BETWEEN ${pInicio} AND ${pFim}`;
  const criadasNoAnterior = `a.created_at BETWEEN ${aInicio} AND ${aFim}`;

  const { rows } = await pool.query(
    `SELECT
       count(*) FILTER (WHERE ${ABERTA})                              AS em_andamento,
       count(*) FILTER (WHERE a.status = 'RASCUNHO')                  AS rascunhos,
       count(*) FILTER (WHERE a.status IN ('EM_CONTAGEM','EM_RECONTAGEM')) AS em_contagem,
       count(*) FILTER (WHERE a.status IN ('EM_ANALISE','AGUARDANDO_JUSTIFICATIVA','AGUARDANDO_APROVACAO'))
                                                                       AS em_tratativa,
       -- "Pendente" é a auditoria que existe mas ainda NÃO começou a contar
       -- (RASCUNHO/AGENDADA/PREPARANDO). É um subconjunto de "em andamento",
       -- não uma quarta categoria paralela: o gráfico de status soma
       -- pendentes + em contagem + em tratativa e fecha com em_andamento.
       count(*) FILTER (WHERE a.status IN ('RASCUNHO','AGENDADA','PREPARANDO')) AS pendentes,
       count(*) FILTER (WHERE a.status = 'FINALIZADA' AND ${noPeriodo}) AS concluidas,
       count(*) FILTER (WHERE a.status = 'FINALIZADA' AND ${noAnterior}) AS concluidas_anterior,
       count(*) FILTER (WHERE a.status = 'CANCELADA' AND a.cancelada_em BETWEEN ${pInicio} AND ${pFim})
                                                                       AS canceladas,

       -- "Total de auditorias" do cartão-manchete: quantas ENTRARAM no
       -- período (data de criação), com o período anterior ao lado. É a única
       -- leitura de "total" que comporta comparação — total_escopo abaixo é
       -- o acumulado histórico, que não varia com a janela e por isso entra
       -- como contexto do cartão, nunca como o número que se compara.
       count(*) FILTER (WHERE ${criadasNoPeriodo})                     AS criadas,
       count(*) FILTER (WHERE ${criadasNoAnterior})                    AS criadas_anterior,
       count(*)                                                        AS total_escopo,

       -- Planejadas × realizadas (seção 3 do pedido): das que estavam
       -- PREVISTAS para o período, quantas de fato saíram do papel. Mesma
       -- leitura de prazo da RN-39 — "realizou" é ter iniciado a contagem.
       count(*) FILTER (WHERE ${previstaNoPeriodo})                    AS planejadas,
       count(*) FILTER (WHERE ${previstaNoPeriodo} AND a.iniciada_em IS NOT NULL) AS realizadas,

       -- As MESMAS planejadas, pela situação de AGORA — o donut "Execução do
       -- Plano". Cinco grupos mutuamente exclusivos que somam \`planejadas\`,
       -- para o centro do donut bater com o "de N" do KPI de cumprimento.
       -- "Atrasada" aqui é a planejada que ainda nem começou e já venceu.
       count(*) FILTER (WHERE ${previstaNoPeriodo} AND a.status = 'FINALIZADA') AS plano_concluidas,
       count(*) FILTER (WHERE ${previstaNoPeriodo} AND a.status = 'CANCELADA')  AS plano_canceladas,
       count(*) FILTER (WHERE ${previstaNoPeriodo} AND ${ABERTA}
                          AND a.iniciada_em IS NOT NULL)                AS plano_em_andamento,
       count(*) FILTER (WHERE ${previstaNoPeriodo} AND ${ABERTA} AND a.iniciada_em IS NULL
                          AND a.data_prevista < CURRENT_DATE)           AS plano_atrasadas,
       count(*) FILTER (WHERE ${previstaNoPeriodo} AND ${ABERTA} AND a.iniciada_em IS NULL
                          AND a.data_prevista >= CURRENT_DATE)          AS plano_a_iniciar,

       count(*) FILTER (WHERE ${ABERTA} AND a.data_prevista < CURRENT_DATE) AS atrasadas,
       count(*) FILTER (
         WHERE ${ABERTA}
           AND a.data_prevista >= CURRENT_DATE
           AND a.data_prevista <= CURRENT_DATE + ${pAlerta}::int
       )                                                               AS proximas_do_prazo,
       count(*) FILTER (WHERE ${previstaNoPeriodo} AND ${naoIniciouAtempo}) AS venceram_no_periodo,
       count(*) FILTER (WHERE ${previstaNoAnterior} AND ${naoIniciouAtempo}) AS venceram_anterior,

       -- "Crítica" é auditoria ABERTA com ao menos uma divergência de
       -- criticidade CRITICA ainda sem tratativa concluída. Não é um status
       -- novo: é a leitura de risco sobre o que a apuração já classificou.
       count(*) FILTER (
         WHERE ${ABERTA} AND EXISTS (
           SELECT 1 FROM auditoria_itens_resultado r
            WHERE r.auditoria_id = a.id
              AND r.criticidade_codigo = 'CRITICA'
              AND ${DIVERGENTE}
              AND r.status_tratativa <> 'APROVADA'
         )
       )                                                               AS criticas,

       count(*) FILTER (WHERE a.status = 'FINALIZADA' AND ${noPeriodo}
                          AND a.iniciada_em IS NOT NULL
                          AND a.iniciada_em::date <= a.data_prevista)   AS concluidas_no_prazo,
       count(*) FILTER (WHERE a.status = 'FINALIZADA' AND ${noPeriodo}
                          AND a.iniciada_em IS NOT NULL)                AS concluidas_com_inicio,

       -- "Quantas auditorias apresentaram divergência" — contagem de
       -- AUDITORIAS, não de itens divergentes (esse número é o total das não
       -- conformidades, que já vem do módulo delas). São perguntas
       -- diferentes: 400 divergências podem estar em duas auditorias.
       count(*) FILTER (
         WHERE a.status = 'FINALIZADA' AND ${noPeriodo} AND EXISTS (
           SELECT 1 FROM auditoria_itens_resultado r
            WHERE r.auditoria_id = a.id AND ${DIVERGENTE}
         )
       )                                                                AS com_divergencia,
       -- "Quanto tempo leva para auditar uma loja": horas de TRABALHO, não o
       -- calendário entre abrir e fechar. Uma auditoria que ficou parada 40
       -- dias e foi contada em 2 horas custou 2 horas. A fonte é a jornada
       -- (auditoria_jornada_sessoes.segundos_ativo, pausas e inatividade já
       -- descontadas), SOMADA entre os auditores: três pessoas contando 1 h
       -- cada é uma loja que custou 3 h de equipe. Auditoria sem tempo ativo
       -- medido fica FORA da média — entrar como zero diria que foi instantânea.
       avg(jt.segundos_ativo)
         FILTER (WHERE a.status = 'FINALIZADA' AND ${noPeriodo} AND jt.segundos_ativo > 0)
                                                                        AS segundos_ativo_medio,
       avg(jt.segundos_ativo)
         FILTER (WHERE a.status = 'FINALIZADA' AND ${noAnterior} AND jt.segundos_ativo > 0)
                                                                        AS segundos_ativo_medio_anterior,
       count(*) FILTER (WHERE a.status = 'FINALIZADA' AND ${noPeriodo} AND jt.segundos_ativo > 0)
                                                                        AS concluidas_com_tempo
     FROM auditorias a
     ${JOIN_LOJA}
     -- Uma linha por auditoria: não multiplica os count(*) acima.
     LEFT JOIN (
       SELECT auditoria_id, sum(segundos_ativo) AS segundos_ativo
         FROM auditoria_jornada_sessoes
        GROUP BY auditoria_id
     ) jt ON jt.auditoria_id = a.id
     WHERE ${ctx.condicoes.join(' AND ')}`,
    ctx.parametros,
  );
  return rows[0];
}

// ---------------------------------------------------------------------------
// 2. Conformidade — período atual e anterior
// ---------------------------------------------------------------------------

/**
 * Conformidade é a acuracidade de SKU das auditorias FINALIZADAS — o mesmo
 * vocabulário que `historicoConformidadeService` já usa, para a Central não
 * inventar um segundo significado da palavra.
 *
 * Média PONDERADA por `unidades_base` (as unidades que a auditoria envolveu), não média de
 * percentuais: uma auditoria dirigida de 300 SKUs não pode pesar igual a uma geral de 40 mil (mesma
 * razão registrada em `painelIndicadores.historicoAnual`).
 */
export async function conformidade(f, escopo) {
  const ctx = contexto(escopo);
  filtrosDeAuditoria(ctx, f);
  onde(ctx, `a.status = 'FINALIZADA'`);

  const pInicio = param(ctx, f.periodoInicio);
  const pFim = param(ctx, f.periodoFim);
  const aInicio = param(ctx, f.anteriorInicio);
  const aFim = param(ctx, f.anteriorFim);

  const atual = `a.finalizada_em BETWEEN ${pInicio} AND ${pFim}`;
  const anterior = `a.finalizada_em BETWEEN ${aInicio} AND ${aFim}`;

  // O BETWEEN largo evita varrer o histórico inteiro só para descartá-lo nos
  // FILTER — o índice por `finalizada_em` continua servindo.
  ctx.condicoes.push(`a.finalizada_em BETWEEN ${aInicio} AND ${pFim}`);

  const { rows } = await pool.query(
    `SELECT
       ${conformidadeUnidadesSql('i', atual)}        AS conformidade,
       ${conformidadeUnidadesSql('i', anterior)}     AS conformidade_anterior,
       COALESCE(sum(i.total_skus) FILTER (WHERE ${atual}), 0)          AS total_skus,
       COALESCE(sum(i.unidades_base) FILTER (WHERE ${atual}), 0)       AS unidades_base,
       COALESCE(sum(i.skus_divergentes) FILTER (WHERE ${atual}), 0)    AS skus_divergentes,
       count(*) FILTER (WHERE ${atual})                                AS auditorias
     FROM auditoria_indicadores i
     JOIN auditorias a ON a.id = i.auditoria_id
     ${JOIN_LOJA}
     WHERE ${ctx.condicoes.join(' AND ')}`,
    ctx.parametros,
  );
  return rows[0];
}

// ---------------------------------------------------------------------------
// 3. Retrato por loja — insumo do índice de saúde (RN-40)
// ---------------------------------------------------------------------------

/**
 * Uma linha por loja com TODAS as dimensões que o índice de saúde consome
 * (`services/central/saudeLoja.js`) — conformidade atual e anterior, fila de
 * auditorias, atraso, tratativa e gravidade das não conformidades.
 *
 * A Central usa isto para CONTAR quantas lojas estão saudáveis, em atenção ou
 * críticas, e para achar as maiores quedas e melhorias. A gestão da loja em
 * si (cadastro, histórico, auditorias da loja) continua em `/lojas` — esta
 * consulta não existe para desenhar uma segunda tela de lojas.
 *
 * Grão de auditoria com `LEFT JOIN LATERAL` para os contadores de item: sem
 * ele, juntar `auditoria_itens_resultado` direto multiplicaria cada auditoria
 * por milhares de itens e todo `count(DISTINCT a.id)` viraria uma varredura
 * desnecessária. O LATERAL é indexado por `auditoria_id` (índices
 * `resultado_classificacao_idx`/`resultado_tratativa_idx`).
 */
export async function saudeLojas(f, escopo, { limit = 500 } = {}) {
  const ctx = contexto(escopo);
  filtrosDeAuditoria(ctx, f);

  const pInicio = param(ctx, f.periodoInicio);
  const pFim = param(ctx, f.periodoFim);
  const aInicio = param(ctx, f.anteriorInicio);
  const aFim = param(ctx, f.anteriorFim);
  const pLimit = param(ctx, limit);

  const atual = `a.status = 'FINALIZADA' AND a.finalizada_em BETWEEN ${pInicio} AND ${pFim}`;
  const anterior = `a.status = 'FINALIZADA' AND a.finalizada_em BETWEEN ${aInicio} AND ${aFim}`;

  const { rows } = await pool.query(
    `SELECT l.id AS loja_id, l.codigo_loja, l.nome_loja, l.estado, l.cidade,
            l.regional_id, rg.nome AS regional_nome,

            ${conformidadeUnidadesSql('i', atual)}     AS conformidade,
            ${conformidadeUnidadesSql('i', anterior)}  AS conformidade_anterior,

            count(*) FILTER (WHERE ${atual})                             AS auditorias,
            count(*) FILTER (WHERE ${anterior})                          AS auditorias_anterior,
            count(*) FILTER (WHERE ${ABERTA})                            AS auditorias_abertas,
            count(*) FILTER (WHERE ${ABERTA} AND a.data_prevista < CURRENT_DATE) AS auditorias_atrasadas,
            count(*) FILTER (WHERE ${atual}
                               AND a.iniciada_em IS NOT NULL
                               AND a.iniciada_em::date <= a.data_prevista) AS concluidas_no_prazo,
            count(*) FILTER (WHERE ${atual} AND a.iniciada_em IS NOT NULL) AS concluidas_com_inicio,

            COALESCE(sum(it.nc_total) FILTER (WHERE ${atual}), 0)        AS nao_conformidades,
            COALESCE(sum(it.nc_graves) FILTER (WHERE ${atual}), 0)       AS nao_conformidades_graves,
            COALESCE(sum(it.tratativas_abertas) FILTER (WHERE ${ABERTA}), 0) AS tratativas_abertas,
            COALESCE(sum(it.tratativas_total) FILTER (WHERE ${ABERTA}), 0)   AS tratativas_total,
            COALESCE(sum(ABS(i.divergencia_absoluta_custo)) FILTER (WHERE ${atual}), 0)
                                                                          AS divergencia_absoluta_custo
       FROM auditorias a
       ${JOIN_LOJA}
       LEFT JOIN auditoria_indicadores i ON i.auditoria_id = a.id
       LEFT JOIN LATERAL (
         SELECT count(*) FILTER (WHERE ${DIVERGENTE})                            AS nc_total,
                count(*) FILTER (WHERE ${DIVERGENTE}
                                   AND r.criticidade_codigo IN ('ALTA','CRITICA')) AS nc_graves,
                count(*) FILTER (WHERE ${TRATATIVA_ABERTA})                      AS tratativas_abertas,
                count(*) FILTER (WHERE r.status_tratativa <> 'NAO_APLICAVEL')    AS tratativas_total
           FROM auditoria_itens_resultado r
          WHERE r.auditoria_id = a.id
       ) it ON TRUE
      WHERE ${ctx.condicoes.join(' AND ')}
        AND (${ABERTA} OR a.finalizada_em BETWEEN ${aInicio} AND ${pFim})
      GROUP BY l.id, l.codigo_loja, l.nome_loja, l.estado, l.cidade, l.regional_id, rg.nome
      ORDER BY l.nome_loja
      LIMIT ${pLimit}`,
    ctx.parametros,
  );
  return rows;
}

// ---------------------------------------------------------------------------
// 4. Série temporal — o gráfico de evolução da Central
// ---------------------------------------------------------------------------

/**
 * Auditorias e conformidade bucketizadas pelo período, numa consulta só.
 *
 * **Por que existe, se `painelIndicadores.evolucaoConformidadeRede` já
 * bucketiza?** Porque respondem perguntas diferentes e a duplicação seria
 * justamente juntar as duas: aquela é a série de CONFORMIDADE (a análise, que
 * é dos Indicadores, com reta de regressão e tudo mais); esta é a série de
 * OPERAÇÃO — quantas auditorias entraram e quantas saíram em cada dia/semana/
 * mês — que é o que a Central precisa para dizer se o ritmo está subindo ou
 * caindo. A conformidade vem junto porque sai da MESMA varredura (as linhas já
 * estão na mão), não porque a Central queira ser o painel de indicadores.
 *
 * **A grade vem do `generate_series`, não das linhas.** Um dia sem auditoria
 * nenhuma precisa aparecer como zero: sem a grade, o gráfico "pularia" o
 * buraco e mostraria uma reta ascendente onde houve uma parada de três dias.
 *
 * `granularidade` é derivada da janela no service ('day'|'week'|'month'),
 * nunca texto do cliente dentro do `date_trunc`.
 */
export async function serieTemporal(f, escopo, { granularidade = 'day' } = {}) {
  const ctx = contexto(escopo);
  filtrosDeAuditoria(ctx, f);

  const pInicio = param(ctx, f.periodoInicio);
  const pFim = param(ctx, f.periodoFim);
  const pGrao = param(ctx, granularidade);
  // Criticidade recorta só os ITENS (como em `ncRepo.resumo`), nunca quais
  // auditorias entram — a conformidade do ponto continua sendo da auditoria.
  const filtroCriticidade = f.criticidade
    ? `AND r.criticidade_codigo = ${param(ctx, f.criticidade)}`
    : '';
  const condicoes = ctx.condicoes.join(' AND ');

  const { rows } = await pool.query(
    `WITH base AS (
       SELECT a.id, a.status, a.created_at, a.finalizada_em,
              i.acuracidade_sku, i.total_skus, i.unidades_base, i.skus_divergentes,
              it.nc_total, it.nc_criticas, it.faltas_custo, it.sobras_custo
         FROM auditorias a
         ${JOIN_LOJA}
         LEFT JOIN auditoria_indicadores i ON i.auditoria_id = a.id
         -- Itens divergentes no MESMO grão de \`ncRepo.resumo\` (contagem de
         -- item, custo com sinal: negativo = falta), para a soma da série
         -- fechar com os cartões de não conformidade e de impacto. Só de
         -- auditoria finalizada: aberta ainda não tem número congelado.
         LEFT JOIN LATERAL (
           SELECT count(*)                                                  AS nc_total,
                  count(*) FILTER (WHERE r.criticidade_codigo = 'CRITICA')  AS nc_criticas,
                  sum(ABS(r.valor_divergencia_custo))
                    FILTER (WHERE r.valor_divergencia_custo < 0)            AS faltas_custo,
                  sum(r.valor_divergencia_custo)
                    FILTER (WHERE r.valor_divergencia_custo > 0)            AS sobras_custo
             FROM auditoria_itens_resultado r
            WHERE r.auditoria_id = a.id AND a.status = 'FINALIZADA' AND ${DIVERGENTE}
                  ${filtroCriticidade}
         ) it ON TRUE
        WHERE ${condicoes}
          AND (a.created_at BETWEEN ${pInicio} AND ${pFim}
               OR (a.status = 'FINALIZADA' AND a.finalizada_em BETWEEN ${pInicio} AND ${pFim}))
     ),
     grade AS (
       SELECT generate_series(
                ${truncUTC(pGrao, `${pInicio}::timestamptz`)},
                ${truncUTC(pGrao, `${pFim}::timestamptz`)},
                ('1 ' || ${pGrao})::interval
              ) AS instante
     ),
     abertas AS (
       SELECT ${truncUTC(pGrao, 'created_at')} AS instante, count(*) AS total
         FROM base
        WHERE created_at BETWEEN ${pInicio} AND ${pFim}
        GROUP BY 1
     ),
     fechadas AS (
       SELECT ${truncUTC(pGrao, 'finalizada_em')} AS instante,
              count(*) AS total,
              ${conformidadeUnidadesSql('')} AS conformidade,
              COALESCE(sum(skus_divergentes), 0) AS divergencias,
              COALESCE(sum(nc_total), 0)     AS nao_conformidades,
              COALESCE(sum(nc_criticas), 0)  AS criticas,
              COALESCE(sum(faltas_custo), 0) AS faltas_custo,
              COALESCE(sum(sobras_custo), 0) AS sobras_custo
         FROM base
        WHERE status = 'FINALIZADA' AND finalizada_em BETWEEN ${pInicio} AND ${pFim}
        GROUP BY 1
     )
     SELECT g.instante,
            COALESCE(ab.total, 0) AS criadas,
            COALESCE(fe.total, 0) AS concluidas,
            fe.conformidade,
            COALESCE(fe.divergencias, 0) AS divergencias,
            COALESCE(fe.nao_conformidades, 0) AS nao_conformidades,
            COALESCE(fe.criticas, 0) AS criticas,
            COALESCE(fe.faltas_custo, 0) AS faltas_custo,
            COALESCE(fe.sobras_custo, 0) AS sobras_custo
       FROM grade g
       LEFT JOIN abertas  ab ON ab.instante = g.instante
       LEFT JOIN fechadas fe ON fe.instante = g.instante
      ORDER BY g.instante`,
    ctx.parametros,
  );
  return rows;
}

// ---------------------------------------------------------------------------
// 5. Operação — alcance da auditoria no período
// ---------------------------------------------------------------------------

/**
 * Lojas envolvidas, SKUs auditados e auditores ativos.
 *
 * Tudo em subconsultas sobre uma CTE `base` em vez de um `JOIN` só, porque as
 * três medidas têm GRÃOS diferentes: `auditoria_indicadores` é 1:1 com a
 * auditoria (somar é seguro), mas `auditoria_participantes` é 1:N — juntar as
 * duas na mesma varredura multiplicaria `total_skus` pelo número de
 * participantes e o cartão "produtos auditados" mostraria o triplo do real.
 *
 * "Auditor ativo" é quem participa de auditoria FINALIZADA no período **ou**
 * de auditoria ainda aberta: é a leitura de "quem está trabalhando", que
 * inclui quem começou e ainda não terminou. Por isso o número não tem
 * comparação com o período anterior — a parte "ainda aberta" é a fila de
 * agora, e comparar fila de hoje com fila reconstruída de um mês atrás não é
 * reconstruível a partir do estado do banco (mesma limitação já registrada
 * em `panoramaAuditorias` para o atraso).
 *
 * As quatro últimas colunas são o insumo da PRODUTIVIDADE (entrega por
 * auditor), e não repetem as de cima: `auditores_ativos` mistura período e
 * fila — certo para o cartão, errado para uma razão comparável —, enquanto
 * `auditores_no_periodo`/`_anterior` contam só o recorte datado, o mesmo do
 * numerador. O serviço faz a divisão; aqui só saem os quatro inteiros.
 */
export async function operacao(f, escopo, { escopoLojas }) {
  const ctx = contexto(escopo);
  filtrosDeAuditoria(ctx, f);

  const pInicio = param(ctx, f.periodoInicio);
  const pFim = param(ctx, f.periodoFim);
  const aInicio = param(ctx, f.anteriorInicio);
  const aFim = param(ctx, f.anteriorFim);
  const condicoes = ctx.condicoes.join(' AND ');

  // O denominador de "lojas auditadas" sai da tabela LOJAS, não das
  // auditorias: "3 de 16" só significa alguma coisa contra as lojas que este
  // usuário alcança, e contar as que já tiveram alguma auditoria excluiria
  // justamente as que nunca foram auditadas — as que mais interessam a um
  // indicador de cobertura. Escopo próprio porque as colunas são outras
  // (`l.id`, não `a.loja_id`).
  const universo = condicoesDeLoja(ctx, f, escopoLojas);

  const noPeriodo = `b.status = 'FINALIZADA' AND b.finalizada_em BETWEEN ${pInicio} AND ${pFim}`;
  const noAnterior = `b.status = 'FINALIZADA' AND b.finalizada_em BETWEEN ${aInicio} AND ${aFim}`;
  const viva = `b.status NOT IN ('FINALIZADA', 'CANCELADA')`;
  // Só quem CONTA. O cartão diz "auditores ativos", e incluir gestores,
  // observadores e responsáveis de loja faria o número contradizer o bloco de
  // Desempenho da Equipe logo abaixo, que conta a mesma coisa pelo papel.
  const equipe = `ap.ativo AND ap.papel = 'AUDITOR'`;

  const { rows } = await pool.query(
    `WITH base AS (
       SELECT a.id, a.loja_id, a.status, a.finalizada_em
         FROM auditorias a
         ${JOIN_LOJA}
        WHERE ${condicoes}
     )
     SELECT
       (SELECT count(DISTINCT b.loja_id) FROM base b WHERE ${noPeriodo})   AS lojas_auditadas,
       (SELECT count(DISTINCT b.loja_id) FROM base b WHERE ${noAnterior})  AS lojas_auditadas_anterior,
       (SELECT count(*) FROM lojas l WHERE ${universo})                    AS lojas_no_escopo,
       (SELECT COALESCE(sum(i.total_skus), 0)
          FROM base b JOIN auditoria_indicadores i ON i.auditoria_id = b.id
         WHERE ${noPeriodo})                                               AS produtos_auditados,
       (SELECT COALESCE(sum(i.total_skus), 0)
          FROM base b JOIN auditoria_indicadores i ON i.auditoria_id = b.id
         WHERE ${noAnterior})                                              AS produtos_auditados_anterior,
       (SELECT COALESCE(sum(i.skus_divergentes), 0)
          FROM base b JOIN auditoria_indicadores i ON i.auditoria_id = b.id
         WHERE ${noPeriodo})                                               AS produtos_divergentes,
       (SELECT count(DISTINCT ap.usuario_id)
          FROM base b JOIN auditoria_participantes ap ON ap.auditoria_id = b.id AND ${equipe}
         WHERE ${noPeriodo} OR ${viva})                                    AS auditores_ativos,
       -- As quatro colunas da PRODUTIVIDADE (entrega por auditor). Elas existem
       -- separadas de "auditores_ativos" de propósito: aquele número inclui a
       -- fila de agora (quem começou e não terminou), que é a leitura certa
       -- para o cartão "auditores ativos" e a leitura ERRADA para uma razão
       -- comparável entre dois períodos - o denominador de uma divisão precisa
       -- ser do mesmo recorte datado que o numerador, senão a produtividade
       -- cairia sozinha só porque a fila de hoje cresceu.
       --
       -- Tudo sai da MESMA varredura, por subselect sobre a CTE já carregada:
       -- nenhuma consulta nova, e o período anterior não vem de uma segunda ida
       -- ao banco (convenção 2 do topo do arquivo).
       (SELECT count(DISTINCT ap.usuario_id)
          FROM base b JOIN auditoria_participantes ap ON ap.auditoria_id = b.id AND ${equipe}
         WHERE ${noPeriodo})                                               AS auditores_no_periodo,
       (SELECT count(DISTINCT ap.usuario_id)
          FROM base b JOIN auditoria_participantes ap ON ap.auditoria_id = b.id AND ${equipe}
         WHERE ${noAnterior})                                              AS auditores_no_anterior,
       (SELECT count(*) FROM base b WHERE ${noPeriodo})                    AS concluidas_periodo,
       (SELECT count(*) FROM base b WHERE ${noAnterior})                   AS concluidas_anterior`,
    ctx.parametros,
  );
  return rows[0];
}

// ---------------------------------------------------------------------------
// 5b. Qualidade — reincidência no período
// ---------------------------------------------------------------------------

/**
 * Das não conformidades do período, quantas são de um produto REINCIDENTE na
 * mesma loja (RN-26: `minOcorrencias` auditorias distintas dentro de
 * `janelaMeses`, lido da mesma `mv_divergencias_confirmadas` de
 * `ncRepo.reincidencias`).
 *
 * O universo de `itens` é o MESMO de `ncRepo.resumo` (item divergente de
 * auditoria finalizada no período, criticidade aplicada, status de auditoria
 * NÃO aplicado — aquela consulta também não aplica), para o percentual ser
 * sobre o número que o cartão de não conformidades mostra.
 */
export async function reincidenciaDoPeriodo(f, escopo, { minOcorrencias = 2, janelaMeses = 12 } = {}) {
  const ctx = contexto(escopo);
  filtrosDeAuditoria(ctx, { ...f, status: null });
  onde(ctx, `a.status = 'FINALIZADA'`);
  onde(ctx, `a.finalizada_em BETWEEN ? AND ?`, f.periodoInicio, f.periodoFim);
  onde(ctx, DIVERGENTE);
  if (f.criticidade) onde(ctx, 'r.criticidade_codigo = ?', f.criticidade);

  const pJanela = param(ctx, janelaMeses);
  const pMinimo = param(ctx, minOcorrencias);

  const { rows } = await pool.query(
    `WITH reincidentes AS (
       SELECT m.produto_id, m.loja_id
         FROM mv_divergencias_confirmadas m
        WHERE m.finalizada_em >= now() - (${pJanela}::int * INTERVAL '1 month')
        GROUP BY m.produto_id, m.loja_id
       HAVING count(DISTINCT m.auditoria_id) >= ${pMinimo}
     )
     SELECT count(*)                                  AS itens,
            count(*) FILTER (WHERE re.produto_id IS NOT NULL) AS reincidentes
       FROM auditoria_itens_resultado r
       JOIN auditorias a ON a.id = r.auditoria_id
       ${JOIN_LOJA}
       LEFT JOIN reincidentes re ON re.produto_id = r.produto_id AND re.loja_id = a.loja_id
      WHERE ${ctx.condicoes.join(' AND ')}`,
    ctx.parametros,
  );
  return rows[0];
}

// ---------------------------------------------------------------------------
// 6. Fila detalhada — insumo de "Prioridades de hoje"
// ---------------------------------------------------------------------------

/**
 * As auditorias ABERTAS, uma a uma, com o contexto que decide urgência.
 *
 * É a única consulta da Central que devolve LINHA e não agregado, e ela existe
 * por uma razão específica: "Prioridades de hoje" precisa dizer *qual* loja
 * está atrasada e *há quantos dias*, não "7 auditorias atrasadas". O agregado
 * continua sendo o que a Central mostra; o item nomeado é o que a tela de
 * prioridades mostra.
 *
 * Não é uma segunda lista de auditorias: sem filtro de busca, sem paginação,
 * sem colunas de cadastro, cortada em `limite` e restrita ao que está aberto.
 * A lista de verdade continua em `/auditorias`, e cada item aqui aponta pra lá.
 *
 * `LEFT JOIN LATERAL` pelos mesmos motivos de `saudeLojas`: juntar
 * `auditoria_itens_resultado` direto multiplicaria a auditoria por milhares de
 * itens.
 */
export async function filaDeAuditorias(f, escopo, { limite = 60 } = {}) {
  const ctx = contexto(escopo);
  filtrosDeAuditoria(ctx, f);
  const pLimite = param(ctx, limite);

  const { rows } = await pool.query(
    `SELECT a.id, a.numero, a.status, a.tipo, a.data_prevista, a.iniciada_em,
            l.id AS loja_id, l.codigo_loja, l.nome_loja,
            (CURRENT_DATE - a.data_prevista)                    AS dias_de_atraso,
            CASE WHEN a.iniciada_em IS NULL THEN NULL
                 ELSE (CURRENT_DATE - a.iniciada_em::date) END  AS dias_em_andamento,
            COALESCE(it.nc_criticas, 0)        AS nc_criticas,
            COALESCE(it.nc_total, 0)           AS nc_total,
            COALESCE(it.tratativas_abertas, 0) AS tratativas_abertas
       FROM auditorias a
       ${JOIN_LOJA}
       LEFT JOIN LATERAL (
         SELECT count(*) FILTER (WHERE ${DIVERGENTE}
                                   AND r.criticidade_codigo = 'CRITICA'
                                   AND r.status_tratativa <> 'APROVADA') AS nc_criticas,
                count(*) FILTER (WHERE ${DIVERGENTE})                    AS nc_total,
                count(*) FILTER (WHERE ${TRATATIVA_ABERTA})              AS tratativas_abertas
           FROM auditoria_itens_resultado r
          WHERE r.auditoria_id = a.id
       ) it ON TRUE
      WHERE ${ctx.condicoes.join(' AND ')}
        AND ${ABERTA}
      ORDER BY a.data_prevista ASC, a.id ASC
      LIMIT ${pLimite}`,
    ctx.parametros,
  );
  return rows;
}

export default {
  panoramaAuditorias, conformidade, saudeLojas, serieTemporal, operacao, filaDeAuditorias,
  reincidenciaDoPeriodo,
};