import archiver from 'archiver';

import { ACAO_LOG } from '../../config/constants.js';
import { CHAVES } from '../../config/parametros.js';
import { withTransaction } from '../../config/database.js';
import { NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import evidenciaRepo from '../../repositories/evidencia.repository.js';
import justificativaRepo from '../../repositories/justificativa.repository.js';
import resultadoRepo from '../../repositories/resultado.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import auditoriaService from '../auditoria/auditoriaService.js';
import storage from '../../config/storage.js';
import { STATUS, STATUS_TRATATIVA } from '../auditoria/statusMachine.js';

/**
 * Evidências (RN-28) — anexo com prova de integridade.
 *
 * O arquivo nunca fica acessível por URL direta: toda leitura passa pelo
 * service, que confere acesso à auditoria antes de abrir o stream. É o mesmo
 * motivo de `arquivo_path` nunca sair em nenhum serializer — o caminho no
 * disco não é informação do cliente, só uma chave interna.
 */

const PASTA = 'evidencias';

export async function listar(auditoriaId, principal, filtros = {}) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  return evidenciaRepo.listar(auditoriaId, filtros);
}

/**
 * Envia um anexo, em qualquer um dos três escopos.
 *
 * @param {object} entrada
 * @param {'AUDITORIA'|'ITEM'|'JUSTIFICATIVA'} entrada.escopo
 * @param {string} entrada.auditoriaId
 * @param {string} [entrada.produtoId]        obrigatório para ITEM/JUSTIFICATIVA
 * @param {string} [entrada.justificativaId]  obrigatório para JUSTIFICATIVA
 * @param {{ buffer: Buffer, originalname: string, mimetype: string }} entrada.arquivo
 */
export async function enviar({
  escopo, auditoriaId, produtoId, justificativaId, arquivo, descricao, autor, principal,
}) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  garantirJanela(auditoria, escopo);

  const congelados = auditoria.parametros_congelados?.parametros ?? {};
  const tamanhoMaximoMb = Number(congelados[CHAVES.EVIDENCIA_TAMANHO_MAX_MB] ?? 10);
  const maximoPorItem = Number(congelados[CHAVES.EVIDENCIA_MAX_POR_ITEM] ?? 5);
  const tiposPermitidos = congelados[CHAVES.EVIDENCIA_TIPOS]
    ?? ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

  if (!tiposPermitidos.includes(arquivo.mimetype)) {
    throw new RegraNegocioError(
      'TIPO_NAO_PERMITIDO',
      `Tipo de arquivo não aceito para evidências: ${arquivo.mimetype}.`,
      { permitidos: tiposPermitidos },
    );
  }
  if (arquivo.buffer.length > tamanhoMaximoMb * 1024 * 1024) {
    throw new RegraNegocioError(
      'ARQUIVO_MUITO_GRANDE',
      `O arquivo excede o limite configurado de ${tamanhoMaximoMb} MB.`,
    );
  }

  let itemResultadoId = null;
  let justificativa = null;

  if (escopo !== 'AUDITORIA') {
    const item = await resultadoRepo.obterItem(auditoriaId, produtoId);
    if (!item) throw new NaoEncontradoError('Item apurado');
    itemResultadoId = item.id;

    const existentes = await evidenciaRepo.listar(auditoriaId, { itemResultadoId });
    if (existentes.length >= maximoPorItem) {
      throw new RegraNegocioError(
        'LIMITE_DE_EVIDENCIAS',
        `Este item já tem ${existentes.length} evidência(s) — o máximo configurado é ${maximoPorItem}.`,
        { maximo: maximoPorItem },
      );
    }

    if (escopo === 'JUSTIFICATIVA') {
      justificativa = await justificativaRepo.buscarPorId(justificativaId);
      if (!justificativa || String(justificativa.item_resultado_id) !== String(itemResultadoId)) {
        throw new NaoEncontradoError('Justificativa deste item');
      }
    }
  }

  const salvo = await storage.salvar(arquivo.buffer, {
    pasta: `${PASTA}/${auditoriaId}`,
    nomeOriginal: arquivo.originalname,
  });

  return withTransaction(async (client) => {
    const evidencia = await evidenciaRepo.criar(
      {
        auditoria_id: auditoriaId,
        escopo,
        item_resultado_id: itemResultadoId,
        justificativa_id: justificativa?.id ?? null,
        arquivo_nome: arquivo.originalname,
        arquivo_path: salvo.caminho,
        mime_type: arquivo.mimetype,
        tamanho_bytes: salvo.bytes,
        hash_sha256: salvo.hash,
        descricao,
        autor_id: autor.id,
      },
      { client },
    );

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.CRIAR,
        entidade: 'auditoria_evidencias',
        entidadeId: evidencia.id,
        auditoriaId,
        valoresNovos: {
          escopo, arquivo: arquivo.originalname, hash: salvo.hash.slice(0, 16),
        },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return evidencia;
  });
}

/** Metadados + stream de leitura, para a rota de download. */
export async function baixar(evidenciaId, principal) {
  const evidencia = await evidenciaRepo.buscarPorId(evidenciaId);
  if (!evidencia || evidencia.deleted_at) throw new NaoEncontradoError('Evidência');

  const auditoria = await auditoriaRepo.buscarPorId(evidencia.auditoria_id);
  if (!auditoria) throw new NaoEncontradoError('Evidência');
  await auditoriaService.garantirAcesso(auditoria, principal);

  return { evidencia, stream: storage.abrirLeitura(evidencia.arquivo_path) };
}

/**
 * Monta o zip com todas as evidências ativas da auditoria (T33) e devolve o
 * arquivo já montado (`archiver` no nível 'store' — as evidências já são
 * imagens/PDF comprimidos, recomprimir só custa CPU) junto do nome sugerido.
 *
 * Não streama direto na resposta: um erro de leitura no meio do arquivo já
 * teria mandado o header 200 e corrompido o zip no cliente sem chance de
 * virar um 4xx/5xx. Monta em memória — o mesmo compromisso que `xlsx.js` já
 * assume para os relatórios — e só então grava a trilha e escreve a resposta.
 */
export async function baixarZip(auditoriaId, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  const evidencias = await evidenciaRepo.listarComCaminho(auditoriaId);
  if (!evidencias.length) {
    throw new RegraNegocioError('SEM_EVIDENCIAS', 'Esta auditoria não tem evidências para baixar.');
  }

  const nomesUsados = new Map();
  const arquivo = archiver('zip', { zlib: { level: 0 } });
  const partes = [];
  arquivo.on('data', (parte) => partes.push(parte));

  for (const evidencia of evidencias) {
    const nome = nomeUnico(evidencia.arquivo_nome, nomesUsados);
    arquivo.append(storage.abrirLeitura(evidencia.arquivo_path), { name: nome });
  }

  const finalizado = new Promise((resolve, reject) => {
    arquivo.on('end', resolve);
    arquivo.on('error', reject);
  });
  await arquivo.finalize();
  await finalizado;

  return {
    buffer: Buffer.concat(partes),
    total: evidencias.length,
    nomeArquivo: `evidencias-auditoria-${auditoria.numero}.zip`,
  };
}

/** Desambigua nomes repetidos ("foto.jpg", "foto (1).jpg", "foto (2).jpg", ...). */
function nomeUnico(nomeOriginal, nomesUsados) {
  const contagem = nomesUsados.get(nomeOriginal) ?? 0;
  nomesUsados.set(nomeOriginal, contagem + 1);
  if (contagem === 0) return nomeOriginal;

  const ponto = nomeOriginal.lastIndexOf('.');
  const base = ponto === -1 ? nomeOriginal : nomeOriginal.slice(0, ponto);
  const extensao = ponto === -1 ? '' : nomeOriginal.slice(ponto);
  return `${base} (${contagem})${extensao}`;
}

/**
 * Exclusão (soft delete, com motivo).
 *
 * Sem checagem de "é o autor" aqui: a rota já exige `evidencia.excluir`, uma
 * permissão que nem todo perfil com `evidencia.enviar` recebe (o Gestor da
 * Loja, por exemplo, anexa evidência mas não apaga a de ninguém, nem a
 * própria). Evidência é prova; removê-la é decisão de quem administra a
 * tratativa, não de quem só documentou algo.
 */
export async function excluir(evidenciaId, motivo, autor, principal) {
  const evidencia = await evidenciaRepo.buscarPorId(evidenciaId);
  if (!evidencia || evidencia.deleted_at) throw new NaoEncontradoError('Evidência');

  const auditoria = await auditoriaRepo.buscarPorId(evidencia.auditoria_id);
  if (!auditoria) throw new NaoEncontradoError('Evidência');
  await auditoriaService.garantirAcesso(auditoria, principal);
  garantirJanela(auditoria, evidencia.escopo);

  return withTransaction(async (client) => {
    const excluida = await evidenciaRepo.excluir(evidenciaId, { motivo, autorId: autor.id }, { client });
    if (!excluida) throw new NaoEncontradoError('Evidência');

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.EXCLUIR,
        entidade: 'auditoria_evidencias',
        entidadeId: evidenciaId,
        auditoriaId: evidencia.auditoria_id,
        valoresNovos: { motivo },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return excluida;
  });
}

// ---------------------------------------------------------------------------

function garantirJanela(auditoria, escopo) {
  // Evidência de escopo AUDITORIA cobre uma janela mais larga: pode ser a
  // foto de uma prateleira tirada no meio da própria contagem, não só depois
  // que o resultado existe. ITEM e JUSTIFICATIVA exigem que o item apurado já
  // exista, o que só acontece a partir de CONTAGEM_FINALIZADA.
  const permitidos = escopo === 'AUDITORIA'
    ? [STATUS.EM_CONTAGEM, ...STATUS_TRATATIVA]
    : STATUS_TRATATIVA;

  if (!permitidos.includes(auditoria.status)) {
    throw new RegraNegocioError(
      'FORA_DA_JANELA_DE_TRATATIVA',
      `Auditoria em ${auditoria.status} não admite anexar evidência agora.`,
      { status: auditoria.status },
    );
  }
}

export default { listar, enviar, baixar, baixarZip, excluir };
