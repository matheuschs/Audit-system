import {
  EVENTOS, CANAL, ORIGEM,
} from '../../backend/src/services/notificacao/catalogoEventos.js';
import { canaisPadraoDe } from '../../backend/src/services/notificacao/catalogo/comuns.js';

/**
 * Backfill de regras administrativas de envio, a partir do padrão que já
 * existia em código.
 *
 * Até esta entrega, "quem recebe" (evento.destinatarios) e "por qual canal"
 * (CANAIS_POR_PRIORIDADE.sempre) eram decisões fixas no catálogo. Este seed
 * converte esse padrão em linhas de `notificacao_regras` — preservando
 * EXATAMENTE o comportamento anterior no primeiro deploy desta entrega, para
 * que nenhum destinatário deixe de receber algo que já recebia.
 *
 * Roda só UMA VEZ por evento: `notificacao_tipos.regras_inicializadas_em`
 * marca "já convertido". Depois disso, o catálogo deixa de ser consultado
 * para essa decisão — a tela "Regras de envio" manda, e uma regra que o admin
 * apagar NUNCA é recriada por este seed. Um evento novo do catálogo (sem
 * `regras_inicializadas_em`) ainda ganha o backfill normalmente, para nascer
 * funcional em vez de silencioso.
 *
 * Tradução de origem do catálogo -> alvo da regra:
 *   PARTICIPANTES(papeis)  -> uma regra PARTICIPANTE por papel
 *   PERFIL_DA_LOJA / PERFIL_GLOBAL -> uma regra PERFIL
 *   USUARIO_DO_CONTEXTO(campo)     -> uma regra RELACAO (o mesmo mecanismo,
 *                                      agora configurável em vez de fixo)
 */
export const nome = 'regras de envio (backfill do catálogo)';

function alvosDoEvento(evento) {
  const alvos = [];
  for (const regra of evento.destinatarios ?? []) {
    if (regra.origem === ORIGEM.PARTICIPANTES) {
      for (const papel of regra.papeis) alvos.push({ alvoTipo: 'PARTICIPANTE', alvoValor: papel });
    } else if (regra.origem === ORIGEM.PERFIL_DA_LOJA || regra.origem === ORIGEM.PERFIL_GLOBAL) {
      alvos.push({ alvoTipo: 'PERFIL', alvoValor: regra.perfil });
    } else if (regra.origem === ORIGEM.USUARIO_DO_CONTEXTO) {
      alvos.push({ alvoTipo: 'RELACAO', alvoValor: regra.campo });
    }
  }
  return alvos;
}

export async function executar(client, log) {
  const { rows: pendentes } = await client.query(
    `SELECT codigo FROM notificacao_tipos WHERE regras_inicializadas_em IS NULL`,
  );
  const codigosPendentes = new Set(pendentes.map((r) => r.codigo));
  if (!codigosPendentes.size) {
    log('nenhum evento novo para inicializar (todos já têm regras convertidas)');
    return;
  }

  let regrasCriadas = 0;
  let eventosInicializados = 0;

  for (const evento of EVENTOS) {
    if (!codigosPendentes.has(evento.codigo)) continue;

    const sempre = canaisPadraoDe(evento);
    const canalPush = sempre.includes(CANAL.PUSH);
    const canalEmail = sempre.includes(CANAL.EMAIL);
    const canalWhatsapp = sempre.includes(CANAL.WHATSAPP);

    // Eventos INFORMATIVA têm `sempre = [CENTRAL]` só — nenhum canal externo
    // por padrão. Sem isso a regra nasceria com os três canais desligados, o
    // que a constraint `notificacao_regra_algum_canal` recusa (com razão:
    // uma regra sem nenhum canal não tem efeito nenhum). A central continua
    // entregando de qualquer forma, incondicionalmente — não depende de regra.
    if (!canalPush && !canalEmail && !canalWhatsapp) {
      await client.query(
        `UPDATE notificacao_tipos SET regras_inicializadas_em = now() WHERE codigo = $1`,
        [evento.codigo],
      );
      eventosInicializados += 1;
      continue;
    }

    for (const alvo of alvosDoEvento(evento)) {
      // ON CONFLICT DO NOTHING: se o admin já criou manualmente uma regra
      // idêntica antes deste seed rodar (ordem de deploy incomum), preserva
      // a dele em vez de sobrescrever.
      const { rowCount } = await client.query(
        `INSERT INTO notificacao_regras
           (tipo_codigo, alvo_tipo, alvo_valor, canal_push, canal_email, canal_whatsapp)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (tipo_codigo, alvo_tipo, alvo_valor) DO NOTHING`,
        [evento.codigo, alvo.alvoTipo, alvo.alvoValor, canalPush, canalEmail, canalWhatsapp],
      );
      regrasCriadas += rowCount;
    }

    await client.query(
      `UPDATE notificacao_tipos SET regras_inicializadas_em = now() WHERE codigo = $1`,
      [evento.codigo],
    );
    eventosInicializados += 1;
  }

  log(`${eventosInicializados} evento(s) inicializado(s), ${regrasCriadas} regra(s) criada(s)`);
}
