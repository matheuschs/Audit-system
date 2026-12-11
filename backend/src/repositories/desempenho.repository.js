import { pool } from '../config/database.js';
import { conformidadeUnidadesSql } from './base/conformidadeSql.js';

/**
 * Leitura agregada para "Meu Desempenho" (Fase 9, seções 2 a 4).
 *
 * Junta três fontes que já existem, cada uma para uma pergunta diferente:
 *
 *   · `auditoria_participantes` decide QUAIS auditorias entram — o vínculo
 *     real do auditor, o mesmo que a tela de contagem já usa para saber o
 *     que aparece na lista dele.
 *   · `auditoria_jornada_sessoes` (Fase 1 deste módulo) dá o tempo.
 *   · `auditoria_indicadores` dá qualidade/não-conformidade, mas só quando a
 *     auditoria fechou (RN-31) — indicador vivo de auditoria em andamento
 *     mudaria a cada recontagem, e não é isso que o congelamento promete.
 *
 * `total_auditores` (coluna de `auditoria_indicadores`) é o que permite dizer
 * com honestidade de quem é uma não-conformidade: quando é 1, a auditoria
 * inteira foi deste auditor e o número é dele sem ambiguidade. Quando é mais
 * de 1, o resultado é de uma EQUIPE — o esquema não tem "quem encontrou este
 * item" (nenhuma tabela liga usuário a item de resultado), então atribuir a
 * um auditor específico seria inventar uma informação que os dados não têm.
 * A camada de serviço decide o que fazer com essa distinção; aqui só se
 * expõe o dado bruto.
 */
export async function participacoesNoPeriodo(usuarioId, { inicio, fim }, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT
       a.id, a.numero, a.loja_id, a.tipo, a.status, a.data_prevista,
       a.finalizada_em, a.created_at,
       l.nome_loja, l.codigo_loja,

       s.id                    AS sessao_id,
       s.primeiro_evento_em, s.ultimo_evento_em,
       s.segundos_total, s.segundos_ativo, s.segundos_inativo, s.segundos_pausa,
       s.eventos, s.scans, s.produtos_distintos, s.areas, s.eventos_descartados,
       s.janela_inatividade_seg, s.versao_calculo,

       i.total_skus, i.skus_divergentes, i.skus_conformes,
       i.acuracidade_sku, i.unidades_base, i.total_auditores, i.duracao_contagem_minutos

      FROM auditoria_participantes ap
      JOIN auditorias a ON a.id = ap.auditoria_id
      JOIN lojas l ON l.id = a.loja_id
      LEFT JOIN auditoria_jornada_sessoes s
             ON s.auditoria_id = a.id AND s.usuario_id = ap.usuario_id
      LEFT JOIN auditoria_indicadores i ON i.auditoria_id = a.id
     WHERE ap.usuario_id = $1
       AND ap.ativo
       -- Uma linha por auditoria (RN-71): quem conduz e conta sozinho tem dois
       -- vínculos (GESTOR e AUDITOR) e entra aqui como AUDITOR; o vínculo de
       -- GESTOR só vale quando não há o de AUDITOR, senão a auditoria, o tempo
       -- e os scans da sessão seriam contados duas vezes.
       AND (
         ap.papel = 'AUDITOR'
         OR NOT EXISTS (
           SELECT 1 FROM auditoria_participantes aud
            WHERE aud.auditoria_id = ap.auditoria_id AND aud.usuario_id = ap.usuario_id
              AND aud.papel = 'AUDITOR' AND aud.ativo
         )
       )
       -- No escopo do período quando a auditoria foi PREVISTA nele OU
       -- FINALIZADA nele — cobre tanto "o que caiu na minha agenda" quanto
       -- "o que eu terminei", que podem ser meses diferentes numa auditoria
       -- reaberta.
       AND (
         a.data_prevista BETWEEN $2 AND $3
         OR (a.finalizada_em IS NOT NULL AND a.finalizada_em::date BETWEEN $2 AND $3)
       )
     ORDER BY COALESCE(a.finalizada_em, a.data_prevista::timestamptz) DESC`,
    [usuarioId, inicio, fim],
  );
  return rows;
}

/**
 * Tempo por etapa das auditorias do usuário no período — para o gráfico de
 * distribuição de tempo (seção 8). Soma através das auditorias: a pergunta
 * "onde o auditor mais gasta tempo" é sobre o período inteiro, não uma
 * auditoria isolada.
 */
export async function etapasNoPeriodo(usuarioId, { inicio, fim }, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT e.escopo, e.chave, e.rotulo,
            min(e.ordem) AS ordem,
            sum(e.segundos_total) AS segundos_total,
            sum(e.segundos_ativo) AS segundos_ativo,
            count(DISTINCT e.sessao_id) AS auditorias
       FROM auditoria_jornada_etapas e
       JOIN auditoria_jornada_sessoes s ON s.id = e.sessao_id
       JOIN auditorias a ON a.id = s.auditoria_id
      WHERE s.usuario_id = $1
        AND (
          a.data_prevista BETWEEN $2 AND $3
          OR (a.finalizada_em IS NOT NULL AND a.finalizada_em::date BETWEEN $2 AND $3)
        )
      GROUP BY e.escopo, e.chave, e.rotulo
      ORDER BY e.escopo, min(e.ordem), e.chave`,
    [usuarioId, inicio, fim],
  );
  return rows;
}

/**
 * Série mensal de tempo médio e itens/hora — a evolução histórica (seção 20).
 *
 * Agrupado no banco por `date_trunc('month', ...)`: são poucas linhas por
 * usuário mesmo em anos de histórico, mas ainda assim é agregação que não
 * deveria acontecer em JavaScript depois de trazer sessão por sessão.
 */
export async function evolucaoMensal(usuarioId, { meses = 12 } = {}, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT date_trunc('month', s.primeiro_evento_em)::date AS mes,
            count(*)                     AS auditorias,
            avg(s.segundos_total)        AS tempo_medio_seg,
            avg(s.segundos_ativo)        AS tempo_ativo_medio_seg,
            sum(s.scans)                 AS itens,
            sum(s.segundos_ativo)        AS segundos_ativo_total,
            -- RN-23: conformidade em unidades, ponderada pela base (não média simples por auditoria).
            ${conformidadeUnidadesSql('i')} AS acuracidade_media
       FROM auditoria_jornada_sessoes s
       JOIN auditorias a ON a.id = s.auditoria_id
       LEFT JOIN auditoria_indicadores i ON i.auditoria_id = a.id
      WHERE s.usuario_id = $1
        AND s.primeiro_evento_em >= (date_trunc('month', now()) - ($2::int || ' months')::interval)
      GROUP BY 1
      ORDER BY 1`,
    [usuarioId, meses],
  );
  return rows;
}

/**
 * Evidências enviadas pelo usuário nas auditorias do período (seção 17).
 *
 * `enviado_por` é quem realmente anexou o arquivo — a permissão
 * `evidencia.enviar` hoje pertence ao GESTOR_LOJA/GESTOR_AUDITORIA, não ao
 * AUDITOR (RN-07 separa quem conta de quem trata a divergência). Por isso um
 * AUDITOR normalmente terá zero linhas aqui, e é o esperado: a seção mostra
 * "nenhuma evidência enviada por você", não zero como se fosse falha.
 *
 * A aprovação de uma evidência isolada não existe no esquema — o que existe é
 * o status da JUSTIFICATIVA a que ela se anexa (`justificativa_id`). Por
 * isso o LEFT JOIN: uma evidência pode não ter justificativa nenhuma (anexada
 * direto a um item), e nesse caso `status_justificativa` vem `null` — fica de
 * fora do denominador da taxa de aprovação em vez de contar como reprovada.
 */
export async function evidenciasNoPeriodo(usuarioId, { inicio, fim }, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT ev.id, ev.auditoria_id, ev.justificativa_id, j.status AS status_justificativa
       FROM auditoria_evidencias ev
       JOIN auditorias a ON a.id = ev.auditoria_id
       LEFT JOIN auditoria_justificativas j ON j.id = ev.justificativa_id
      WHERE ev.enviado_por = $1
        AND ev.deleted_at IS NULL
        AND (
          a.data_prevista BETWEEN $2 AND $3
          OR (a.finalizada_em IS NOT NULL AND a.finalizada_em::date BETWEEN $2 AND $3)
        )`,
    [usuarioId, inicio, fim],
  );
  return rows;
}

/**
 * Decisões de aprovação das auditorias informadas (seção 19 — revisões).
 *
 * A decisão é sobre a AUDITORIA inteira, não sobre uma pessoa — quem decide é
 * o gestor/diretoria, nunca o auditor. "Revisão" aqui é lida do ponto de vista
 * de quem TRABALHOU na auditoria que foi devolvida, não de quem a devolveu.
 * Por isso a função recebe os ids das auditorias do participante (calculados
 * antes, em `participacoesNoPeriodo`) em vez de filtrar por usuário aqui.
 */
export async function aprovacoesDasAuditorias(auditoriaIds, { client } = {}) {
  if (!auditoriaIds.length) return [];
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT auditoria_id, etapa, ordem, decisao, decidida_em
       FROM auditoria_aprovacoes
      WHERE auditoria_id = ANY($1::bigint[])
      ORDER BY auditoria_id, ordem`,
    [auditoriaIds],
  );
  return rows;
}

/** Reaberturas das auditorias informadas — a outra forma real de "revisão". */
export async function reaberturasDasAuditorias(auditoriaIds, { client } = {}) {
  if (!auditoriaIds.length) return [];
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT auditoria_id, count(*)::int AS total
       FROM auditoria_reaberturas
      WHERE auditoria_id = ANY($1::bigint[])
      GROUP BY auditoria_id`,
    [auditoriaIds],
  );
  return rows;
}

/**
 * O mesmo que `participacoesNoPeriodo`, mas para TODA a equipe dentro de um
 * escopo (Fase 9, seção 29 — dashboard do gestor) em vez de um usuário só.
 *
 * `escopo` é o fragmento `{ sql, parametros }` de
 * `permissaoService.filtroEscopoSql` — o mesmo mecanismo que já protege o
 * dashboard executivo (RN-35). Uma query só, agrupada em memória por
 * `usuario_id` no service: buscar auditor por auditor seria N+1 sobre a
 * mesma tabela que "Meu Desempenho" já lê de uma vez.
 *
 * `ap.papel = 'AUDITOR'` recorta para quem de fato conta — um GESTOR ou
 * OBSERVADOR participante não entra na "equipe de auditores" que esta tela
 * descreve.
 */
export async function participacoesDoEscopo(escopo, { inicio, fim }, { client } = {}) {
  const executor = client ?? pool;
  const indice = escopo.parametros.length + 1;
  const { rows } = await executor.query(
    `SELECT
       ap.usuario_id, u.nome AS usuario_nome,
       a.id, a.numero, a.loja_id, a.tipo, a.status, a.data_prevista,
       a.finalizada_em, a.created_at, a.iniciada_em,
       l.nome_loja, l.codigo_loja, rg.nome AS regional_nome,

       s.id                    AS sessao_id,
       s.primeiro_evento_em, s.ultimo_evento_em,
       s.segundos_total, s.segundos_ativo, s.segundos_inativo, s.segundos_pausa,
       s.eventos, s.scans, s.produtos_distintos, s.areas, s.eventos_descartados,
       s.janela_inatividade_seg, s.versao_calculo,

       i.total_skus, i.skus_divergentes, i.skus_conformes,
       i.acuracidade_sku, i.unidades_base, i.total_auditores, i.duracao_contagem_minutos

      FROM auditoria_participantes ap
      JOIN usuarios u ON u.id = ap.usuario_id
      JOIN auditorias a ON a.id = ap.auditoria_id
      JOIN lojas l ON l.id = a.loja_id
      LEFT JOIN regionais rg ON rg.id = l.regional_id
      LEFT JOIN auditoria_jornada_sessoes s
             ON s.auditoria_id = a.id AND s.usuario_id = ap.usuario_id
      LEFT JOIN auditoria_indicadores i ON i.auditoria_id = a.id
     WHERE ap.ativo
       AND ap.papel = 'AUDITOR'
       AND u.ativo
       AND ${escopo.sql}
       AND (
         a.data_prevista BETWEEN $${indice} AND $${indice + 1}
         OR (a.finalizada_em IS NOT NULL AND a.finalizada_em::date BETWEEN $${indice} AND $${indice + 1})
       )
     ORDER BY ap.usuario_id, COALESCE(a.finalizada_em, a.data_prevista::timestamptz) DESC`,
    [...escopo.parametros, inicio, fim],
  );
  return rows;
}

/** O mesmo que `evidenciasNoPeriodo`, para toda a equipe dentro de um escopo. */
export async function evidenciasDoEscopo(escopo, { inicio, fim }, { client } = {}) {
  const executor = client ?? pool;
  const indice = escopo.parametros.length + 1;
  const { rows } = await executor.query(
    `SELECT ev.id, ev.auditoria_id, ev.enviado_por, ev.justificativa_id,
            j.status AS status_justificativa
       FROM auditoria_evidencias ev
       JOIN auditorias a ON a.id = ev.auditoria_id
       JOIN lojas l ON l.id = a.loja_id
       LEFT JOIN auditoria_justificativas j ON j.id = ev.justificativa_id
      WHERE ev.deleted_at IS NULL
        AND ev.enviado_por IS NOT NULL
        AND ${escopo.sql}
        AND (
          a.data_prevista BETWEEN $${indice} AND $${indice + 1}
          OR (a.finalizada_em IS NOT NULL AND a.finalizada_em::date BETWEEN $${indice} AND $${indice + 1})
        )`,
    [...escopo.parametros, inicio, fim],
  );
  return rows;
}

/**
 * O gestor alcança este auditor? (RN-35, seção 32)
 *
 * "Alcançar" aqui significa: o auditor participou de ao menos uma auditoria
 * numa loja dentro do escopo do gestor — não existe um vínculo direto
 * "gestor responsável por auditor X" no sistema, então a mesma noção de
 * escopo por loja/regional que já governa tudo o mais é reaproveitada, não
 * inventada uma segunda hierarquia.
 */
export async function auditorNoEscopo(auditorId, escopo, { client } = {}) {
  const executor = client ?? pool;
  const indice = escopo.parametros.length + 1;
  const { rows } = await executor.query(
    `SELECT EXISTS (
       SELECT 1
         FROM auditoria_participantes ap
         JOIN auditorias a ON a.id = ap.auditoria_id
         JOIN lojas l ON l.id = a.loja_id
        WHERE ap.usuario_id = $${indice}
          AND ap.papel = 'AUDITOR'
          AND ${escopo.sql}
     ) AS existe`,
    [...escopo.parametros, auditorId],
  );
  return rows[0].existe;
}

/**
 * Gestores de Auditoria alcançáveis por quem pergunta — correção de
 * hierarquia de acesso (Diretoria/Admin navegando "gestor → equipe →
 * auditor", seções RN-35/RN-37).
 *
 * Não existe uma tabela "gestor responsável por X" — o vínculo real é
 * `usuarios_perfis` (perfil × escopo), o mesmo que já governa todo o resto
 * do sistema. Um gestor é visível quando QUALQUER um dos vínculos dele
 * (GLOBAL, ou uma REGIONAL/LOJA específica) cai dentro do escopo de quem
 * pergunta — `{ global, lojaIds, regionalIds }` é exatamente o formato que
 * `permissaoService.resolverEscopo` já produz, reaproveitado aqui sem
 * transformação.
 */
export async function gestoresVisiveis({ global, lojaIds, regionalIds }, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT DISTINCT u.id, u.nome
       FROM usuarios u
       JOIN usuarios_perfis up ON up.usuario_id = u.id
       JOIN perfis p ON p.id = up.perfil_id
       LEFT JOIN lojas l ON up.escopo_tipo = 'LOJA' AND l.id = up.escopo_id
      WHERE p.codigo = 'GESTOR_AUDITORIA'
        AND u.ativo
        AND (
          $1::boolean
          OR up.escopo_tipo = 'GLOBAL'
          OR (up.escopo_tipo = 'REGIONAL' AND up.escopo_id = ANY($2::bigint[]))
          OR (up.escopo_tipo = 'LOJA' AND up.escopo_id = ANY($3::bigint[]))
          OR (up.escopo_tipo = 'LOJA' AND l.regional_id = ANY($2::bigint[]))
        )
      ORDER BY u.nome`,
    [global, regionalIds, lojaIds],
  );
  return rows;
}

/**
 * Indicadores de carga/execução por gestor — o "diretório executivo de
 * equipes" (cards de `/desempenho/organizacao`, antes uma lista só com nome).
 *
 * Uma consulta agregada para TODOS os gestores pedidos de uma vez (LATERAL
 * por gestor), não uma por gestor: mesma disciplina de `gestoresVisiveis`
 * (nunca N+1 numa tela de listagem).
 *
 * Três réguas emprestadas de onde cada uma já é a autoridade — nenhuma
 * reinventada aqui:
 *
 *   · "alcança este auditor" = `auditorNoEscopo` (participou de uma
 *     auditoria, papel AUDITOR, dentro do escopo de loja/regional do
 *     gestor) — não existe vínculo direto gestor→auditor no esquema.
 *   · "em andamento"/"atrasada" = ESTADO ATUAL da fila, nunca recortado por
 *     período (mesma razão documentada em `central.repository.js`: um
 *     filtro "hoje" não pode fazer "atrasadas" virar zero só por causa da
 *     data). "Atrasada" aqui é a leitura da Central (`ABERTA AND
 *     data_prevista < CURRENT_DATE`), não a da Agenda (RN-39, que é sobre
 *     "não começou a tempo") — são perguntas diferentes por desenho; ver o
 *     comentário de `situacaoDaAgenda` em `calculo/agenda.js`.
 *   · "% no prazo" = mesma fórmula de `central.repository.js`
 *     (`concluidas_no_prazo / concluidas_com_inicio`, sobre auditorias
 *     FINALIZADAS cuja `data_prevista` caiu dentro do período) — por isso,
 *     ao contrário dos dois itens acima, este SIM varia com `periodo`.
 *
 * O escopo de CADA gestor é resolvido por um `LATERAL` que olha o próprio
 * vínculo dele em `usuarios_perfis`: GLOBAL enxerga a rede inteira,
 * REGIONAL/LOJA só a própria regional/loja — mesma regra de
 * `equipesDoGestor`, sem duplicar como "equipe".
 */
export async function metricasPorGestor(gestorIds, { inicio, fim }, { client } = {}) {
  if (!gestorIds.length) return new Map();
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT
       g.id AS gestor_id,
       count(DISTINCT ap.usuario_id)                                           AS auditores,
       count(DISTINCT a.id) FILTER (WHERE a.status NOT IN ('FINALIZADA', 'CANCELADA'))
                                                                                 AS em_andamento,
       count(DISTINCT a.id) FILTER (
         WHERE a.status NOT IN ('FINALIZADA', 'CANCELADA')
           AND a.data_prevista < CURRENT_DATE
       )                                                                        AS atrasadas,
       count(DISTINCT a.id) FILTER (
         WHERE a.status = 'FINALIZADA' AND a.data_prevista BETWEEN $2 AND $3
           AND a.iniciada_em IS NOT NULL
       )                                                                        AS concluidas_com_inicio,
       count(DISTINCT a.id) FILTER (
         WHERE a.status = 'FINALIZADA' AND a.data_prevista BETWEEN $2 AND $3
           AND a.iniciada_em IS NOT NULL AND a.iniciada_em::date <= a.data_prevista
       )                                                                        AS concluidas_no_prazo,
       max(a.updated_at)                                                        AS ultima_atividade
     FROM unnest($1::bigint[]) AS g(id)
     -- Só as auditorias em que ESTE gestor é o gestor (quem agendou entra como
     -- GESTOR na criação): cada cartão mostra a fila e a equipe dele.
     LEFT JOIN auditoria_participantes gp
            ON gp.usuario_id = g.id AND gp.papel = 'GESTOR' AND gp.ativo
     LEFT JOIN auditorias a ON a.id = gp.auditoria_id
     LEFT JOIN auditoria_participantes ap
            ON ap.auditoria_id = a.id AND ap.papel = 'AUDITOR' AND ap.ativo
     GROUP BY g.id`,
    [gestorIds, inicio, fim],
  );
  return new Map(rows.map((r) => [
    String(r.gestor_id),
    {
      auditores: Number(r.auditores),
      em_andamento: Number(r.em_andamento),
      atrasadas: Number(r.atrasadas),
      concluidas_com_inicio: Number(r.concluidas_com_inicio),
      concluidas_no_prazo: Number(r.concluidas_no_prazo),
      ultima_atividade: r.ultima_atividade,
    },
  ]));
}

/**
 * As "equipes" de UM gestor — cada vínculo REGIONAL/LOJA dele, com o nome
 * real (`regionais.nome`/`lojas.nome_loja`). Um vínculo GLOBAL vira "todas
 * as regionais ativas": um gestor com escopo global gerencia a rede
 * inteira, então cada regional da rede é uma equipe dele por definição —
 * nunca uma equipe fantasma "Global" sem correspondência em nada real.
 */
export async function equipesDoGestor(gestorId, { client } = {}) {
  // Uma equipe por gestor: os auditores das auditorias em que ele é o GESTOR
  // (quem agenda entra assim na criação). Antes eram as regionais/lojas do
  // vínculo dele, o que dava a mesma equipe a gestores com o mesmo alcance.
  const executor = client ?? pool;
  const { rows } = await executor.query('SELECT nome FROM usuarios WHERE id = $1', [gestorId]);
  if (!rows.length) return [];
  return [{ tipo: 'GESTOR', id: Number(gestorId), nome: `Equipe de ${rows[0].nome}` }];
}

/**
 * Mediana de `total_skus` entre as auditorias já apuradas de cada loja
 * pedida — a régua real de "esta auditoria foi grande PARA ESTA LOJA" que
 * `calculo/complexidade.js` usa para classificar complexidade (Fase 9).
 *
 * Uma consulta só, agrupada por loja: mesmo padrão de `participacoesDoEscopo`
 * (uma query, agrupamento em memória depois), nunca N consultas por loja
 * quando o resumo cobre várias.
 */
export async function medianaSkusPorLoja(lojaIds, { client } = {}) {
  if (!lojaIds.length) return [];
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT a.loja_id,
            count(*)::int AS amostras,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY i.total_skus) AS mediana
       FROM auditoria_indicadores i
       JOIN auditorias a ON a.id = i.auditoria_id
      WHERE a.loja_id = ANY($1::bigint[])
        AND i.total_skus > 0
      GROUP BY a.loja_id`,
    [lojaIds],
  );
  return rows;
}

/**
 * SKUs que precisaram de recontagem, por auditoria (contagens de número > 1) — base do
 * critério "Recontagens" da avaliação de desempenho. Dado da AUDITORIA, não do auditor: o
 * esquema não liga a recontagem a quem bipou, então o serviço atribui a quem atuou nela.
 */
export async function recontagensPorAuditoria(auditoriaIds, { client } = {}) {
  if (!auditoriaIds.length) return [];
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT auditoria_id, COALESCE(SUM(total_itens_previstos), 0) AS itens_recontados
       FROM auditoria_contagens
      WHERE auditoria_id = ANY($1::bigint[]) AND numero > 1
      GROUP BY auditoria_id`,
    [auditoriaIds],
  );
  return rows;
}

/**
 * Base da avaliação dos gestores, uma linha por gestor, no período. Só as auditorias em que
 * ele é o GESTOR (mesma régua de `metricasPorGestor`). Diferente dela, "atrasadas" também é
 * recortada pelo período (data prevista dentro da janela): a nota de períodos antigos tem
 * de ser a daquela época, não a fila de hoje.
 */
export async function avaliacaoPorGestor(gestorIds, { inicio, fim }, { client } = {}) {
  if (!gestorIds.length) return [];
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT
       g.id AS gestor_id,
       count(DISTINCT a.id) FILTER (
         WHERE a.data_prevista BETWEEN $2 AND $3
            OR (a.finalizada_em IS NOT NULL AND a.finalizada_em::date BETWEEN $2 AND $3)
       )                                                                    AS auditorias,
       count(DISTINCT a.id) FILTER (
         WHERE a.status = 'FINALIZADA' AND a.finalizada_em::date BETWEEN $2 AND $3
       )                                                                    AS finalizadas,
       count(DISTINCT a.id) FILTER (
         WHERE a.status = 'FINALIZADA' AND a.data_prevista BETWEEN $2 AND $3
           AND a.iniciada_em IS NOT NULL
       )                                                                    AS concluidas_com_inicio,
       count(DISTINCT a.id) FILTER (
         WHERE a.status = 'FINALIZADA' AND a.data_prevista BETWEEN $2 AND $3
           AND a.iniciada_em IS NOT NULL AND a.iniciada_em::date <= a.data_prevista
       )                                                                    AS concluidas_no_prazo,
       count(DISTINCT a.id) FILTER (
         WHERE a.status NOT IN ('FINALIZADA', 'CANCELADA')
           AND a.data_prevista BETWEEN $2 AND $3 AND a.data_prevista < CURRENT_DATE
       )                                                                    AS atrasadas,
       avg(EXTRACT(EPOCH FROM (a.finalizada_em - a.created_at)) / 86400.0) FILTER (
         WHERE a.status = 'FINALIZADA' AND a.finalizada_em::date BETWEEN $2 AND $3
       )                                                                    AS ciclo_medio_dias,
       -- RN-23: conformidade em unidades, ponderada pela base (não média simples por auditoria).
       ${conformidadeUnidadesSql('i', "a.status = 'FINALIZADA' AND a.finalizada_em::date BETWEEN $2 AND $3")} AS acuracidade_media,
       -- Subconsulta (não JOIN): juntar os auditores duplicaria as linhas e pesaria as médias
       -- acima pelo tamanho da equipe de cada auditoria.
       (SELECT array_agg(DISTINCT ap.usuario_id) FROM auditoria_participantes ap
         WHERE ap.papel = 'AUDITOR' AND ap.ativo
           AND ap.auditoria_id = ANY(array_agg(DISTINCT a.id) FILTER (
             WHERE a.data_prevista BETWEEN $2 AND $3
                OR (a.finalizada_em IS NOT NULL AND a.finalizada_em::date BETWEEN $2 AND $3)
           )))                                                              AS auditor_ids,
       (SELECT rg.nome FROM auditoria_participantes gp2
          JOIN auditorias a2 ON a2.id = gp2.auditoria_id
          JOIN lojas l2 ON l2.id = a2.loja_id
          JOIN regionais rg ON rg.id = l2.regional_id
         WHERE gp2.usuario_id = g.id AND gp2.papel = 'GESTOR' AND gp2.ativo
         GROUP BY rg.nome ORDER BY count(*) DESC, rg.nome LIMIT 1)          AS regional_nome
     FROM unnest($1::bigint[]) AS g(id)
     LEFT JOIN auditoria_participantes gp
            ON gp.usuario_id = g.id AND gp.papel = 'GESTOR' AND gp.ativo
     LEFT JOIN auditorias a ON a.id = gp.auditoria_id
     LEFT JOIN auditoria_indicadores i ON i.auditoria_id = a.id
     GROUP BY g.id`,
    [gestorIds, inicio, fim],
  );
  return rows;
}

/** Quantas vezes a pessoa fez cada ação da trilha no período. */
export async function totaisDeAtividade(usuarioId, { inicio, fim }, acoes, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT acao, count(*) AS total
       FROM audit_logs
      WHERE usuario_id = $1 AND acao = ANY($2::text[]) AND created_at BETWEEN $3 AND $4
      GROUP BY acao`,
    [usuarioId, acoes, inicio, fim],
  );
  return rows;
}

/** Leituras bipadas pela pessoa no período (a trilha não guarda cada bipagem: ela está em `auditoria_scans`). */
export async function totalBipado(usuarioId, { inicio, fim }, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT count(*) AS total FROM auditoria_scans
      WHERE usuario_id = $1 AND registrado_em BETWEEN $2 AND $3`,
    [usuarioId, inicio, fim],
  );
  return Number(rows[0]?.total ?? 0);
}

export default {
  participacoesNoPeriodo,
  etapasNoPeriodo,
  evolucaoMensal,
  evidenciasNoPeriodo,
  aprovacoesDasAuditorias,
  reaberturasDasAuditorias,
  participacoesDoEscopo,
  evidenciasDoEscopo,
  auditorNoEscopo,
  medianaSkusPorLoja,
  gestoresVisiveis,
  metricasPorGestor,
  equipesDoGestor,
  recontagensPorAuditoria,
  avaliacaoPorGestor,
  totaisDeAtividade,
  totalBipado,
};
