/**
 * Traz o histórico de `auditoria_notificacoes` (Fase 8) para o motor novo.
 *
 * A tabela antiga NÃO é apagada. O código para de escrever nela a partir daqui,
 * mas ela continua na base como prova independente do que foi enviado antes
 * desta migration — se o backfill abaixo estiver errado de alguma forma que só
 * apareça meses depois, o original ainda está lá para comparar. Removê-la é
 * assunto de uma limpeza futura, deliberada, depois de a conferência bater.
 *
 * Uma linha antiga é uma TENTATIVA DE ENVIO; uma linha nova de `notificacoes` é
 * um AVISO. Não é 1:1: quando o mesmo aviso saiu por e-mail e por push, havia
 * duas linhas antigas e deve haver um aviso só, com duas entregas. O
 * agrupamento por hora reconstrói isso — os dois canais do mesmo disparo saíam
 * no mesmo ciclo do poller, e o cooldown entre dois avisos iguais é de 24h por
 * padrão, então "mesma auditoria + mesmo tipo + mesmo destinatário + mesma
 * hora" identifica um disparo sem risco real de colapsar dois avisos legítimos.
 *
 * Tudo entra como NÃO LIDO: não há como saber se a pessoa leu o e-mail, e
 * marcar como lido um aviso que talvez tenha passado batido seria inventar
 * informação. Quem tiver histórico antigo verá o sino cheio uma vez e usará o
 * "marcar todas como lidas".
 */

export const shorthands = undefined;

// Os quatro tipos antigos ganham prefixo de categoria no catálogo novo
// (AUDITORIA_*), porque agora convivem com eventos de ESTOQUE, USUARIO e
// SISTEMA e o código sozinho precisa dizer de onde o aviso veio.
const TIPOS_LEGADO = `
  ('AUDITORIA_AGENDADA_VENCIDA',      'AGENDADA_VENCIDA',      'ATENCAO',
   'Auditoria agendada cuja data prevista passou sem a contagem começar.',
   '/auditorias/%s',                'Auditoria %s está agendada e não iniciou'),
  ('AUDITORIA_CONTAGEM_PARADA',       'CONTAGEM_PARADA',       'ATENCAO',
   'Auditoria em contagem há dias sem ser encerrada.',
   '/auditorias/%s',                'Contagem da auditoria %s parada há dias'),
  ('AUDITORIA_APROVACAO_PENDENTE',    'APROVACAO_PENDENTE',    'IMPORTANTE',
   'Auditoria aguardando decisão de aprovação.',
   '/auditorias/%s/encerramento',   'Auditoria %s aguardando aprovação'),
  ('AUDITORIA_JUSTIFICATIVA_PENDENTE','JUSTIFICATIVA_PENDENTE','ATENCAO',
   'Auditoria aguardando justificativa de divergência.',
   '/auditorias/%s/divergencias',   'Auditoria %s aguardando justificativa')
`;

export async function up(pgm) {
  pgm.sql(`
    -- Os tipos precisam existir antes das notificações que os referenciam. O
    -- seed (db/seeds/05_notificacao_tipos.js) recria todos os ~30 a partir do
    -- catálogo em código; aqui entram só estes quatro, e apenas para a chave
    -- estrangeira do backfill ter alvo mesmo num banco que ainda não rodou o
    -- seed novo.
    INSERT INTO notificacao_tipos (codigo, categoria, prioridade_padrao, obrigatorio, descricao)
    SELECT t.codigo, 'AUDITORIA', t.prioridade, FALSE, t.descricao
      FROM (VALUES ${TIPOS_LEGADO}) AS t(codigo, tipo_antigo, prioridade, descricao, url, titulo)
    ON CONFLICT (codigo) DO NOTHING;

    WITH mapa AS (
      SELECT * FROM (VALUES ${TIPOS_LEGADO})
        AS t(codigo, tipo_antigo, prioridade, descricao, url, titulo)
    ),
    disparos AS (
      SELECT
        an.auditoria_id,
        an.tipo                                   AS tipo_antigo,
        an.destinatario_usuario_id,
        date_trunc('hour', an.enviada_em)         AS janela,
        min(an.enviada_em)                        AS ocorrido_em
      FROM auditoria_notificacoes an
      GROUP BY 1, 2, 3, 4
    ),
    avisos AS (
      INSERT INTO notificacoes (
        tipo_codigo, categoria, prioridade, destinatario_usuario_id,
        titulo, resumo, entidade_tipo, entidade_id, auditoria_id, url,
        dados_evento, chave_dedupe, lida, created_at
      )
      SELECT
        m.codigo,
        'AUDITORIA',
        m.prioridade,
        d.destinatario_usuario_id,
        format(m.titulo, a.numero),
        m.descricao,
        'auditoria',
        d.auditoria_id,
        d.auditoria_id,
        format(m.url, d.auditoria_id::text),
        jsonb_build_object('numero', a.numero, 'origem', 'backfill-fase-8'),
        -- Mesmo formato de chave que o motor novo usa, com a janela de tempo
        -- no lugar da ocorrência: ver services/notificacao/chaveDedupe.js.
        m.codigo || ':auditoria:' || d.auditoria_id || ':' || d.destinatario_usuario_id
          || ':legado' || extract(epoch FROM d.janela)::bigint,
        FALSE,
        d.ocorrido_em
      FROM disparos d
      JOIN mapa m       ON m.tipo_antigo = d.tipo_antigo
      JOIN auditorias a ON a.id = d.auditoria_id
      ON CONFLICT (chave_dedupe) DO NOTHING
      RETURNING id, chave_dedupe
    )
    INSERT INTO notificacao_envios (
      notificacao_id, canal, destinatario, assunto, corpo,
      status, tentativas, enviada_em, mensagem_erro, created_at
    )
    SELECT
      av.id,
      an.canal,
      an.destinatario_email,
      NULL,
      -- O corpo original não foi guardado pela Fase 8 (era montado em memória
      -- a cada ciclo). O que dá para reconstruir com honestidade é o título.
      format(m.titulo, a.numero),
      an.status,
      1,
      CASE WHEN an.status = 'ENVIADA' THEN an.enviada_em END,
      an.mensagem_erro,
      an.enviada_em
    FROM auditoria_notificacoes an
    JOIN mapa m       ON m.tipo_antigo = an.tipo
    JOIN auditorias a ON a.id = an.auditoria_id
    JOIN avisos av ON av.chave_dedupe =
      m.codigo || ':auditoria:' || an.auditoria_id || ':' || an.destinatario_usuario_id
        || ':legado' || extract(epoch FROM date_trunc('hour', an.enviada_em))::bigint;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DELETE FROM notificacoes
     WHERE dados_evento->>'origem' = 'backfill-fase-8';
  `);
}
