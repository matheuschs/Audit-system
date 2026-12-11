import { randomUUID } from 'node:crypto';

import { ACAO_LOG } from '../../config/constants.js';
import { CHAVES } from '../../config/parametros.js';
import env from '../../config/env.js';
import { query, withAdvisoryLock } from '../../config/database.js';
import storage from '../../config/storage.js';
import {
  NaoEncontradoError,
  RegraNegocioError,
  ServicoExternoError,
} from '../../errors/AppError.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import evidenciaRepo from '../../repositories/evidencia.repository.js';
import iaAnaliseRepo from '../../repositories/iaAnalise.repository.js';
import produtoRepo from '../../repositories/produto.repository.js';
import scanRepo from '../../repositories/scan.repository.js';
import scanService from './scanService.js';
import contagemService from './contagemService.js';
import setoresService from '../auditoria/setoresService.js';
import aiVisualCountProvider from '../ia/AIVisualCountProvider.js';

/**
 * Contagem visual por IA — orquestra a análise da foto (VC02→VC04) e o
 * fechamento da SKU (VC05→VC06), alimentando o MESMO motor de contagem que a
 * bipagem manual/scanner já usa (regra 51: nova entrada, não novo motor).
 *
 * Fluxo:
 *   MobileCounting → VisualCountingService → AIVisualCountProvider → OpenAI
 * (regra 17: nunca Mobile → OpenAI direto — a chave nunca sai deste service).
 *
 * OpenAI é sugestão, o Auditor confirma (regra 78) — nenhuma linha aqui
 * grava `confirmed_quantity` sem uma chamada explícita a `confirmar()`.
 *
 * A foto só vira uma `auditoria_evidencias` de verdade (escopo SCAN) no
 * FECHAMENTO da SKU, porque essa tabela exige `scan_id NOT NULL` — e o scan
 * não existe antes de "Finalizar SKU" (docs/10-contagem-visual-ia.md,
 * §10.3). Entre a confirmação e o fechamento, o arquivo já está salvo em
 * disco (via `storage`) e referenciado em `auditoria_contagem_ia_analises`.
 */

const PASTA = 'contagem-visual';
const MIMES_ACEITOS = new Set(['image/jpeg', 'image/png', 'image/webp']);

function validarEntradaAnalise(arquivo) {
  if (!env.VISUAL_COUNT_ENABLED) {
    throw new RegraNegocioError(
      'CONTAGEM_VISUAL_DESABILITADA',
      'A contagem por foto não está habilitada neste ambiente.',
    );
  }
  if (!MIMES_ACEITOS.has(arquivo.mimetype)) {
    throw new RegraNegocioError(
      'TIPO_NAO_PERMITIDO',
      `Tipo de imagem não aceito: ${arquivo.mimetype}.`,
      { permitidos: [...MIMES_ACEITOS] },
    );
  }
}

function validarTamanhoArquivo(arquivo, tamanhoMaximoMb) {
  if (arquivo.buffer.length > tamanhoMaximoMb * 1024 * 1024) {
    throw new RegraNegocioError(
      'ARQUIVO_MUITO_GRANDE',
      `A fotografia excede o limite configurado de ${tamanhoMaximoMb} MB.`,
    );
  }
}

/**
 * Chama a IA e traduz falha técnica (timeout, 5xx, resposta inválida) em um
 * registro `FALHOU` — sem consumir uma tentativa por qualidade (regra 63:
 * retry técnico repete a MESMA foto, não conta como nova captura).
 */
async function analisarComTratamentoDeErro({
  arquivo, produto, contexto, captureUuid, tentativaValida, autor, maxItens,
}) {
  try {
    return await aiVisualCountProvider.analyzeProductCount({
      imagem: arquivo.buffer,
      mimeType: arquivo.mimetype,
      codigoProduto: produto.codigo_produto,
      nomeProduto: produto.descricao,
      maxItens,
    });
  } catch (erro) {
    if (erro instanceof ServicoExternoError) {
      await iaAnaliseRepo.criar({
        auditoriaId: contexto.auditoriaId, contagemId: contexto.contagemId, areaId: contexto.areaId,
        produtoId: produto.produto_id, captureUuid, usuarioId: autor.id, tentativa: tentativaValida,
        aiDetectedQuantity: null, aiQuality: null, aiConfidence: null,
        aiEstimated: false, retryRecommended: false, retryReason: null,
        status: 'FALHOU', modelo: env.OPENAI_VISION_MODEL, ip: autor.ip,
      });
    }
    throw erro;
  }
}

export async function analisar({
  auditoriaId, codigoProduto, areaId, captureUuid, arquivo, autor, principal,
}) {
  validarEntradaAnalise(arquivo);

  // Idempotência de captura (regra 59): duplo toque/timeout/retry HTTP na
  // MESMA foto não gera duas análises — devolve a que já existe.
  const existente = await iaAnaliseRepo.buscarPorCaptureUuid(captureUuid);
  if (existente) return existente;

  const { auditoria, contagem } = await contagemService.contextoContavel(auditoriaId, principal);

  const congelados = auditoria.parametros_congelados?.parametros ?? {};
  const tamanhoMaximoMb = Number(congelados[CHAVES.VISUAL_COUNT_MAX_IMAGE_MB] ?? 8);
  validarTamanhoArquivo(arquivo, tamanhoMaximoMb);

  const maxTentativas = Number(congelados[CHAVES.VISUAL_COUNT_MAX_CAPTURE_ATTEMPTS] ?? 3);
  // Teto de itens por foto. Vinha fixo em 10 no código, enquanto o parâmetro
  // de mesmo nome já existia e aparecia em Configurações sem efeito nenhum —
  // a tela prometia um controle que não existia. Agora é ele que manda, e
  // como todo parâmetro vem CONGELADO da auditoria (RN-06): mudar o valor no
  // meio de uma contagem não altera a regra daquela auditoria.
  const maxItens = Number(congelados[CHAVES.VISUAL_COUNT_MAX_ITEMS_PER_IMAGE] ?? 50);

  const areas = await auditoriaRepo.listarAreas(auditoriaId);
  const area = contagemService.resolverArea(areas, areaId);

  // Setores atribuídos: mesma guarda da bipagem, ANTES de gastar a análise
  // da IA — só quem tem parte ativa no setor, e setor terminado não conta.
  if (setoresService.ehSetorAtribuido(auditoria)) {
    const v = await setoresService.validarSetorParaLeitura({ query }, { auditoria, area, usuarioId: autor.id, principal });
    if (v.recusa) throw new RegraNegocioError(v.recusa, v.mensagem);
  }

  // Nunca confia no código enviado pelo cliente (regra 75): resolve contra o
  // catálogo real, exatamente como o scanner faz.
  const produto = await produtoRepo.resolverCodigo(codigoProduto);
  if (!produto) throw new NaoEncontradoError('Produto');

  // A tentativa é calculada aqui, nunca recebida do cliente: um F5 no meio
  // do fluxo perde o estado local (fotoSessao.js), mas não pode resetar o
  // limite de 3 tentativas — só uma foto CONFIRMADA fecha a rodada.
  const jaTentadas = await iaAnaliseRepo.tentativasNaRodadaAtual({
    contagemId: contagem.id, areaId: area.id, produtoId: produto.produto_id,
  });
  const tentativaValida = Math.min(maxTentativas, jaTentadas + 1);

  const analiseIa = await analisarComTratamentoDeErro({
    arquivo, produto, captureUuid, tentativaValida, autor, maxItens,
    contexto: { auditoriaId, contagemId: contagem.id, areaId: area.id },
  });

  // Regra 27: count fora da faixa é resposta inválida — não registra.
  if (!Number.isInteger(analiseIa.count) || analiseIa.count < 0 || analiseIa.count > maxItens) {
    throw new ServicoExternoError('OPENAI', 'A análise da imagem retornou um resultado inválido.');
  }

  return gravarAnaliseEregistrarLog({
    analiseIa, produto, captureUuid, tentativaValida, maxTentativas, autor,
    contexto: { auditoriaId, contagemId: contagem.id, areaId: area.id },
  });
}

/**
 * Grava a análise (decidindo estimativa/rejeição por qualidade, regras
 * 32-33) e registra a trilha. Extraída de `analisar` só para manter a
 * complexidade ciclomática da função principal dentro do limite do lint —
 * não é reaproveitada em outro lugar.
 */
async function gravarAnaliseEregistrarLog({
  analiseIa, produto, captureUuid, tentativaValida, maxTentativas, autor, contexto,
}) {
  const ultimaTentativa = tentativaValida >= maxTentativas;
  // Depois da última tentativa, a IA para de bloquear e vira estimativa
  // (regras 32-33) mesmo se recomendasse nova foto.
  const aceitaComoEstimativa = ultimaTentativa && analiseIa.retryRecommended;
  const rejeitaPorQualidade = analiseIa.retryRecommended && !ultimaTentativa;

  const analise = await iaAnaliseRepo.criar({
    auditoriaId: contexto.auditoriaId, contagemId: contexto.contagemId, areaId: contexto.areaId,
    produtoId: produto.produto_id, captureUuid, usuarioId: autor.id, tentativa: tentativaValida,
    aiDetectedQuantity: analiseIa.count,
    aiQuality: analiseIa.quality,
    aiConfidence: analiseIa.confidence,
    aiEstimated: aceitaComoEstimativa,
    retryRecommended: rejeitaPorQualidade,
    retryReason: analiseIa.reason,
    status: rejeitaPorQualidade ? 'REJEITADA_QUALIDADE' : 'ANALISADA',
    modelo: analiseIa.modelo,
    ip: autor.ip,
  });

  if (!analise) {
    // ON CONFLICT (capture_uuid) DO NOTHING: corrida entre duas chamadas
    // simultâneas com a mesma captura. A que perdeu devolve a que ganhou.
    return iaAnaliseRepo.buscarPorCaptureUuid(captureUuid);
  }

  await auditLogRepo.registrar({
    usuarioId: autor.id,
    usuarioNome: autor.nome,
    acao: ACAO_LOG.CRIAR,
    entidade: 'auditoria_contagem_ia_analises',
    entidadeId: analise.id,
    auditoriaId: contexto.auditoriaId,
    valoresNovos: {
      produto: produto.codigo_produto, tentativa: tentativaValida,
      count: analiseIa.count, quality: analiseIa.quality, status: analise.status,
    },
    ip: autor.ip,
    userAgent: autor.userAgent,
  });

  return analise;
}

/**
 * Confirmação humana (VC04, regra 78) — grava `confirmed_quantity` ao lado
 * do `ai_detected_quantity` já existente e salva o arquivo da fotografia. A
 * evidência formal (`auditoria_evidencias`, escopo SCAN) só é criada no
 * fechamento da SKU, quando o scan que ela documenta passa a existir.
 */
export async function confirmar({ analiseId, confirmedQuantity, arquivo, autor, principal }) {
  const analise = await iaAnaliseRepo.buscarPorId(analiseId);
  if (!analise) throw new NaoEncontradoError('Análise de contagem por foto');

  if (!['ANALISADA', 'REJEITADA_QUALIDADE'].includes(analise.status)) {
    throw new RegraNegocioError(
      'ANALISE_NAO_CONFIRMAVEL',
      `Esta análise está em ${analise.status} e não pode ser confirmada.`,
    );
  }
  if (String(analise.usuario_id) !== String(autor.id)) {
    throw new RegraNegocioError(
      'ANALISE_DE_OUTRO_USUARIO',
      'Você só pode confirmar as análises que você mesmo capturou.',
    );
  }
  const { auditoria } = await contagemService.contextoContavel(analise.auditoria_id, principal);

  // O mesmo teto da análise vale para a correção humana: o auditor pode
  // discordar da IA, mas dentro da faixa que aquela auditoria congelou.
  const maxItens = Number(
    auditoria?.parametros_congelados?.parametros?.[CHAVES.VISUAL_COUNT_MAX_ITEMS_PER_IMAGE] ?? 50,
  );
  if (!Number.isInteger(confirmedQuantity) || confirmedQuantity < 0 || confirmedQuantity > maxItens) {
    throw new RegraNegocioError(
      'QUANTIDADE_INVALIDA',
      `A quantidade confirmada precisa estar entre 0 e ${maxItens}.`,
    );
  }

  const salvo = await storage.salvar(arquivo.buffer, {
    pasta: `${PASTA}/${analise.auditoria_id}`,
    nomeOriginal: arquivo.originalname,
  });

  const confirmada = await iaAnaliseRepo.confirmar(analiseId, {
    confirmedQuantity,
    arquivo: {
      nome: arquivo.originalname,
      caminho: salvo.caminho,
      mimeType: arquivo.mimetype,
      bytes: salvo.bytes,
      hash: salvo.hash,
    },
  });

  await auditLogRepo.registrar({
    usuarioId: autor.id,
    usuarioNome: autor.nome,
    acao: ACAO_LOG.ATUALIZAR,
    entidade: 'auditoria_contagem_ia_analises',
    entidadeId: analiseId,
    auditoriaId: analise.auditoria_id,
    valoresAnteriores: { ai_detected_quantity: analise.ai_detected_quantity },
    // Corrigir a IA não é erro do Auditor (regra 80) — o log registra o
    // fato, não uma falha.
    valoresNovos: { confirmed_quantity: confirmedQuantity },
    ip: autor.ip,
    userAgent: autor.userAgent,
  });

  return confirmada;
}

/** Acumulado da SKU (VC05) — soma só `confirmed_quantity` (regra 49). */
export async function acumuladoDaSku({ auditoriaId, contagemId, areaId, codigoProduto, principal }) {
  const { auditoria } = await contagemService.contexto(auditoriaId, principal, { exigirAtiva: false });

  const produto = await produtoRepo.resolverCodigo(codigoProduto);
  if (!produto) throw new NaoEncontradoError('Produto');

  const fotos = await iaAnaliseRepo.confirmadasDaSku({
    contagemId, areaId, produtoId: produto.produto_id,
  });

  return {
    produto: {
      id: String(produto.produto_id),
      codigo_produto: produto.codigo_produto,
      descricao: produto.descricao,
    },
    fotos: fotos.map((f) => ({
      id: String(f.id),
      confirmed_quantity: f.confirmed_quantity,
      ai_estimated: f.ai_estimated,
    })),
    total_confirmado: fotos.reduce((soma, f) => soma + f.confirmed_quantity, 0),
  };
}

/**
 * "Finalizar SKU" (VC05→VC06) — um único scan pelo total confirmado da SKU,
 * pelo MESMO endpoint que a bipagem manual usa (`scanService.registrarLote`,
 * regra 51). Não soma de novo aqui: recebe o total já calculado por
 * `acumuladoDaSku` para a mesma leitura nunca divergir entre as duas telas.
 *
 * Também é aqui que cada foto confirmada vira uma `auditoria_evidencias` de
 * verdade (escopo SCAN) — o scan que faltava para isso passa a existir na
 * mesma operação.
 */
export async function finalizarSku({
  auditoriaId, contagemId, areaId, codigoProduto, quantidadeTotal, dispositivoId, autor, principal,
}) {
  if (!Number.isFinite(quantidadeTotal) || quantidadeTotal <= 0) {
    throw new RegraNegocioError('SEM_QUANTIDADE', 'Nenhuma foto confirmada para esta SKU ainda.');
  }

  const { auditoria } = await contagemService.contexto(auditoriaId, principal, { exigirAtiva: false });

  const produto = await produtoRepo.resolverCodigo(codigoProduto);
  if (!produto) throw new NaoEncontradoError('Produto');

  // Trava por (contagem, área, produto): duas chamadas concorrentes de
  // "Finalizar SKU" para a mesma SKU (duplo toque, retry de rede) serializam
  // aqui — a segunda só entra depois que a primeira já vinculou as fotos ao
  // scan, e então vê 0 fotos elegíveis em vez de somar o mesmo lote de novo.
  return withAdvisoryLock(
    `contagem:finalizar-sku:${contagemId}:${areaId}:${produto.produto_id}`,
    async (client) => {
      const fotos = await iaAnaliseRepo.confirmadasDaSkuComCaminhoTravadas(
        { contagemId, areaId, produtoId: produto.produto_id },
        { client },
      );
      if (!fotos.length) {
        throw new RegraNegocioError('SEM_FOTOS_CONFIRMADAS', 'Nenhuma foto confirmada para esta SKU ainda.');
      }

      const somaConfirmada = fotos.reduce((soma, f) => soma + f.confirmed_quantity, 0);
      if (somaConfirmada !== quantidadeTotal) {
        // O front sempre manda o total que ele mesmo calculou a partir do
        // acumulado — se divergir do que o banco tem agora, outra aba/sessão
        // confirmou mais fotos nesse meio-tempo. Recusa em vez de gravar um
        // número que não corresponde a nenhuma foto de verdade.
        throw new RegraNegocioError(
          'ACUMULADO_DESATUALIZADO',
          'O acumulado desta SKU mudou desde a última leitura. Atualize a tela e tente novamente.',
          { total_atual: somaConfirmada },
        );
      }

      const clientUuid = randomUUID();
      const resultado = await scanService.registrarLote({
        auditoriaId,
        corpo: {
          contagem_id: contagemId,
          area_id: areaId,
          dispositivo_id: dispositivoId,
          scans: [{
            client_uuid: clientUuid,
            codigo_lido: produto.codigo_produto,
            quantidade: quantidadeTotal,
            tipo_entrada: 'CAMERA',
            lido_em: new Date().toISOString(),
          }],
        },
        autor,
        principal,
      });

      const scanAceito = resultado.aceitos.includes(clientUuid);
      if (!scanAceito) return resultado;

      const scanGravado = await scanRepo.buscarPorClientUuid(contagemId, clientUuid);
      if (!scanGravado) return resultado;

      // Uma evidência por foto confirmada, todas apontando para o mesmo
      // scan: é a soma das fotos que forma a leitura, não uma foto só. Usa o
      // MESMO client da trava — ainda dentro da mesma transação/lock.
      for (const foto of fotos) {
        const evidencia = await evidenciaRepo.criar(
          {
            auditoria_id: auditoriaId,
            escopo: 'SCAN',
            scan_id: scanGravado.id,
            arquivo_nome: foto.arquivo_nome,
            arquivo_path: foto.arquivo_path,
            mime_type: foto.mime_type,
            tamanho_bytes: foto.tamanho_bytes,
            hash_sha256: foto.hash_sha256,
            descricao: foto.ai_estimated ? 'Estimativa por IA' : null,
            autor_id: autor.id,
          },
          { client },
        );
        await iaAnaliseRepo.vincularAoFechamento(
          foto.id, { scanId: scanGravado.id, evidenciaId: evidencia.id }, { client },
        );
      }

      return resultado;
    },
  );
}

export default { analisar, confirmar, acumuladoDaSku, finalizarSku };
