import { query } from '../config/database.js';

/**
 * Caixa de entrada de notificações e detecção de condições pendentes.
 *
 * Duas responsabilidades, como na Fase 8: as funções `listar*Vencidas`/
 * `listarParadasEmStatus` DETECTAM candidatas (leem `auditorias`/
 * `auditoria_status_historico`, nunca escrevem) e continuam exatamente como
 * eram — o que mudou não foi como se descobre uma auditoria parada, e sim para
 * onde o aviso vai depois. O resto é a caixa de entrada em `notificacoes`.
 *
 * A trilha de ENVIO por canal não está aqui: mora em
 * `notificacaoEnvio.repository.js`, porque é outra tabela e outro ciclo de
 * vida (uma notificação é criada uma vez; uma entrega é tentada várias).
 */

const CAMPOS = [
  'id', 'tipo_codigo', 'categoria', 'prioridade', 'destinatario_usuario_id',
  'titulo', 'resumo', 'entidade_tipo', 'entidade_id', 'auditoria_id', 'url',
  'dados_evento', 'evento_id', 'lida', 'lida_em', 'created_at',
];

const COLUNAS = CAMPOS.map((c) => `n.${c}`).join(', ');
const COLUNAS_SEM_ALIAS = CAMPOS.join(', ');

// --- detecção de condições (inalterada desde a Fase 8) ----------------------

/**
 * Auditorias `AGENDADA` cuja data prevista está a até `diasAntecedencia` dias
 * de chegar (ainda não vencida — esse é o papel de `listarAgendadasVencidas`
 * logo abaixo). Seção 19 do pedido: avisar ANTES do atraso, não só depois.
 */
export async function listarComPrazoProximo(diasAntecedencia) {
  const { rows } = await query(
    `SELECT a.id, a.numero, a.loja_id, a.data_prevista, a.status,
            l.regional_id, l.nome_loja, l.codigo_loja
       FROM auditorias a
       JOIN lojas l ON l.id = a.loja_id
      WHERE a.status = 'AGENDADA'
        AND a.data_prevista > CURRENT_DATE
        AND a.data_prevista <= CURRENT_DATE + $1::int`,
    [diasAntecedencia],
  );
  return rows;
}

/**
 * Auditorias `AGENDADA` cuja data prevista já passou de `diasGraca` dias sem a
 * contagem ter começado.
 */
export async function listarAgendadasVencidas(diasGraca) {
  const { rows } = await query(
    `SELECT a.id, a.numero, a.loja_id, a.data_prevista, a.status,
            l.regional_id, l.nome_loja, l.codigo_loja
       FROM auditorias a
       JOIN lojas l ON l.id = a.loja_id
      WHERE a.status = 'AGENDADA'
        AND a.data_prevista <= CURRENT_DATE - $1::int`,
    [diasGraca],
  );
  return rows;
}

/**
 * Auditorias que estão há mais de `dias` no `status` atual, contados a partir
 * da transição mais recente para esse status em `auditoria_status_historico` —
 * a única fonte que sabe "desde quando" um status parado começou, sem exigir
 * uma coluna de timestamp por status.
 */
export async function listarParadasEmStatus(status, dias) {
  const { rows } = await query(
    `SELECT a.id, a.numero, a.loja_id, a.data_prevista, a.status,
            l.regional_id, l.nome_loja, l.codigo_loja, ultima.created_at AS parada_desde
       FROM auditorias a
       JOIN lojas l ON l.id = a.loja_id
       JOIN LATERAL (
         SELECT created_at FROM auditoria_status_historico h
          WHERE h.auditoria_id = a.id AND h.status_novo = $1
          ORDER BY h.created_at DESC LIMIT 1
       ) ultima ON true
      WHERE a.status = $1
        AND ultima.created_at <= now() - ($2::int) * INTERVAL '1 day'`,
    [status, dias],
  );
  return rows;
}

// --- caixa de entrada ------------------------------------------------------

/**
 * Cria a notificação, ou não faz nada se aquele fato já foi notificado para
 * aquele destinatário.
 *
 * `ON CONFLICT DO NOTHING` é a defesa de idempotência inteira (ver
 * `chaveDedupe.js`): devolve `null` quando a linha já existia, e é assim que o
 * chamador sabe que não deve enfileirar envio nenhum.
 */
export async function inserir(dados, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `INSERT INTO notificacoes
       (tipo_codigo, categoria, prioridade, destinatario_usuario_id, titulo, resumo,
        entidade_tipo, entidade_id, auditoria_id, url, dados_evento, evento_id, chave_dedupe)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13)
     ON CONFLICT (chave_dedupe) DO NOTHING
     RETURNING id, tipo_codigo, prioridade, destinatario_usuario_id, evento_id, created_at`,
    [
      dados.tipoCodigo, dados.categoria, dados.prioridade, dados.destinatarioUsuarioId,
      dados.titulo, dados.resumo, dados.entidadeTipo, dados.entidadeId ?? null,
      dados.auditoriaId ?? null, dados.url ?? null,
      dados.dadosEvento ? JSON.stringify(dados.dadosEvento) : null,
      dados.eventoId ?? null,
      dados.chaveDedupe,
    ],
  );
  return rows[0] ?? null;
}

/**
 * Monta o WHERE da caixa de entrada. Sempre ancorado no destinatário — nunca
 * existe listagem de notificação que não seja "as minhas".
 */
function filtros(usuarioId, { situacao, categoria, prioridade } = {}) {
  const condicoes = ['n.destinatario_usuario_id = $1'];
  const parametros = [usuarioId];

  if (situacao === 'NAO_LIDAS') condicoes.push('NOT n.lida');
  if (situacao === 'LIDAS') condicoes.push('n.lida');

  if (categoria) {
    parametros.push(categoria);
    condicoes.push(`n.categoria = $${parametros.length}`);
  }
  if (prioridade) {
    parametros.push(prioridade);
    condicoes.push(`n.prioridade = $${parametros.length}`);
  }

  return { sql: condicoes.join(' AND '), parametros };
}

export async function listarInbox(usuarioId, opcoes = {}) {
  const { sql, parametros } = filtros(usuarioId, opcoes);
  const limite = Math.min(Number(opcoes.limite) || 20, 100);
  const offset = Math.max(Number(opcoes.offset) || 0, 0);

  parametros.push(limite, offset);
  const { rows } = await query(
    `SELECT ${COLUNAS}
       FROM notificacoes n
      WHERE ${sql}
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT $${parametros.length - 1} OFFSET $${parametros.length}`,
    parametros,
  );
  return rows;
}

export async function contarInbox(usuarioId, opcoes = {}) {
  const { sql, parametros } = filtros(usuarioId, opcoes);
  const { rows } = await query(
    `SELECT count(*)::int AS total FROM notificacoes n WHERE ${sql}`,
    parametros,
  );
  return rows[0].total;
}

/**
 * Todos os contadores do sino e das abas numa consulta só.
 *
 * Uma query em vez de sete: o painel abre com sete números na tela e sete
 * viagens ao banco a cada abertura seria desperdício puro — e, pior, números
 * calculados em instantes diferentes podem não somar entre si.
 */
export async function contadores(usuarioId) {
  const { rows } = await query(
    `SELECT
       count(*) FILTER (WHERE NOT lida)::int                              AS nao_lidas,
       count(*) FILTER (WHERE lida)::int                                  AS lidas,
       count(*)::int                                                      AS todas,
       count(*) FILTER (WHERE prioridade = 'CRITICA' AND NOT lida)::int    AS criticas,
       count(*) FILTER (WHERE categoria = 'AUDITORIA' AND NOT lida)::int   AS auditorias,
       count(*) FILTER (WHERE categoria = 'ESTOQUE' AND NOT lida)::int     AS estoque,
       count(*) FILTER (WHERE categoria = 'SISTEMA' AND NOT lida)::int     AS sistema,
       count(*) FILTER (WHERE categoria = 'USUARIO' AND NOT lida)::int     AS usuarios
     FROM notificacoes
     WHERE destinatario_usuario_id = $1`,
    [usuarioId],
  );
  return rows[0];
}

/**
 * Marca como lida. O `destinatario_usuario_id` no WHERE não é redundante com a
 * checagem do service: é a garantia de que nenhuma requisição consegue marcar
 * como lida a notificação de outra pessoa, mesmo que passe um id qualquer.
 */
export async function marcarLida(id, usuarioId) {
  const { rows } = await query(
    `UPDATE notificacoes
        SET lida = TRUE, lida_em = now()
      WHERE id = $1 AND destinatario_usuario_id = $2 AND NOT lida
      RETURNING ${COLUNAS_SEM_ALIAS}`,
    [id, usuarioId],
  );
  return rows[0] ?? null;
}

export async function marcarTodasLidas(usuarioId) {
  const { rowCount } = await query(
    `UPDATE notificacoes
        SET lida = TRUE, lida_em = now()
      WHERE destinatario_usuario_id = $1 AND NOT lida`,
    [usuarioId],
  );
  return rowCount;
}

export async function obterPorId(id, usuarioId) {
  const { rows } = await query(
    `SELECT ${COLUNAS} FROM notificacoes n
      WHERE n.id = $1 AND n.destinatario_usuario_id = $2`,
    [id, usuarioId],
  );
  return rows[0] ?? null;
}

/**
 * Histórico administrativo de uma auditoria (permissão `notificacao.visualizar`)
 * — o que foi avisado, para quem, por qual canal e com que resultado.
 */
export async function listarDaAuditoria(auditoriaId) {
  const { rows } = await query(
    `SELECT n.id, n.tipo_codigo, n.prioridade, n.titulo, n.created_at,
            n.destinatario_usuario_id, u.nome AS destinatario_nome,
            e.canal, e.status, e.tentativas, e.mensagem_erro, e.id_externo, e.enviada_em
       FROM notificacoes n
       JOIN usuarios u ON u.id = n.destinatario_usuario_id
       LEFT JOIN notificacao_envios e ON e.notificacao_id = n.id
      WHERE n.auditoria_id = $1
      ORDER BY n.created_at DESC, e.canal
      LIMIT 200`,
    [auditoriaId],
  );
  return rows;
}

/**
 * Histórico administrativo por evento (aba "Regras de envio" > Envios,
 * `notificacao.regras_gerenciar`) — o destino vem mascarado aqui mesmo no
 * SQL, não só na serialização, para nunca existir um caminho que devolva o
 * e-mail/telefone completo por engano.
 */
const DESTINO_MASCARADO_SQL = `
  CASE
    WHEN e.canal = 'EMAIL' THEN regexp_replace(e.destinatario, '^(.).*(@.*)$', '\\1***\\2')
    WHEN e.canal = 'WHATSAPP' THEN CASE WHEN e.destinatario IS NULL THEN NULL
      ELSE '***' || right(e.destinatario, 4) END
    ELSE NULL
  END`;

function filtrosEnvios({
  tipoCodigo, canal, status, busca, de, ate,
}) {
  const condicoes = [];
  const parametros = [];
  const add = (sql, valor) => { parametros.push(valor); condicoes.push(sql.replace('?', `$${parametros.length}`)); };
  if (tipoCodigo) add('n.tipo_codigo = ?', tipoCodigo);
  if (canal) add('e.canal = ?', canal);
  if (status) add('e.status = ?', status);
  if (busca) add('u.nome ILIKE ?', `%${busca}%`);
  if (de) add('n.created_at >= ?::date', de);
  if (ate) add("n.created_at < (?::date + INTERVAL '1 day')", ate);
  return {
    where: condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : '',
    parametros,
  };
}

export async function listarEnviosAdmin({ limite = 100, offset = 0, ...filtros } = {}) {
  const { where, parametros } = filtrosEnvios(filtros);
  const tamanho = Math.min(Number(limite) || 100, 200);
  const base = `FROM notificacoes n
       JOIN usuarios u ON u.id = n.destinatario_usuario_id
       LEFT JOIN notificacao_envios e ON e.notificacao_id = n.id
       ${where}`;

  const [{ rows }, { rows: total }] = await Promise.all([
    query(
      `SELECT n.id, n.tipo_codigo, n.prioridade, n.titulo, n.created_at, n.evento_id,
              n.destinatario_usuario_id, u.nome AS destinatario_nome,
              e.id AS envio_id, e.canal, e.status, e.tentativas, e.motivo_codigo,
              e.mensagem_erro, e.assunto, e.enviada_em,
              ${DESTINO_MASCARADO_SQL} AS destino_mascarado
         ${base}
        ORDER BY n.created_at DESC, e.canal
        LIMIT $${parametros.length + 1} OFFSET $${parametros.length + 2}`,
      [...parametros, tamanho, Math.max(Number(offset) || 0, 0)],
    ),
    query(`SELECT count(*)::int AS total ${base}`, parametros),
  ]);
  return { linhas: rows, total: total[0].total };
}

/**
 * Visão geral para decidir onde há excesso ou falha: totais por situação e
 * canal, e quem mais recebe (e-mail) no período.
 */
export async function resumoEnviosAdmin({ de, ate } = {}) {
  const { where, parametros } = filtrosEnvios({ de, ate });
  const base = `FROM notificacoes n
       JOIN usuarios u ON u.id = n.destinatario_usuario_id
       JOIN notificacao_envios e ON e.notificacao_id = n.id
       ${where}`;
  const [porStatus, topDestinatarios, topEventos] = await Promise.all([
    query(`SELECT e.canal, e.status, count(*)::int AS total ${base} GROUP BY 1, 2`, parametros),
    query(
      `SELECT u.id, u.nome, count(*)::int AS total ${base}
         ${where ? 'AND' : 'WHERE'} e.canal = 'EMAIL'
        GROUP BY u.id, u.nome ORDER BY total DESC, u.nome LIMIT 5`,
      parametros,
    ),
    query(
      `SELECT n.tipo_codigo, count(*)::int AS total ${base}
         ${where ? 'AND' : 'WHERE'} e.canal = 'EMAIL'
        GROUP BY n.tipo_codigo ORDER BY total DESC LIMIT 5`,
      parametros,
    ),
  ]);
  return {
    porStatus: porStatus.rows,
    topDestinatarios: topDestinatarios.rows,
    topEventos: topEventos.rows,
  };
}

export default {
  listarComPrazoProximo,
  listarAgendadasVencidas,
  listarParadasEmStatus,
  inserir,
  listarInbox,
  contarInbox,
  contadores,
  marcarLida,
  marcarTodasLidas,
  obterPorId,
  listarDaAuditoria,
  listarEnviosAdmin,
  resumoEnviosAdmin,
};
