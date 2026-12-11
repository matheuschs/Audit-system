import { randomUUID } from 'node:crypto';
import { withTransaction } from '../../config/database.js';
import { CHAVES } from '../../config/parametros.js';
import { getLogger } from '../../config/logger.js';
import notificacaoRepo from '../../repositories/notificacao.repository.js';
import envioRepo from '../../repositories/notificacaoEnvio.repository.js';
import preferenciaRepo from '../../repositories/notificacaoPreferencia.repository.js';
import configService from '../config/configService.js';
import { CANAL, EVENTOS_DESCONTINUADOS, EVENTOS_POLLED, definicao } from './catalogoEventos.js';
import { dataHoraBR } from './catalogo/comuns.js';
import { chaveDedupe, ocorrenciaDeJanela } from './chaveDedupe.js';
import destinatarioService from './destinatarioService.js';
import regraService from './regraService.js';
import { podarContexto, podeVerDivergencia } from './contextoSeguro.js';
import { montarEmail, montarTexto } from './templates/layoutEmail.js';
import { paraEnvio as telefoneParaEnvio } from './telefone.js';

/**
 * Motor de emissão de notificações.
 *
 * Recebe "aconteceu tal fato, com tal contexto" e transforma isso em avisos na
 * caixa de entrada mais entregas enfileiradas por canal. É o único lugar do
 * sistema que escreve em `notificacoes`.
 *
 * O que ele NÃO faz é igualmente importante: não fala com provedor nenhum. Um
 * envio de e-mail leva centenas de milissegundos e pode falhar; fazer isso
 * dentro da transação que finaliza uma auditoria colocaria a lentidão e a
 * instabilidade de um serviço externo no caminho crítico de uma operação de
 * negócio. Aqui só se gravam INSERTs no mesmo Postgres que a transação já está
 * usando — o `canalWorker` entrega depois.
 */

// ---------------------------------------------------------------------------

/**
 * Emite um evento SYNC dentro da transação de quem chamou.
 *
 * Protegido por SAVEPOINT, e essa é a decisão mais importante deste arquivo.
 * Sem ele, qualquer erro aqui (uma coluna que mudou, um destinatário
 * inesperado, um template com bug) abortaria a transação inteira do chamador —
 * e uma falha no sistema de AVISOS impediria a auditoria de mudar de status.
 * Notificação é consequência do fato, nunca condição dele: se a emissão falhar,
 * o fato permanece, o erro vai para o log e a vida segue.
 *
 * @param {import('pg').PoolClient} client transação já aberta pelo chamador
 * @param {object} opcoes
 * @param {string} opcoes.tipoCodigo  código do catálogo
 * @param {object} opcoes.contexto    dados que os templates e destinatários usam
 * @param {string} opcoes.ocorrencia  o que prova que o fato ocorreu uma vez
 *                                    (ver chaveDedupe.js) — capture UMA vez e reuse
 */
export async function emitir(client, { tipoCodigo, contexto, ocorrencia }) {
  if (!client) throw new Error('emitir() exige um client de transação.');
  // Justificativa/aprovação saíram do fluxo (18/11/2026): um caminho antigo que
  // ainda tente emitir um desses eventos não gera aviso nem quebra a transação.
  if (EVENTOS_DESCONTINUADOS.has(tipoCodigo)) return { criadas: 0, ignoradas: 0, envios: 0 };

  await client.query('SAVEPOINT notificacao_emissao');
  try {
    const resultado = await gravar(client, { tipoCodigo, contexto, ocorrencia });
    await client.query('RELEASE SAVEPOINT notificacao_emissao');
    return resultado;
  } catch (erro) {
    await client.query('ROLLBACK TO SAVEPOINT notificacao_emissao');
    await client.query('RELEASE SAVEPOINT notificacao_emissao');
    getLogger().error(
      { erro, tipoCodigo },
      'notificação: falha ao emitir evento (o fato de negócio foi preservado)',
    );
    return { criadas: 0, ignoradas: 0, envios: 0, erro: erro.message };
  }
}

/** Abre a própria transação — para quem emite fora de um fluxo transacional. */
export function emitirIsolado(opcoes) {
  return withTransaction((client) => emitir(client, opcoes));
}

async function gravar(client, { tipoCodigo, contexto, ocorrencia }) {
  const evento = definicao(tipoCodigo);
  const contadores = { criadas: 0, ignoradas: 0, envios: 0 };

  const destinatarios = await destinatarioService.resolver(evento, contexto, { client });
  if (!destinatarios.length) return contadores;

  getLogger().info(
    { tipoCodigo: evento.codigo, destinatarios: destinatarios.length },
    'notification.event_created',
  );

  const [liberados, concessoes] = await Promise.all([
    regraService.canaisLiberadosPelaEmpresa(evento, contexto),
    regraService.resolverConcessoes(evento, contexto, { client }),
  ]);
  const desligados = await preferenciaRepo.canaisDesligados(
    destinatarios.map((d) => d.id), { client },
  );

  // Conteúdo renderizado UMA vez por classe de destinatário (completo x
  // restrito pela contagem cega), aqui, e gravado junto com o envio. Só o
  // e-mail é montado por destinatário (a saudação leva o nome). O worker
  // roda minutos depois: reconsultar a auditoria naquele momento produziria uma
  // mensagem contando um estado diferente do que a pessoa viu na central, além
  // de arriscar vazar um número que na hora da emissão ainda era permitido.
  const conteudoCompleto = renderizar(evento, contexto);
  const contextoRestrito = podarContexto(contexto);
  const conteudoRestrito = renderizar(evento, contextoRestrito);

  // Um evento_id por emissão — todos os destinatários desta chamada
  // compartilham o mesmo valor. É o que permite provar (seção 29 do pedido)
  // que FINALIZADA -> REABERTA -> FINALIZADA são três ocorrências distintas e
  // rastreáveis separadamente, mesmo reaproveitando os mesmos destinatários.
  const eventoId = randomUUID();
  const canais = [CANAL.CENTRAL, CANAL.EMAIL, CANAL.WHATSAPP, CANAL.PUSH];

  for (const destinatario of destinatarios) {
    const completo = podeVerDivergencia(destinatario);
    const conteudo = completo ? conteudoCompleto : conteudoRestrito;
    const contextoDoDestinatario = completo ? contexto : contextoRestrito;

    const notificacao = await notificacaoRepo.inserir({
      tipoCodigo: evento.codigo,
      categoria: evento.categoria,
      prioridade: evento.prioridadePadrao,
      destinatarioUsuarioId: destinatario.id,
      titulo: conteudo.titulo,
      resumo: conteudo.resumo,
      entidadeTipo: conteudo.entidade.tipo,
      entidadeId: conteudo.entidade.id,
      auditoriaId: contexto.auditoria?.id ?? null,
      url: conteudo.url,
      dadosEvento: contexto.dados ?? null,
      eventoId,
      chaveDedupe: chaveDedupe({
        tipoCodigo: evento.codigo,
        entidadeTipo: conteudo.entidade.tipo,
        entidadeId: conteudo.entidade.id,
        usuarioId: destinatario.id,
        ocorrencia,
      }),
    }, { client });

    // Já existia: este fato já foi notificado a esta pessoa. Não recria nada,
    // e principalmente não enfileira envio de novo.
    if (!notificacao) {
      contadores.ignoradas += 1;
      continue;
    }
    contadores.criadas += 1;
    getLogger().info(
      { tipoCodigo: evento.codigo, usuarioId: destinatario.id, eventoId },
      'notification.created',
    );

    for (const canal of canais) {
      const envio = montarEnvio({
        canal, conteudo, destinatario, liberados, concessoes, desligados,
        evento, contexto: contextoDoDestinatario,
      });
      if (!envio) continue;

      await envioRepo.inserir({ notificacaoId: notificacao.id, ...envio }, { client });
      contadores.envios += 1;
    }
  }

  return contadores;
}

function renderizar(evento, contexto) {
  const titulo = evento.titulo(contexto);

  return {
    titulo,
    resumo: evento.resumo(contexto),
    entidade: evento.entidade(contexto) ?? { tipo: 'sistema', id: null },
    url: evento.url(contexto),
    whatsapp: evento.whatsapp?.(contexto) ?? titulo,
    emailAssunto: evento.emailAssunto?.(contexto) ?? titulo,
  };
}

/**
 * HTML e texto do e-mail para UM destinatário. O contexto já chega podado pela
 * contagem cega quando o destinatário não pode ver divergência: o template
 * nunca recebe o que não deve mostrar, em vez de esconder depois.
 */
function renderizarEmail(evento, contexto, destinatario, titulo) {
  const blocos = evento.emailBlocos?.(contexto) ?? {};
  const saudacao = destinatario.nome ? `Olá, ${destinatario.nome}.` : 'Olá.';
  const dados = {
    titulo,
    prioridade: evento.prioridadePadrao,
    blocos,
    saudacao,
    ocorridoEm: dataHoraBR(new Date()),
  };
  return { html: montarEmail(dados), texto: montarTexto(dados) };
}

/**
 * Decide o que gravar para um canal — ou nada.
 *
 * Três desfechos possíveis, e a diferença entre eles é o que torna o histórico
 * útil em vez de enganoso:
 *
 * · `null`        — o canal não se aplica (empresa não ligou, regra do admin
 *                   não concede). Não gera linha: registrar "não enviado
 *                   porque ninguém configurou" encheria a tabela de não-eventos.
 * · `DESCARTADA`  — deveria ter ido, mas não havia endereço (`motivoCodigo`
 *                   explica por quê). Isso É informação: alguém precisa saber
 *                   que o gestor não tem telefone cadastrado, senão a ausência
 *                   de aviso parece um bug do sistema.
 * · `PENDENTE`    — vai para a fila.
 */
function montarEnvio({
  canal, conteudo, destinatario, liberados, concessoes, desligados, evento, contexto,
}) {
  if (canal === CANAL.CENTRAL) {
    // A central é a própria linha da caixa de entrada; o envio existe só para
    // o histórico ficar simétrico entre os canais. Incondicional, como sempre.
    return { canal, destinatario: null, corpo: conteudo.resumo, status: 'ENVIADA' };
  }

  if (!liberados.get(canal)) return null;
  if (!regraService.concedeCanal(concessoes, destinatario.id, canal)) return null;

  // Veto do administrador: a regra concede o canal, mas esta pessoa foi
  // silenciada nele (`notificacao_preferencias_canal.habilitado = false`).
  // Fica registrado como DESCARTADA para o histórico explicar a ausência.
  if (desligados?.has(`${destinatario.id}:${canal}`)) {
    return {
      canal, corpo: conteudo.resumo, status: 'DESCARTADA', motivoCodigo: 'CANAL_DESLIGADO',
      mensagemErro: 'Canal desligado para este usuário pelo administrador.',
    };
  }

  if (canal === CANAL.EMAIL) {
    if (!destinatario.email) {
      return {
        canal, corpo: conteudo.resumo, status: 'DESCARTADA', motivoCodigo: 'SEM_CONTATO',
        mensagemErro: 'Usuário sem e-mail cadastrado.',
      };
    }
    const { html, texto } = renderizarEmail(evento, contexto, destinatario, conteudo.titulo);
    return {
      canal,
      destinatario: destinatario.email,
      assunto: conteudo.emailAssunto,
      corpo: html,
      corpoTexto: texto,
      anexo: evento.anexoEmail?.(contexto) ?? null,
      status: 'PENDENTE',
    };
  }

  if (canal === CANAL.WHATSAPP) {
    const telefone = telefoneParaEnvio(destinatario.telefone);
    if (!telefone) {
      return {
        canal, corpo: conteudo.whatsapp, status: 'DESCARTADA',
        motivoCodigo: destinatario.telefone ? 'TELEFONE_INVALIDO' : 'SEM_CONTATO',
        mensagemErro: destinatario.telefone
          ? `Telefone inválido para WhatsApp: ${destinatario.telefone}`
          : 'Usuário sem telefone cadastrado.',
      };
    }
    return { canal, destinatario: telefone, corpo: conteudo.whatsapp, status: 'PENDENTE' };
  }

  if (canal === CANAL.PUSH) {
    // O endereço do push não é do usuário, e sim de cada navegador inscrito —
    // o worker resolve isso com `pushService`, que pode encontrar zero ou
    // várias inscrições.
    return {
      canal,
      destinatario: String(destinatario.id),
      assunto: conteudo.titulo,
      corpo: conteudo.resumo,
      status: 'PENDENTE',
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Eventos POLLED — condições de tempo, não fatos com hora marcada
// ---------------------------------------------------------------------------

const DETECTORES = {
  PRAZO_PROXIMO: (deteccao, dias) => notificacaoRepo.listarComPrazoProximo(dias),
  AGENDADA_VENCIDA: (deteccao, dias) => notificacaoRepo.listarAgendadasVencidas(dias),
  PARADA_EM_STATUS: (deteccao, dias) =>
    notificacaoRepo.listarParadasEmStatus(deteccao.status, dias),
};

/**
 * Varre as condições que ninguém "causa": auditoria que passou da data, contagem
 * que não anda, aprovação que ninguém decide.
 *
 * Herda os quatro gatilhos da Fase 8 sem mudar as consultas de detecção — o que
 * mudou foi o destino (caixa de entrada + fila, em vez de envio direto) e o
 * controle de repetição, que virou a janela da chave de idempotência em vez de
 * um SELECT de cooldown.
 */
export async function verificarPendencias({ logger = getLogger() } = {}) {
  const contadores = { criadas: 0, ignoradas: 0, envios: 0, falhas: 0 };

  const intervaloHoras = await configService.resolverNumero(
    CHAVES.NOTIFICACAO_INTERVALO_REPETICAO_HORAS, {}, 24,
  );
  const ocorrencia = ocorrenciaDeJanela(intervaloHoras);

  for (const evento of EVENTOS_POLLED) {
    const dias = await configService.resolverNumero(
      evento.deteccao.chaveDias, {}, evento.deteccao.diasPadrao,
    );

    let candidatas;
    try {
      candidatas = await DETECTORES[evento.deteccao.tipo](evento.deteccao, dias);
    } catch (erro) {
      logger?.error({ erro, tipo: evento.codigo }, 'notificação: falha ao detectar candidatas');
      contadores.falhas += 1;
      continue;
    }

    for (const auditoria of candidatas) {
      const contexto = {
        auditoria: {
          id: auditoria.id,
          numero: auditoria.numero,
          status: auditoria.status,
          data_prevista: auditoria.data_prevista,
        },
        loja: {
          id: auditoria.loja_id,
          nome: auditoria.nome_loja,
          codigo: auditoria.codigo_loja,
          regional_id: auditoria.regional_id,
        },
        dias,
      };

      const resultado = await emitirIsolado({
        tipoCodigo: evento.codigo, contexto, ocorrencia,
      });
      contadores.criadas += resultado.criadas;
      contadores.ignoradas += resultado.ignoradas;
      contadores.envios += resultado.envios;
    }
  }

  return contadores;
}

export default { emitir, emitirIsolado, verificarPendencias };
