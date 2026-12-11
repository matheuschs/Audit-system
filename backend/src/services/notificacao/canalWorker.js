import env from '../../config/env.js';
import { getLogger } from '../../config/logger.js';
import envioRepo from '../../repositories/notificacaoEnvio.repository.js';
import pushService from '../push/pushService.js';
import { CANAL } from './catalogoEventos.js';
import emailDriverPadrao from './emailDriver.js';
import whatsappDriverPadrao from './whatsappDriver.js';
import eventoService from './eventoService.js';
import { mascarar } from './telefone.js';

/**
 * Drena a fila de entregas.
 *
 * Este é o único lugar do sistema que fala com provedor externo de mensagem. A
 * separação entre "registrar que deve avisar" (`eventoService`, dentro da
 * transação de negócio) e "avisar" (aqui, depois, fora dela) é o que permite
 * que uma auditoria seja finalizada em milissegundos mesmo quando o servidor
 * de e-mail está lento — e que a mensagem ainda saia quando ele voltar, porque
 * a intenção ficou gravada no banco, não numa fila em memória que um restart
 * apagaria.
 *
 * Falha aqui nunca é fatal: o envio volta para a fila com espera crescente e é
 * tentado de novo. Esgotadas as tentativas, o aviso continua na central do
 * destinatário — o canal falhou, a informação não se perdeu.
 */

/**
 * Anexos do e-mail, gerados na hora do envio a partir da descrição gravada em `envio.anexo`.
 * Falha ao gerar NÃO derruba o e-mail: ele sai sem o anexo e o motivo vai para o log (o
 * relatório está também no corpo da mensagem e no sistema).
 */
async function montarAnexos(anexo) {
  if (anexo?.tipo !== 'RELATORIO_AUDITORIA' || !anexo.auditoria_id) return undefined;
  try {
    const { gerarPdfDivergencias } = await import('../relatorios/relatorioDivergenciasPdf.js');
    const pdf = await gerarPdfDivergencias(anexo.auditoria_id);
    if (!pdf) return undefined;
    return [{ filename: pdf.nome, content: pdf.buffer, contentType: 'application/pdf' }];
  } catch (erro) {
    getLogger().warn({ erro: erro.message, auditoriaId: anexo.auditoria_id }, 'notification.attachment_failed');
    return undefined;
  }
}

/** Canal → como se entrega nele. Push não tem "driver" porque não tem provedor
 * da empresa do outro lado: fala direto com o serviço do navegador. */
function entregadores({ emailDriver, whatsappDriver }) {
  return {
    [CANAL.EMAIL]: async (envio) => emailDriver.enviar({
      destinatario: envio.destinatario,
      assunto: envio.assunto,
      corpo: envio.corpo,
      texto: envio.corpo_texto,
      anexos: await montarAnexos(envio.anexo),
    }),

    [CANAL.WHATSAPP]: (envio) => whatsappDriver.enviar({
      destinatario: envio.destinatario,
      corpo: envio.corpo,
    }),

    [CANAL.PUSH]: async (envio) => {
      const resultado = await pushService.enviarParaUsuario(envio.destinatario_usuario_id, {
        titulo: envio.assunto ?? envio.titulo,
        corpo: envio.corpo,
        url: envio.url,
      });

      // Sem inscrição nenhuma não é falha: é "esta pessoa nunca ativou push
      // neste navegador". Tentar de novo cinco vezes não mudaria isso.
      if (resultado.totalInscricoes === 0) {
        return { descartar: 'Usuário sem inscrição de push ativa.', motivoCodigo: 'SEM_CONTATO' };
      }
      if (resultado.enviadas === 0) throw new Error('Todas as inscrições push falharam.');
      return { id_externo: null };
    },
  };
}

/** Concorrência e espaçamento por canal (seções 110-111 do pedido). E-mail
 * pode ter várias conexões simultâneas (o pool do nodemailer já limita a 3);
 * WhatsApp processa um de cada vez, com um intervalo mínimo entre envios, para
 * respeitar o rate limit do provedor (a Evolution API, em particular). */
const CONCORRENCIA_POR_CANAL = { [CANAL.EMAIL]: 3, [CANAL.WHATSAPP]: 1, [CANAL.PUSH]: 5 };

function intervaloMinimoPorCanal(canal) {
  return canal === CANAL.WHATSAPP ? env.EVOLUTION_INTERVALO_MS : 0;
}

async function espera(ms) {
  if (ms > 0) await new Promise((resolve) => { setTimeout(resolve, ms); });
}

/** Processa um lote em grupos de até `concorrencia` em paralelo — nunca todos
 * de uma vez (item 110: "evitar milhões de promises simultâneas"). */
async function emLotes(itens, concorrencia, processar) {
  for (let i = 0; i < itens.length; i += concorrencia) {
    const grupo = itens.slice(i, i + concorrencia);
    // Intencional: grupo por grupo, não a fila inteira de uma vez.
    await Promise.all(grupo.map(processar));
  }
}

/** Não registra o conteúdo, e o telefone vai mascarado: log de aplicação é
 * lugar de rastrear entrega, não de guardar dado pessoal. */
function paraLog(envio) {
  return {
    envioId: envio.id,
    canal: envio.canal,
    tentativa: envio.tentativas,
    destinatario: envio.canal === CANAL.WHATSAPP
      ? mascarar(envio.destinatario)
      : envio.destinatario,
  };
}

async function entregarUm(envio, entregar, { logger, contadores, janelaAvisoFalhaMin }) {
  try {
    const resultado = await entregar(envio);

    if (resultado?.descartar) {
      await envioRepo.registrarDescarte(envio.id, resultado.descartar, {
        motivoCodigo: resultado.motivoCodigo,
      });
      contadores.descartadas += 1;
      logger?.info(
        { ...paraLog(envio) },
        'notification.channel_unavailable',
      );
      return;
    }

    await envioRepo.marcarEnviada(envio.id, resultado?.id_externo);
    contadores.enviadas += 1;
    logger?.info({ ...paraLog(envio) }, 'notification.sent');
  } catch (erro) {
    // `ErroPermanenteEnvioError` (drivers marcam `permanente`) pula direto
    // para FALHOU: insistir contra uma rejeição definitiva do provedor
    // (número inválido, payload recusado) não tem chance de dar certo.
    const atualizado = await envioRepo.registrarFalha(envio.id, erro.message, {
      permanente: Boolean(erro.permanente),
    });
    contadores.falhas += 1;
    logger?.warn(
      { ...paraLog(envio), erro: erro.message },
      atualizado?.status === 'FALHOU' ? 'notification.failed' : 'notification.retry',
    );

    if (atualizado?.status === 'FALHOU') {
      await avisarFalhaDefinitiva(envio, atualizado, logger, janelaAvisoFalhaMin);
    }
  }
}

async function processarCanal(canal, entregar, { lote, logger, contadores, janelaAvisoFalhaMin }) {
  const envios = await envioRepo.reservarPendentes(canal, lote);
  if (!envios.length) return;

  const concorrencia = CONCORRENCIA_POR_CANAL[canal] ?? 1;
  const intervalo = intervaloMinimoPorCanal(canal);

  if (intervalo > 0) {
    // WhatsApp: um de cada vez, com espera entre eles — não dá para paralelizar
    // e ainda respeitar um intervalo mínimo entre chamadas ao mesmo provedor.
    for (const envio of envios) {
      // Intencional: é o espaçamento pedido pelo rate limit do provedor,
      // não uma fila alheia — um envio de cada vez, com espera entre eles.
      await entregarUm(envio, entregar, { logger, contadores, janelaAvisoFalhaMin });
      await espera(intervalo);
    }
    return;
  }

  await emLotes(envios, concorrencia, (envio) => entregarUm(envio, entregar, { logger, contadores, janelaAvisoFalhaMin }));
}

/**
 * Esgotou as tentativas: quem administra o sistema precisa saber que um canal
 * parou de entregar — normalmente é credencial vencida ou provedor fora, e sem
 * este aviso o sintoma seria "as pessoas pararam de receber e-mail" descoberto
 * semanas depois.
 *
 * Sai no máximo um aviso por canal a cada hora (`avisoDeFalhaRecente`).
 *
 * O próprio aviso de falha é o único evento que não pode gerar aviso de falha:
 * se o e-mail do ADMIN é justamente o que não está saindo, avisar por e-mail
 * criaria uma fila que se alimenta sozinha. A central continua recebendo.
 */
async function avisarFalhaDefinitiva(envio, atualizado, logger, janelaAvisoFalhaMin) {
  if (envio.tipo_codigo === 'SISTEMA_ENVIO_FALHOU') return;

  try {
    // Um aviso por canal a cada hora: com o provedor fora do ar, centenas de envios
    // esgotam as tentativas juntos, e um e-mail por envio inundava a caixa dos
    // administradores com a mesma mensagem (944 num único dia).
    if (janelaAvisoFalhaMin > 0 && await envioRepo.avisoDeFalhaRecente(envio.canal, janelaAvisoFalhaMin)) return;

    await eventoService.emitirIsolado({
      tipoCodigo: 'SISTEMA_ENVIO_FALHOU',
      contexto: {
        envio: {
          id: envio.id,
          canal: envio.canal,
          destinatario: envio.canal === CANAL.WHATSAPP
            ? mascarar(envio.destinatario)
            : envio.destinatario,
          tentativas: atualizado.tentativas,
          mensagem_erro: atualizado.mensagem_erro,
        },
      },
      ocorrencia: `envio${envio.id}`,
    });
  } catch (erro) {
    logger?.error({ erro, envioId: envio.id }, 'notificação: falha ao avisar sobre falha de envio');
  }
}

export async function processarPendentes({
  lote = 25,
  logger = getLogger(),
  emailDriver = emailDriverPadrao,
  whatsappDriver = whatsappDriverPadrao,
  janelaAvisoFalhaMin = 60, // 0 desliga o limite de um aviso de falha por canal
} = {}) {
  const contadores = { enviadas: 0, falhas: 0, descartadas: 0 };

  // Envios que ficaram presos em ENVIANDO porque o processo morreu no meio.
  await envioRepo.liberarTravados();

  const mapa = entregadores({ emailDriver, whatsappDriver });
  for (const [canal, entregar] of Object.entries(mapa)) {
    if (canal === CANAL.PUSH && !pushService.habilitado()) continue;
    await processarCanal(canal, entregar, { lote, logger, contadores, janelaAvisoFalhaMin });
  }

  return contadores;
}

export default { processarPendentes };
