import { pool } from '../config/database.js';
import { VERSAO_CALCULO } from '../services/calculo/jornada.js';

/**
 * A jornada do auditor, lida dos fluxos que já existem.
 *
 * Este arquivo é a resposta concreta à decisão de arquitetura do módulo: não
 * há tabela de eventos de atividade, há uma CONSULTA que unifica os três
 * fluxos append-only que o sistema já mantém. Cada um deles foi construído
 * para outra finalidade e, somados, já descrevem a jornada inteira:
 *
 *   1. `auditoria_scans` — a ação atômica do auditor. Dois relógios
 *      (`lido_em` do coletor, `registrado_em` do servidor), idempotente por
 *      `client_uuid`, com `area_id` e `produto_id`. É de longe o fluxo de
 *      maior volume e o que carrega a informação mais fina.
 *   2. `audit_logs` — os eventos semânticos: pausa/retomada da contagem,
 *      área concluída, justificativa, evidência, aprovação. Imutável por
 *      trigger.
 *   3. `auditoria_status_historico` — as transições de macro-etapa. Também
 *      imutável por trigger.
 *
 * ## Por que UNION ALL e não uma tabela nova
 *
 * Uma quarta tabela precisaria ser escrita em ~40 pontos que já escrevem nas
 * outras três, ficaria eternamente sujeita a divergir delas, e — o que decide
 * a questão — nasceria vazia: as auditorias que já aconteceram não emitiriam
 * evento nenhum, e o módulo estrearia dizendo "sem dados" sobre trabalho que
 * está registrado no banco desde a Fase 1.
 *
 * O custo dessa escolha é que a consulta é mais cara que um `SELECT` numa
 * tabela desnormalizada. É por isso que o resultado dela é materializado em
 * `auditoria_jornada_sessoes`: paga-se o UNION uma vez por auditoria, no
 * recálculo, e as telas leem o agregado.
 *
 * ## O corte por usuário
 *
 * Todo evento aqui tem dono. `auditoria_scans.usuario_id` e
 * `audit_logs.usuario_id` são NOT NULL na prática; `status_historico`
 * permite nulo (transição automática do sistema) e essas são deliberadamente
 * excluídas — jornada é de gente, e atribuir a um auditor uma transição que o
 * poller fez sozinho inflaria o tempo dele por um trabalho que não existiu.
 */

/**
 * Ações de `audit_logs` que contam como trabalho de execução da auditoria.
 *
 * A lista é restritiva por princípio (seção 49): LOGIN, LOGOUT, ACESSO_NEGADO,
 * CONSULTAR e EXPORTAR ficam de fora — são atividade do funcionário no
 * sistema, não execução da auditoria. Medir tempo a partir delas é
 * exatamente o tipo de vigilância que a seção 49 proíbe.
 *
 * A tradução para o vocabulário de `EVENTO` acontece no SQL, num CASE, porque
 * é ali que o par (entidade, ação) está disponível sem trazer a linha inteira
 * para a aplicação.
 */
const ENTIDADES_DE_TRABALHO = [
  'auditoria_contagens',
  'auditoria_areas',
  'auditoria_justificativas',
  'auditoria_evidencias',
  'auditoria_aprovacoes',
  'auditoria_scans',
];

/**
 * O fluxo unificado de eventos de UMA auditoria.
 *
 * Devolve tudo ordenado por instante, de todos os participantes — separar por
 * usuário acontece na aplicação, num só passe, porque rodar a consulta uma vez
 * por auditor multiplicaria o custo do UNION pelo número de participantes.
 *
 * `instante_dispositivo` vem separado de `instante_servidor` de propósito: a
 * escolha entre os dois é regra de negócio (`jornada.instanteConfiavel`) e
 * não pertence ao SQL. Só `auditoria_scans` tem os dois; nos demais fluxos o
 * único relógio é o do servidor, que é o certo — aqueles eventos nascem de
 * uma requisição HTTP, não de trabalho offline.
 */
export async function eventosDaAuditoria(auditoriaId, { client } = {}) {
  const executor = client ?? pool;

  const { rows } = await executor.query(
    `
    -- 1) Leituras: o trabalho atômico do auditor.
    SELECT
      s.usuario_id                          AS usuario_id,
      'SCAN'::text                          AS tipo,
      s.lido_em                             AS instante_dispositivo,
      s.registrado_em                       AS instante_servidor,
      s.area_id                             AS area_id,
      s.produto_id                          AS produto_id,
      NULL::text                            AS status_novo
      FROM auditoria_scans s
     WHERE s.auditoria_id = $1
       AND s.usuario_id IS NOT NULL
       -- Sem filtro pela coluna status, e isso é deliberado: um estorno é a
       -- correção de uma leitura errada, e tanto a leitura quanto a correção
       -- custaram tempo real do auditor. Uma leitura ainda pendente de
       -- identificação (RN-10) também é trabalho feito. Filtrar qualquer um
       -- dos dois faria a jornada encolher justamente nas auditorias mais
       -- difíceis, que é o oposto do que a seção 14 quer medir.

    UNION ALL

    -- 2) Eventos semânticos da trilha.
    SELECT
      l.usuario_id,
      CASE
        WHEN l.entidade = 'auditoria_contagens'
             AND l.valores_novos->>'status' = 'PAUSADA'      THEN 'CONTAGEM_PAUSADA'
        WHEN l.entidade = 'auditoria_contagens'
             AND l.valores_anteriores->>'status' = 'PAUSADA' THEN 'CONTAGEM_RETOMADA'
        WHEN l.entidade = 'auditoria_contagens'
             AND l.acao = 'CRIAR'                            THEN 'CONTAGEM_INICIADA'
        WHEN l.entidade = 'auditoria_contagens'
             AND l.valores_novos->>'status' = 'FINALIZADA'   THEN 'CONTAGEM_FINALIZADA'
        WHEN l.entidade = 'auditoria_areas'                  THEN 'AREA_CONCLUIDA'
        WHEN l.entidade = 'auditoria_justificativas'         THEN 'JUSTIFICATIVA'
        WHEN l.entidade = 'auditoria_evidencias'             THEN 'EVIDENCIA'
        WHEN l.entidade = 'auditoria_aprovacoes'             THEN 'APROVACAO'
        WHEN l.entidade = 'auditoria_scans'                  THEN 'PENDENCIA_RESOLVIDA'
        ELSE NULL
      END,
      NULL::timestamptz,
      l.created_at,
      -- A área só existe quando o evento é sobre uma área. O cast é guardado
      -- porque entidade_id é o id da própria entidade, não sempre uma área.
      CASE WHEN l.entidade = 'auditoria_areas' THEN l.entidade_id END,
      NULL::bigint,
      -- Reaproveita a mesma coluna que o bloco 3 usa para status_novo: os
      -- dois tipos nunca coexistem na mesma linha, e criar uma sexta coluna
      -- só para a decisão de aprovação não pagaria o próprio peso. A leitura
      -- da timeline (jornada.rotularEvento) sabe que só EVENTO.APROVACAO
      -- usa isto como decisão.
      CASE WHEN l.entidade = 'auditoria_aprovacoes' THEN l.valores_novos->>'decisao' END
      FROM audit_logs l
     WHERE l.auditoria_id = $1
       AND l.usuario_id IS NOT NULL
       AND l.entidade = ANY($2::text[])
       AND l.acao IN ('CRIAR', 'ATUALIZAR', 'EXCLUIR', 'APROVAR', 'ESTORNAR')

    UNION ALL

    -- 3) Transições de macro-etapa, só as que uma pessoa causou.
    SELECT
      h.usuario_id,
      'STATUS_ALTERADO'::text,
      NULL::timestamptz,
      h.created_at,
      NULL::bigint,
      NULL::bigint,
      h.status_novo
      FROM auditoria_status_historico h
     WHERE h.auditoria_id = $1
       AND h.usuario_id IS NOT NULL

     ORDER BY 4, 1
    `,
    [auditoriaId, ENTIDADES_DE_TRABALHO],
  );

  // O CASE do bloco 2 pode devolver NULL para um par (entidade, ação) que
  // ainda não tem tradução. Descartar aqui é mais barato que um segundo
  // WHERE sobre a expressão inteira, e mantém o SQL legível.
  return rows.filter((linha) => linha.tipo !== null);
}

/**
 * Todas as transições de status da auditoria, inclusive as automáticas.
 *
 * Diferente de `eventosDaAuditoria`, aqui as transições SEM usuário entram: o
 * objetivo não é atribuir trabalho a ninguém, é saber em que macro-etapa a
 * auditoria estava em cada instante. Uma transição feita pelo sistema move a
 * auditoria de fase do mesmo jeito que uma feita por uma pessoa.
 *
 * Os carimbos em `auditorias` (`iniciada_em`, `contagem_finalizada_em`…)
 * cobririam quase o mesmo, mas não todos: não existe carimbo para
 * `AGUARDANDO_APROVACAO`, e uma auditoria devolvida para recontagem passa
 * duas vezes pela mesma fase — coisa que uma coluna única não representa.
 */
export async function transicoesDaAuditoria(auditoriaId, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT status_anterior, status_novo, created_at
       FROM auditoria_status_historico
      WHERE auditoria_id = $1
      ORDER BY created_at, id`,
    [auditoriaId],
  );
  return rows;
}

/**
 * O contexto da auditoria que o cálculo precisa: janela válida e fases.
 *
 * `iniciada_em` é o limite inferior de plausibilidade dos relógios de
 * dispositivo (`jornada.instanteConfiavel`). As demais marcas delimitam as
 * macro-etapas sem precisar reconstruí-las evento a evento — a Fase 2 já
 * carimbou cada transição na própria linha da auditoria.
 */
export async function contextoDaAuditoria(auditoriaId, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT a.id, a.numero, a.loja_id, a.tipo, a.status, a.usa_areas,
            a.data_prevista, a.created_at,
            a.iniciada_em, a.contagem_finalizada_em, a.analise_iniciada_em,
            a.finalizada_em, a.cancelada_em
       FROM auditorias a
      WHERE a.id = $1`,
    [auditoriaId],
  );
  return rows[0] ?? null;
}

/**
 * Nome dos usuários citados numa lista de eventos — para rotular a timeline
 * (Fase 9, seção 11) sem alterar `eventosDaAuditoria`, que já é uma UNION de
 * três fontes e é reaproveitada pelo cálculo de jornada (mexer nela por
 * conveniência da timeline arriscaria o que já está em produção).
 */
export async function nomesDosUsuarios(usuarioIds, { client } = {}) {
  if (!usuarioIds.length) return new Map();
  const executor = client ?? pool;
  const { rows } = await executor.query(
    'SELECT id, nome FROM usuarios WHERE id = ANY($1::bigint[])',
    [usuarioIds],
  );
  return new Map(rows.map((r) => [Number(r.id), r.nome]));
}

/** Nome e ordem das áreas, para rotular as etapas sem um segundo round-trip. */
export async function areasDaAuditoria(auditoriaId, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT id, codigo, nome, ordem FROM auditoria_areas
      WHERE auditoria_id = $1 ORDER BY ordem, id`,
    [auditoriaId],
  );
  return rows;
}

// ---------------------------------------------------------------------------
// Persistência do derivado
// ---------------------------------------------------------------------------

/**
 * Grava (ou regrava) as sessões calculadas de uma auditoria.
 *
 * Duas coisas merecem atenção:
 *
 * · `SET LOCAL app.jornada_recalculo = 'on'` é o que destrava o gatilho
 *   `jornada_sessao_derivada`. `LOCAL` importa: o efeito morre com a
 *   transação, então uma conexão devolvida ao pool não sai por aí com a
 *   permissão ligada. Este é o único lugar do código-base que liga esse
 *   sinal, e é o que torna verdadeira a afirmação de que não existe caminho
 *   para escrever `segundos_ativo` à mão (seções 41 e 42).
 *
 * · As etapas são apagadas e reinseridas em vez de conciliadas. Um recálculo
 *   pode fazer uma etapa deixar de existir (a última leitura de uma área foi
 *   estornada), e um UPSERT deixaria a linha órfã para trás — um agregado que
 *   só cresce mente por acúmulo, que é o pior jeito de mentir.
 */
export async function salvarSessoes(auditoriaId, sessoes, { client } = {}) {
  const executor = client ?? pool;

  await executor.query("SET LOCAL app.jornada_recalculo = 'on'");

  // Sessões que sumiram do cálculo (participante removido, scans estornados)
  // não podem sobreviver: o CASCADE das etapas cuida das filhas.
  const usuarios = sessoes.map((s) => s.usuario_id);
  await executor.query(
    `DELETE FROM auditoria_jornada_sessoes
      WHERE auditoria_id = $1
        AND ($2::bigint[] = '{}' OR usuario_id <> ALL($2::bigint[]))`,
    [auditoriaId, usuarios],
  );

  const salvas = [];
  for (const sessao of sessoes) {
    const { rows } = await executor.query(
      `INSERT INTO auditoria_jornada_sessoes (
         auditoria_id, usuario_id, primeiro_evento_em, ultimo_evento_em,
         segundos_total, segundos_ativo, segundos_inativo, segundos_pausa,
         eventos, scans, produtos_distintos, areas, eventos_descartados,
         janela_inatividade_seg, versao_calculo, calculado_em
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15, now())
       ON CONFLICT (auditoria_id, usuario_id) DO UPDATE SET
         primeiro_evento_em = EXCLUDED.primeiro_evento_em,
         ultimo_evento_em   = EXCLUDED.ultimo_evento_em,
         segundos_total     = EXCLUDED.segundos_total,
         segundos_ativo     = EXCLUDED.segundos_ativo,
         segundos_inativo   = EXCLUDED.segundos_inativo,
         segundos_pausa     = EXCLUDED.segundos_pausa,
         eventos            = EXCLUDED.eventos,
         scans              = EXCLUDED.scans,
         produtos_distintos = EXCLUDED.produtos_distintos,
         areas              = EXCLUDED.areas,
         eventos_descartados= EXCLUDED.eventos_descartados,
         janela_inatividade_seg = EXCLUDED.janela_inatividade_seg,
         versao_calculo     = EXCLUDED.versao_calculo,
         calculado_em       = now()
       RETURNING id`,
      [
        auditoriaId, sessao.usuario_id, sessao.primeiro_evento_em, sessao.ultimo_evento_em,
        sessao.segundos_total, sessao.segundos_ativo, sessao.segundos_inativo,
        sessao.segundos_pausa, sessao.eventos, sessao.scans, sessao.produtos_distintos,
        sessao.areas, sessao.eventos_descartados, sessao.janela_inatividade_seg,
        VERSAO_CALCULO,
      ],
    );
    const sessaoId = rows[0].id;

    await executor.query('DELETE FROM auditoria_jornada_etapas WHERE sessao_id = $1', [sessaoId]);
    for (const etapa of sessao.etapas) {
      await executor.query(
        `INSERT INTO auditoria_jornada_etapas (
           sessao_id, escopo, chave, rotulo, ordem, iniciada_em, concluida_em,
           segundos_total, segundos_ativo, eventos, produtos_distintos
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          sessaoId, etapa.escopo, etapa.chave, etapa.rotulo, etapa.ordem,
          etapa.iniciada_em, etapa.concluida_em, etapa.segundos_total,
          etapa.segundos_ativo, etapa.eventos, etapa.produtos_distintos,
        ],
      );
    }
    salvas.push({ ...sessao, id: sessaoId });
  }

  return salvas;
}

/** As sessões já calculadas de uma auditoria, com quem é cada auditor. */
export async function sessoesDaAuditoria(auditoriaId, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT s.*, u.nome AS usuario_nome
       FROM auditoria_jornada_sessoes s
       JOIN usuarios u ON u.id = s.usuario_id
      WHERE s.auditoria_id = $1
      ORDER BY s.segundos_ativo DESC`,
    [auditoriaId],
  );
  return rows;
}

/** As etapas de um conjunto de sessões, em uma consulta só. */
export async function etapasDasSessoes(sessaoIds, { client } = {}) {
  if (!sessaoIds.length) return [];
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT * FROM auditoria_jornada_etapas
      WHERE sessao_id = ANY($1::bigint[])
      ORDER BY escopo, ordem, chave`,
    [sessaoIds],
  );
  return rows;
}

/**
 * Auditorias com eventos de um usuário que ainda não têm sessão calculada,
 * cuja sessão foi calculada por uma versão anterior da regra, ou que
 * receberam leitura DEPOIS do último cálculo.
 *
 * É o que o recálculo sob demanda consulta antes de montar "Meu Desempenho"
 * e a Central: as auditorias históricas nunca passaram pelo cálculo, e é
 * preciso saber quais sem varrer o banco inteiro toda vez. A terceira
 * condição existe porque uma auditoria aberta na tela no meio da contagem
 * ficava com a jornada parcial congelada para sempre — a versão batia, e
 * nada mais a mandava recalcular.
 */
export async function auditoriasPendentesDeCalculo({ usuarioId = null, limite = 50 } = {}) {
  const { rows } = await pool.query(
    `SELECT a.id
       FROM auditorias a
       JOIN auditoria_scans s ON s.auditoria_id = a.id
       LEFT JOIN (
         SELECT auditoria_id, min(calculado_em) AS calculado_em
           FROM auditoria_jornada_sessoes
          WHERE versao_calculo = $1
          GROUP BY auditoria_id
       ) j ON j.auditoria_id = a.id
      WHERE ($2::bigint IS NULL OR s.usuario_id = $2)
      GROUP BY a.id
     HAVING max(j.calculado_em) IS NULL
         OR max(s.registrado_em) > max(j.calculado_em)
      ORDER BY a.id DESC
      LIMIT $3`,
    [VERSAO_CALCULO, usuarioId, limite],
  );
  return rows.map((r) => Number(r.id));
}

export default {
  eventosDaAuditoria,
  transicoesDaAuditoria,
  contextoDaAuditoria,
  areasDaAuditoria,
  salvarSessoes,
  sessoesDaAuditoria,
  etapasDasSessoes,
  auditoriasPendentesDeCalculo,
  nomesDosUsuarios,
};
