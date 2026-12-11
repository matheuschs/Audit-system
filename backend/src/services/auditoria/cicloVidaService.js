import { withTransaction } from '../../config/database.js';
import {
  ConflitoError, NaoEncontradoError, RegraNegocioError, TransicaoInvalidaError,
} from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import contagemRepo from '../../repositories/contagem.repository.js';
import scanRepo from '../../repositories/scan.repository.js';
import leituraRecusadaRepo from '../../repositories/leituraRecusada.repository.js';
import snapshotRepo from '../../repositories/snapshot.repository.js';
import parametrizacaoRepo from '../../repositories/parametrizacao.repository.js';
import { CHAVES } from '../../config/parametros.js';
import configService from '../config/configService.js';
import contagemService from '../contagem/contagemService.js';
import resultadoService from '../calculo/resultadoService.js';
import resultadoRepo from '../../repositories/resultado.repository.js';
import recontagemService from './recontagemService.js';
import encerramentoService from './encerramentoService.js';
import auditoriaService from './auditoriaService.js';
import guards, { pendenciaError } from './guards.js';
import setoresService from './setoresService.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import pausaPessoalRepo from '../../repositories/pausaPessoal.repository.js';
import { ACAO_LOG } from '../../config/constants.js';
import statusMachine, { STATUS } from './statusMachine.js';
import eventoService from '../notificacao/eventoService.js';
import { contextoDaAuditoria } from '../notificacao/contextoAuditoria.js';

/**
 * Transições do ciclo de vida da auditoria.
 *
 * Todas seguem a mesma forma: abrir transação → travar a linha → avaliar a
 * guarda → transicionar. Travar antes de avaliar é o que impede dois gestores
 * de passarem pela mesma verificação antes de qualquer um gravar.
 */

export async function agendar(id, autor, principal) {
  return executarTransicao({
    id,
    autor,
    principal,
    destino: STATUS.AGENDADA,
    avaliarGuarda: async (client, auditoria) => {
      const participantes = await auditoriaRepo.listarParticipantes(id, { client });
      return guards.podeAgendar({ auditoria, participantes });
    },
  });
}

export async function voltarParaRascunho(id, autor, principal) {
  return executarTransicao({ id, autor, principal, destino: STATUS.RASCUNHO });
}

export async function cancelar(id, motivo, autor, principal) {
  return executarTransicao({
    id,
    autor,
    principal,
    destino: STATUS.CANCELADA,
    motivo,
    camposExtras: { motivo_cancelamento: motivo },
  });
}

/**
 * Início da auditoria — o momento mais importante do ciclo.
 *
 * Três coisas acontecem juntas, e ou acontecem todas ou nenhuma:
 *   1. o snapshot é congelado (a partir daí o banco recusa alterações);
 *   2. os parâmetros efetivos são copiados para a auditoria (RN-06);
 *   3. o status vai para EM_CONTAGEM.
 */
export async function iniciar(id, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(id);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  return withTransaction(async (client) => {
    const travada = await auditoriaRepo.travarParaAtualizacao(id, client);
    if (!travada) throw new NaoEncontradoError('Auditoria');

    // Sequencial, não Promise.all: uma conexão do PostgreSQL executa uma
    // query por vez. Disparar em paralelo sobre o mesmo client empilha as
    // queries no driver e deixa de funcionar no pg 9.
    const snapshot = await snapshotRepo.ultimoDaAuditoria(id, { client });
    const participantes = await auditoriaRepo.listarParticipantes(id, { client });
    const areas = await auditoriaRepo.listarAreas(id, { client });

    const atribuicoes = setoresService.ehSetorAtribuido(travada)
      ? await auditoriaRepo.listarAtribuicoes(id, { client })
      : [];
    const pendencias = [
      ...guards.podeIniciar({
        auditoria: travada,
        snapshot,
        participantes,
        areas,
      }),
      ...setoresService.pendenciasDeInicio(travada, areas, atribuicoes),
    ];
    if (pendencias.length) throw pendenciaError(pendencias);

    // O saldo já está importado (`guards.podeIniciar` exige). Congelamento do
    // snapshot: a partir deste UPDATE, o trigger do banco recusa qualquer
    // alteração nos itens — inclusive por SQL direto.
    const congelado = await snapshotRepo.congelar(snapshot.id, { client });
    if (!congelado) {
      throw new RegraNegocioError(
        'SNAPSHOT_JA_CONGELADO',
        'O snapshot desta auditoria já havia sido congelado.',
      );
    }

    const parametros = await montarParametrosCongelados(travada, client);
    await auditoriaRepo.congelarParametros(id, parametros, { client });
    await auditoriaRepo.definirSnapshot(id, snapshot.id, { client });

    // A contagem nº 1 nasce junto. Auditoria EM_CONTAGEM sem contagem aberta
    // seria o estado em que o auditor chega na loja, aponta o leitor e não
    // tem onde gravar — e ninguém descobriria antes da hora errada.
    const contagem = await contagemService.abrirPrimeira(
      {
        auditoriaId: id,
        snapshotId: snapshot.id,
        areaId: (areas.find((a) => a.padrao) ?? areas[0]).id,
        totalPrevistos: congelado.total_skus,
        autorId: autor.id,
      },
      { client },
    );

    await statusMachine.transicionar(client, {
      auditoria: travada,
      statusNovo: STATUS.EM_CONTAGEM,
      autor,
      metadados: {
        snapshot_id: String(snapshot.id),
        snapshot_versao: snapshot.versao,
        snapshot_hash: congelado.hash_conteudo,
        total_skus: congelado.total_skus,
        contagem_id: String(contagem.id),
      },
    });

    return auditoriaRepo.buscarPorId(id, { client });
  });
}

/**
 * Encerramento da contagem (RN-14).
 *
 * Bloqueia se houver leitura não sincronizada reportada pelo dispositivo,
 * pendência de código não reconhecido sem tratativa, ou área ainda aberta.
 * Devolve a lista COMPLETA do que falta: descobrir uma pendência por
 * tentativa, com a equipe parada na loja, é o pior jeito possível.
 *
 * Quatro coisas acontecem no mesmo COMMIT: a contagem fecha, o resultado é
 * apurado, a próxima contagem é aberta se houver o que recontar, e o status
 * muda. Ou tudo, ou nada — uma auditoria com a contagem encerrada e sem
 * resultado seria um estado que nenhuma tela sabe ler.
 */
export async function finalizarContagem(id, { scansNaoSincronizados, fecharSetoresAbertos = false } = {}, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(id);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  return withTransaction(async (client) => {
    const travada = await auditoriaRepo.travarParaAtualizacao(id, client);
    if (!travada) throw new NaoEncontradoError('Auditoria');

    // FOR UPDATE na contagem: espera os lotes em voo (que seguram FOR SHARE)
    // terminarem. Sem isso, um lote em curso gravaria numa contagem que este
    // comando acabou de fechar.
    const contagem = await contagemRepo.travarAtiva(id, client);

    // Setores atribuídos: o Gestor confirmou finalizar com setor aberto
    // (decisão do usuário). Os abertos fecham como estão, registrado na
    // trilha. Sem a confirmação, setor aberto continua bloqueando.
    if (fecharSetoresAbertos && setoresService.ehSetorAtribuido(travada) && contagem) {
      const fechados = await auditoriaRepo.fecharSetoresAbertos(id, autor.id, { client });
      if (fechados.length) {
        await auditLogRepo.registrar({
          usuarioId: autor.id, usuarioNome: autor.nome, acao: ACAO_LOG.ATUALIZAR,
          entidade: 'auditoria_areas', entidadeId: id, auditoriaId: id,
          valoresNovos: { fechados_pelo_gestor: fechados.map((a) => a.nome), contagem_id: String(contagem.id) },
          ip: autor.ip, userAgent: autor.userAgent,
        }, { client });
      }
    }

    const areas = await auditoriaRepo.listarAreas(id, { client });
    const pendenciasLeitura = contagem
      ? await contagemRepo.contarPendencias(contagem.id, { client })
      : 0;

    // Setores livres: quem responde pela contagem encerra quando quiser (decisão
    // do usuário, 04/11/2026). Código não reconhecido não segura a contagem: a
    // leitura continua na fila de pendências e é tratada antes de fechar a
    // auditoria (RN-30). As anteriores seguem o parâmetro.
    const livre = setoresService.ehSetorLivre(travada);
    const bloquearComPendencias = !livre && await configService.resolverBooleano(
      CHAVES.CONTAGEM_BLOQUEAR_COM_PENDENCIAS,
      { auditoriaId: id, lojaId: travada.loja_id, regionalId: travada.regional_id },
      true,
    );

    const pendencias = guards.podeFinalizarContagem({
      auditoria: travada,
      contagem,
      areas,
      pendenciasLeitura,
      scansNaoSincronizados,
      leiturasRecusadas: await leituraRecusadaRepo.contarAbertas(id, { client }),
      bloquearComPendencias,
    });
    if (pendencias.length) throw pendenciaError(pendencias);

    const fechada = await contagemRepo.finalizar(contagem.id, autor.id, { client });
    if (!fechada) {
      throw new ConflitoError(
        'CONTAGEM_JA_ENCERRADA',
        'Outra pessoa encerrou esta contagem primeiro.',
      );
    }
    // Pausa pessoal aberta não sobrevive ao fim da contagem.
    await pausaPessoalRepo.encerrarTodas(id, { client });

    if (livre && pendenciasLeitura > 0) {
      await auditLogRepo.registrar({
        usuarioId: autor.id, usuarioNome: autor.nome, acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_contagens', entidadeId: contagem.id, auditoriaId: id,
        valoresNovos: { encerrada_com_leituras_nao_resolvidas: pendenciasLeitura },
        ip: autor.ip, userAgent: autor.userAgent,
      }, { client });
    }

    const progresso = await contagemRepo.progresso(contagem.id, { client });

    // O saldo entra DEPOIS da contagem: sem ele a contagem fecha e a auditoria espera
    // em CONTAGEM_FINALIZADA, sem resultado. A apuração acontece quando o saldo for
    // importado (`apurarAposSaldo`), e é aí que as divergências aparecem.
    if (!travada.snapshot_id) {
      await statusMachine.transicionar(client, {
        auditoria: travada,
        statusNovo: STATUS.CONTAGEM_FINALIZADA,
        autor,
        silencioso: true,
        metadados: {
          contagem_id: String(fechada.id),
          contagem_numero: fechada.numero,
          skus_contados: progresso.skus_contados,
          total_scans: progresso.total_scans,
          aguardando_saldo: true,
        },
      });
      return {
        auditoria: await auditoriaRepo.buscarPorId(id, { client }),
        contagem: fechada,
        aguardando_saldo: true,
        resumo: {
          skus_contados: progresso.skus_contados,
          skus_inesperados: progresso.skus_inesperados,
          total_scans: progresso.total_scans,
          total_auditores: progresso.total_auditores,
        },
        apuracao: null,
        recontagem_gerada: null,
      };
    }

    // Fechar a contagem e apurar o resultado acontecem no mesmo COMMIT.
    // Auditoria com contagem encerrada e sem resultado seria um estado que
    // nenhuma tela sabe ler, e que só apareceria quando alguém abrisse o
    // relatório de divergências e o encontrasse vazio.
    const apuracao = await resultadoService.executar(client, { auditoria: travada, autor });

    const { encaminhamento } = await encaminharAposApuracao(client, {
      auditoria: travada, contagem: fechada, progresso, apuracao, autor,
    });

    return {
      auditoria: await auditoriaRepo.buscarPorId(id, { client }),
      contagem: fechada,
      resumo: {
        skus_contados: progresso.skus_contados,
        skus_inesperados: progresso.skus_inesperados,
        total_scans: progresso.total_scans,
        total_auditores: progresso.total_auditores,
      },
      apuracao,
      recontagem_gerada: encaminhamento.novaContagem
        ? {
            id: String(encaminhamento.novaContagem.id),
            numero: encaminhamento.novaContagem.numero,
            itens: encaminhamento.novaContagem.total_itens_previstos,
          }
        : null,
    };
  });
}

/**
 * Depois de apurar: decide o encaminhamento, faz as transições, avisa e alerta.
 * Compartilhado entre o encerramento da contagem (com saldo já importado) e a
 * importação do saldo depois da contagem.
 */
async function encaminharAposApuracao(client, { auditoria, contagem, progresso, apuracao, autor }) {
  const encaminhamento = await decidirEncaminhamento(client, { auditoria, apuracao, autor });

  // Os números que as notificações citam. Buscados uma vez e repassados a
  // todas as transições e alertas desta contagem, para que e-mail, WhatsApp
  // e central contem exatamente a mesma história.
  const resumo = await resultadoRepo.resumoParaNotificacao(auditoria.id, {
    base: auditoria.parametros_congelados?.parametros?.[CHAVES.DIVERGENCIA_BASE_CRITICIDADE],
    client,
  });

  let atual = auditoria;
  for (const passo of encaminhamento.transicoes) {
    // Contagem já encerrada (saldo chegou depois): não há "transição" para o mesmo status.
    if (passo === atual.status) continue;
    await statusMachine.transicionar(client, {
      auditoria: atual,
      statusNovo: passo,
      autor,
      metadados: {
        contagem_id: String(contagem.id),
        contagem_numero: contagem.numero,
        skus_contados: progresso.skus_contados,
        skus_inesperados: progresso.skus_inesperados,
        total_scans: progresso.total_scans,
        divergentes: apuracao.divergentes,
        ...(encaminhamento.novaContagem
          ? { nova_contagem_numero: encaminhamento.novaContagem.numero }
          : {}),
      },
      contextoNotificacao: {
        apuracao: resumo,
        recontagem: encaminhamento.novaContagem
          ? {
              numero: encaminhamento.novaContagem.numero,
              itens: encaminhamento.novaContagem.total_itens_previstos,
            }
          : null,
      },
    });
    atual = { ...atual, status: passo };
  }

  await alertarDivergencias(client, {
    auditoria, resumo, autor, contagemId: contagem.id,
  });

  return { encaminhamento, resumo };
}

/**
 * O saldo chegou depois da contagem: congela o saldo, concilia a contagem nº 1 com
 * ele (o que está no saldo e ninguém bipou entra com zero e vira falta; o que foi
 * bipado fora do saldo vira inesperado), apura TODAS as divergências e encaminha —
 * a auditoria fica em CONTAGEM_FINALIZADA, com o resultado, para o gestor seguir
 * pela tela de divergências (ou abre a recontagem, no modelo antigo).
 *
 * Roda dentro da transação da importação, que já criou e vinculou o snapshot.
 */
export async function apurarAposSaldo(client, { auditoriaId, autor }) {
  const auditoria = await auditoriaRepo.travarParaAtualizacao(auditoriaId, client);
  if (!auditoria || auditoria.status !== STATUS.CONTAGEM_FINALIZADA || !auditoria.snapshot_id) {
    throw new RegraNegocioError('APURACAO_FORA_DE_ORDEM', 'Não há contagem aguardando saldo nesta auditoria.');
  }

  const congelado = await snapshotRepo.congelar(auditoria.snapshot_id, { client });
  if (!congelado) {
    throw new RegraNegocioError('SNAPSHOT_JA_CONGELADO', 'O saldo desta auditoria já havia sido congelado.');
  }

  const areas = await auditoriaRepo.listarAreas(auditoriaId, { client });
  const contagens = await contagemRepo.listarDaAuditoria(auditoriaId, { client });
  const primeira = contagens.find((c) => Number(c.numero) === 1);
  if (!primeira) throw new RegraNegocioError('SEM_CONTAGEM_FINALIZADA', 'A auditoria não tem contagem para apurar.');

  // Leituras de código não reconhecido (o produto ainda não existia quando foram
  // bipadas) voltam para o produto que o saldo acabou de criar ou de completar.
  // Antes da conciliação: ela precisa já ver o bipado no produto certo.
  const religadas = [];
  for (const { codigo_lido: codigo, produto_id: produtoId } of
    await scanRepo.pendenciasComProdutoCadastrado(auditoriaId, { client })) {
    const feitas = await scanRepo.vincularPendencias(
      auditoriaId, { codigo }, { produtoId, autorId: autor.id }, { client },
    );
    religadas.push(...feitas);
  }

  const areaPadrao = areas.find((a) => a.padrao) ?? areas[0];
  await contagemRepo.conciliarComSaldo(
    { contagemId: primeira.id, areaId: areaPadrao.id, snapshotId: auditoria.snapshot_id, totalSkus: congelado.total_skus },
    { client },
  );
  await auditLogRepo.registrar({
    usuarioId: autor.id, usuarioNome: autor.nome, acao: ACAO_LOG.ATUALIZAR,
    entidade: 'auditoria_snapshots', entidadeId: auditoria.snapshot_id, auditoriaId,
    valoresNovos: {
      saldo_importado_apos_contagem: true,
      leituras_religadas_a_produtos: religadas.length,
      total_skus: congelado.total_skus,
      snapshot_hash: congelado.hash_conteudo,
    },
    ip: autor.ip, userAgent: autor.userAgent,
  }, { client });

  const apuracao = await resultadoService.executar(client, { auditoria, autor });
  const progresso = await contagemRepo.progresso(primeira.id, { client });
  const { resumo } = await encaminharAposApuracao(client, {
    auditoria, contagem: primeira, progresso, apuracao, autor,
  });

  // O aviso "resultado disponível" (a contagem fechou em silêncio, sem resultado).
  const contexto = await contextoDaAuditoria(
    { ...auditoria, status: STATUS.CONTAGEM_FINALIZADA },
    { autor: { id: autor.id, nome: autor.nome }, apuracao: resumo },
    { client },
  );
  await eventoService.emitir(client, {
    tipoCodigo: 'AUDITORIA_CONTAGEM_FINALIZADA', contexto, ocorrencia: `saldo${auditoria.snapshot_id}`,
  });

  return apuracao;
}

/**
 * Alertas de estoque disparados pelo resultado da contagem.
 *
 * Separados dos avisos de mudança de status porque respondem a outra pergunta.
 * "A contagem terminou" é processo — interessa a quem toca a auditoria. "Esta
 * loja tem 8,6% de divergência, R$ 40 mil em itens críticos" é achado — e
 * interessa a quem responde pelo resultado, incluindo a diretoria, que não
 * quer acompanhar cada mudança de etapa.
 *
 * São três avisos com gatilhos independentes, e um mesmo fechamento pode
 * disparar os três: houve divergência, houve item na faixa crítica, e o índice
 * geral passou do limite. Cada um tem destinatários e urgência próprios, e a
 * chave de idempotência de cada um é a contagem que os produziu — recontar
 * gera contagem nova e, portanto, alerta novo.
 */
async function alertarDivergencias(client, { auditoria, resumo, autor, contagemId }) {
  if (resumo.divergentes === 0) return;

  const base = auditoria.parametros_congelados?.parametros?.[CHAVES.DIVERGENCIA_BASE_CRITICIDADE];
  const ocorrencia = `contagem${contagemId}`;

  const contexto = await contextoDaAuditoria(
    auditoria,
    { apuracao: resumo, autor: { id: autor.id, nome: autor.nome } },
    { client },
  );

  await eventoService.emitir(client, {
    tipoCodigo: 'ESTOQUE_DIVERGENCIA_RELEVANTE', contexto, ocorrencia,
  });

  if (resumo.criticos > 0) {
    const exemplos = await resultadoRepo.exemplosCriticos(auditoria.id, { base, client });
    await eventoService.emitir(client, {
      tipoCodigo: 'ESTOQUE_DIVERGENCIA_CRITICA',
      contexto: {
        ...contexto,
        criticos: { itens: resumo.criticos, valor: resumo.valor_criticos, exemplos },
      },
      ocorrencia,
    });
  }

  // Zero desliga o alerta — é como um administrador silencia esta regra sem
  // precisar de deploy.
  const limite = await configService.resolverNumero(
    CHAVES.NOTIFICACAO_INDICE_DIVERGENCIA_ALERTA,
    { auditoriaId: auditoria.id, lojaId: auditoria.loja_id, regionalId: auditoria.regional_id },
    5,
  );
  if (limite > 0 && resumo.indice_divergencia >= limite) {
    await eventoService.emitir(client, {
      tipoCodigo: 'ESTOQUE_INDICE_DIVERGENCIA_ALTO',
      contexto: { ...contexto, limite },
      ocorrencia,
    });
  }
}

/**
 * Para onde a auditoria vai depois de a contagem fechar.
 *
 * Três caminhos, e a diferença entre eles é quem decide:
 *
 * · Há divergências e o parâmetro manda recontar → o sistema abre a próxima
 *   contagem sozinho. Segurar isso num clique só atrasaria a equipe que ainda
 *   está na loja (RN-17).
 * · Não há divergência nenhuma → vai direto para análise: não há o que decidir.
 * · Há divergências e a recontagem automática está desligada → **para** em
 *   CONTAGEM_FINALIZADA. Aqui existe uma escolha real — recontar ou aceitar o
 *   apurado — e ela é do gestor, não do código.
 */
async function decidirEncaminhamento(client, { auditoria, apuracao, autor }) {
  const parametros = auditoria.parametros_congelados?.parametros ?? {};
  // Setores livres (03/11/2026): a recontagem deixou de ser uma nova rodada de
  // bipagem — é a edição da quantidade na tela de divergências. Nada é aberto
  // sozinho; a auditoria para em CONTAGEM_FINALIZADA (ou vai à análise sem
  // divergência). As auditorias do modelo antigo seguem o parâmetro.
  const automatica = !setoresService.ehSetorLivre(auditoria)
    && parametros[CHAVES.CONTAGEM_RECONTAGEM_AUTOMATICA] !== false;

  const veioDeRecontagem = auditoria.status === STATUS.EM_RECONTAGEM;
  const primeiroPasso = veioDeRecontagem ? null : STATUS.CONTAGEM_FINALIZADA;

  const paraRecontar = automatica && apuracao.para_recontagem > 0
    ? await resultadoRepo.itensParaRecontagem(auditoria.id, { client })
    : [];

  if (paraRecontar.length) {
    const novaContagem = await recontagemService.abrirProxima(client, {
      auditoria,
      produtoIds: paraRecontar,
      motivoGeracao: veioDeRecontagem
        ? recontagemService.MOTIVO.DESEMPATE
        : recontagemService.MOTIVO.DIVERGENCIA,
      autor,
      observacao: 'Gerada automaticamente ao encerrar a contagem.',
    });

    if (novaContagem) {
      return {
        transicoes: [primeiroPasso, STATUS.EM_RECONTAGEM].filter(Boolean),
        novaContagem,
      };
    }
  }

  // Sem divergência não há decisão a tomar: segue para análise.
  if (apuracao.divergentes === 0) {
    return {
      transicoes: [primeiroPasso, STATUS.EM_ANALISE].filter(Boolean),
      novaContagem: null,
    };
  }

  // Veio de uma recontagem e não haverá outra: o apurado é o que vale.
  if (veioDeRecontagem) {
    return { transicoes: [STATUS.EM_ANALISE], novaContagem: null };
  }

  return { transicoes: [STATUS.CONTAGEM_FINALIZADA], novaContagem: null };
}

/**
 * CONTAGEM_FINALIZADA → EM_ANALISE, quando o gestor decide aceitar o apurado
 * sem recontar. É o outro lado da escolha que `decidirEncaminhamento` deixa
 * aberta de propósito.
 *
 * Só vale a partir de CONTAGEM_FINALIZADA (docs/03, tabela 3.2). Em
 * EM_RECONTAGEM a contagem atual está aberta, e a máquina de estados admite
 * EM_RECONTAGEM → EM_ANALISE só para quem a encerra (`finalizarContagem`): por
 * esta rota a auditoria chegaria a EM_ANALISE com a contagem aberta, sem saída.
 */
export async function analisar(id, autor, principal) {
  return executarTransicao({
    id,
    autor,
    principal,
    destino: STATUS.EM_ANALISE,
    avaliarGuarda: async (_client, travada) => {
      if (travada.status !== STATUS.CONTAGEM_FINALIZADA) {
        throw new TransicaoInvalidaError(travada.status, STATUS.EM_ANALISE);
      }
      // Sem saldo não há resultado para analisar.
      return travada.snapshot_id
        ? []
        : [{ codigo: 'SEM_SALDO', mensagem: 'Importe o saldo de estoque: é com ele que as divergências são apuradas.' }];
    },
  });
}

/**
 * Checklist do que falta para encerrar (RN-30) — a lista COMPLETA, não a
 * primeira pendência. É a mesma verificação que o encerramento de verdade
 * usa (`encerramentoService.avaliarPendencias`): a tela e a ação nunca podem
 * discordar sobre o que falta.
 */
export async function pendenciasEncerramento(id, principal) {
  const auditoria = await auditoriaService.obter(id, principal, { comDetalhes: false });

  if (!auditoria.snapshot_id || !auditoria.iniciada_em) {
    const antes = [];
    if (!auditoria.snapshot_id) {
      antes.push({ codigo: 'SEM_SNAPSHOT', mensagem: 'Saldo de estoque não importado.' });
    }
    if (!auditoria.iniciada_em) {
      antes.push({ codigo: 'NAO_INICIADA', mensagem: 'A auditoria ainda não foi iniciada.' });
    }
    return { status: auditoria.status, pode_finalizar: false, pendencias: antes };
  }

  const { pendencias } = await encerramentoService.avaliarPendencias(id);
  return { status: auditoria.status, pode_finalizar: pendencias.length === 0, pendencias };
}

// ---------------------------------------------------------------------------

/**
 * Copia os parâmetros efetivos e as faixas de criticidade vigentes.
 *
 * As faixas vão junto de propósito: alterar a faixa "CRÍTICA" no ano seguinte
 * não pode reclassificar as divergências de uma auditoria já feita (R-07).
 */
async function montarParametrosCongelados(auditoria, client) {
  const contexto = {
    auditoriaId: auditoria.id,
    lojaId: auditoria.loja_id,
    regionalId: auditoria.regional_id,
  };

  // Sequencial pelo mesmo motivo: um client, uma query por vez.
  const parametros = await configService.resolverTodos(contexto, { client });
  const criticidades = await parametrizacaoRepo.listarCriticidades(
    { lojaId: auditoria.loja_id, regionalId: auditoria.regional_id },
    { client },
  );

  return {
    congelado_em: new Date().toISOString(),
    parametros,
    criticidades: criticidades.map((c) => ({
      codigo: c.codigo,
      nome: c.nome,
      cor_hex: c.cor_hex,
      base_calculo: c.base_calculo,
      valor_min: c.valor_min,
      valor_max: c.valor_max,
      ordem: c.ordem,
      exige_justificativa: c.exige_justificativa,
      exige_evidencia: c.exige_evidencia,
      exige_terceira_contagem: c.exige_terceira_contagem,
    })),
  };
}

async function executarTransicao({
  id, autor, principal, destino, motivo, camposExtras, avaliarGuarda,
}) {
  const auditoria = await auditoriaRepo.buscarPorId(id);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  return withTransaction(async (client) => {
    const travada = await auditoriaRepo.travarParaAtualizacao(id, client);
    if (!travada) throw new NaoEncontradoError('Auditoria');

    if (avaliarGuarda) {
      const pendencias = await avaliarGuarda(client, travada);
      if (pendencias.length) throw pendenciaError(pendencias);
    }

    await statusMachine.transicionar(client, {
      auditoria: travada,
      statusNovo: destino,
      autor,
      motivo,
      camposExtras,
    });

    return auditoriaRepo.buscarPorId(id, { client });
  });
}

export default {
  agendar,
  voltarParaRascunho,
  cancelar,
  iniciar,
  finalizarContagem,
  apurarAposSaldo,
  analisar,
  pendenciasEncerramento,
};
