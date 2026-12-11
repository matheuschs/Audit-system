import { query, withTransaction } from '../config/database.js';

/**
 * Entregas por canal — a fila (outbox) do motor de notificações.
 *
 * Uma linha por canal por notificação. É aqui que o retry acontece, e é por
 * isso que ele nunca duplica um aviso: reenviar um e-mail que falhou reprocessa
 * ESTA linha, sem tocar em `notificacoes`.
 *
 * O projeto não tem (nem quer) infraestrutura de fila dedicada — a decisão está
 * registrada em `jobs/notificacaoPoller.js` desde a Fase 8. Uma tabela com
 * `status = 'PENDENTE'` e um índice parcial cumprem o mesmo papel com o
 * Postgres que já existe, e ganham durabilidade de graça: uma fila em memória
 * perderia tudo num restart, e o aviso simplesmente nunca sairia.
 */

const COLUNAS = `
  id, notificacao_id, canal, destinatario, assunto, corpo, corpo_texto, status, tentativas,
  max_tentativas, proxima_tentativa_em, mensagem_erro, motivo_codigo, id_externo,
  enviada_em, created_at, anexo`;

export async function inserir(dados, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `INSERT INTO notificacao_envios
       (notificacao_id, canal, destinatario, assunto, corpo, status,
        mensagem_erro, motivo_codigo, corpo_texto, anexo, enviada_em)
     VALUES ($1, $2, $3, $4, $5, $6::varchar, $7, $8, $9, $10::jsonb,
             CASE WHEN $6::varchar = 'ENVIADA' THEN now() END)
     RETURNING ${COLUNAS}`,
    [
      dados.notificacaoId, dados.canal, dados.destinatario ?? null,
      dados.assunto ?? null, dados.corpo, dados.status ?? 'PENDENTE',
      dados.mensagemErro ?? null, dados.motivoCodigo ?? null, dados.corpoTexto ?? null,
      dados.anexo ? JSON.stringify(dados.anexo) : null,
    ],
  );
  return rows[0];
}

/**
 * Reserva um lote de trabalho.
 *
 * `FOR UPDATE SKIP LOCKED` mais a marcação imediata para `ENVIANDO` é o que
 * torna seguro rodar dois workers ao mesmo tempo: cada um leva linhas
 * diferentes em vez de os dois pegarem as mesmas e enviarem em dobro. Hoje o
 * backend roda em processo único e isso seria dispensável — mas o custo é uma
 * cláusula, e o dia em que subir uma segunda réplica não avisa antes.
 *
 * `ENVIANDO` também é o que impede o ciclo seguinte de reprocessar algo que
 * ainda está em voo quando o envio demora mais que o intervalo do worker.
 */
export async function reservarPendentes(canal, limite = 25) {
  return withTransaction(async (client) => {
    // Traz junto o que o envio precisa saber sobre o aviso: a rota (o push
    // abre uma tela ao ser clicado), o tipo (para o worker não gerar aviso de
    // falha sobre a própria falha) e o destinatário.
    const { rows } = await client.query(
      `SELECT ${COLUNAS.split(',').map((c) => `e.${c.trim()}`).join(', ')},
              n.url, n.tipo_codigo, n.titulo, n.destinatario_usuario_id
         FROM notificacao_envios e
         JOIN notificacoes n ON n.id = e.notificacao_id
        WHERE e.canal = $1
          AND e.status = 'PENDENTE'
          AND (e.proxima_tentativa_em IS NULL OR e.proxima_tentativa_em <= now())
        ORDER BY e.id
        LIMIT $2
        FOR UPDATE OF e SKIP LOCKED`,
      [canal, limite],
    );
    if (!rows.length) return [];

    await client.query(
      `UPDATE notificacao_envios
          SET status = 'ENVIANDO', tentativas = tentativas + 1
        WHERE id = ANY($1::bigint[])`,
      [rows.map((r) => r.id)],
    );

    return rows.map((r) => ({ ...r, tentativas: r.tentativas + 1 }));
  });
}

export async function marcarEnviada(id, idExterno) {
  const { rows } = await query(
    `UPDATE notificacao_envios
        SET status = 'ENVIADA', enviada_em = now(), id_externo = $2,
            mensagem_erro = NULL, proxima_tentativa_em = NULL
      WHERE id = $1
      RETURNING ${COLUNAS}`,
    [id, idExterno ?? null],
  );
  return rows[0] ?? null;
}

/**
 * Falhou: ou reagenda, ou desiste.
 *
 * A política de retry é uma escada fixa — 1, 5, 15, 60 minutos — não mais
 * exponencial: `tentativas` vai de 1 a `max_tentativas` (5 por padrão), e o
 * índice (tentativas - 1) escolhe o degrau; depois da escada, sempre 60min.
 * Insistir de imediato contra um provedor fora do ar só gera mais erro e pode
 * fazer o provedor bloquear a origem; esperar cada vez mais dá tempo de a
 * indisponibilidade passar sozinha.
 *
 * `permanente = true` (erro que retry nenhum resolveria: número sem WhatsApp,
 * payload rejeitado, destinatário inválido) pula direto para `FALHOU` na
 * primeira tentativa — não faz sentido gastar 5 tentativas tentando de novo
 * algo que o provedor já disse definitivamente que não aceita.
 *
 * Esgotadas as tentativas, vira `FALHOU` — que é um fim de linha honesto: o
 * aviso continua na central do destinatário, e o worker gera um evento de
 * sistema para o ADMIN saber que aquele canal não entregou.
 */
const ESCADA_RETRY_MINUTOS = [1, 5, 15, 60];

export async function registrarFalha(id, mensagemErro, { permanente = false } = {}) {
  // Indexação de array do Postgres exige que uma expressão composta (aqui,
  // um ARRAY[...]::int[] literal) fique entre parênteses antes do colchete —
  // sem eles, "ARRAY[...]::int[][idx]" é erro de sintaxe, não indexação.
  const degraus = `(ARRAY[${ESCADA_RETRY_MINUTOS.join(',')}]::int[])`;
  const { rows } = await query(
    `UPDATE notificacao_envios
        SET status = CASE
              WHEN $3::boolean OR tentativas >= max_tentativas THEN 'FALHOU' ELSE 'PENDENTE'
            END,
            mensagem_erro = $2,
            motivo_codigo = CASE WHEN $3::boolean THEN 'ERRO_PERMANENTE' ELSE motivo_codigo END,
            proxima_tentativa_em = CASE
              WHEN $3::boolean OR tentativas >= max_tentativas THEN NULL
              ELSE now() + (${degraus}[LEAST(tentativas, ${ESCADA_RETRY_MINUTOS.length})] || ' minutes')::interval
            END
      WHERE id = $1
      RETURNING ${COLUNAS}`,
    [id, String(mensagemErro ?? '').slice(0, 1000), permanente],
  );
  return rows[0] ?? null;
}

/**
 * Não havia para onde entregar (usuário sem inscrição de push, por exemplo).
 * Encerra sem retry: tentar de novo não faria aparecer um endereço que não
 * existe, e a linha fica registrada com o motivo para quem for investigar
 * "por que fulano não recebeu".
 */
export async function registrarDescarte(id, motivo, { motivoCodigo } = {}) {
  const { rows } = await query(
    `UPDATE notificacao_envios
        SET status = 'DESCARTADA', mensagem_erro = $2,
            motivo_codigo = COALESCE($3, motivo_codigo),
            proxima_tentativa_em = NULL
      WHERE id = $1
      RETURNING ${COLUNAS}`,
    [id, String(motivo ?? '').slice(0, 1000), motivoCodigo ?? null],
  );
  return rows[0] ?? null;
}

/**
 * Já saiu, na última hora, o aviso de "notificação não entregue" deste canal?
 * O título do aviso traz o canal (`Notificação não entregue (EMAIL)`).
 */
export async function avisoDeFalhaRecente(canal, minutos = 60) {
  const { rows } = await query(
    `SELECT 1 FROM notificacoes
      WHERE tipo_codigo = 'SISTEMA_ENVIO_FALHOU'
        AND titulo = $1
        AND created_at > now() - ($2::int * INTERVAL '1 minute')
      LIMIT 1`,
    [`Notificação não entregue (${canal})`, minutos],
  );
  return rows.length > 0;
}

/**
 * Devolve à fila os envios que ficaram presos em `ENVIANDO`.
 *
 * Acontece quando o processo morre no meio de um envio: a linha foi reservada,
 * ninguém a concluiu, e sem isto ela nunca mais seria tentada. Roda no início
 * de cada ciclo do worker.
 */
export async function liberarTravados(minutos = 15) {
  const { rowCount } = await query(
    `UPDATE notificacao_envios
        SET status = 'PENDENTE'
      WHERE status = 'ENVIANDO'
        AND updated_at < now() - ($1::int * INTERVAL '1 minute')`,
    [minutos],
  );
  return rowCount;
}

/**
 * Devolve à fila um envio que esgotou as tentativas. Só `FALHOU`: descartado
 * é "não havia para onde entregar", e reenviar não faria surgir o endereço.
 */
export async function reenviar(id) {
  const { rows } = await query(
    `UPDATE notificacao_envios
        SET status = 'PENDENTE', tentativas = 0, proxima_tentativa_em = NULL,
            mensagem_erro = NULL, motivo_codigo = NULL
      WHERE id = $1 AND status = 'FALHOU'
      RETURNING ${COLUNAS}`,
    [id],
  );
  return rows[0] ?? null;
}

export async function listarPorNotificacao(notificacaoId) {
  const { rows } = await query(
    `SELECT ${COLUNAS} FROM notificacao_envios
      WHERE notificacao_id = $1 ORDER BY canal`,
    [notificacaoId],
  );
  return rows;
}

export default {
  inserir,
  reservarPendentes,
  marcarEnviada,
  registrarFalha,
  registrarDescarte,
  avisoDeFalhaRecente,
  liberarTravados,
  reenviar,
  listarPorNotificacao,
};
