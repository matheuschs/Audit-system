import multer from 'multer';

import env from '../config/env.js';
import { RegraNegocioError, ValidationError } from '../errors/AppError.js';
import { detectarTipoMidia, pareceTexto, pareceXlsx } from '../utils/assinaturaArquivo.js';
import { motivoDeRecusaDoXlsx, motivoDeRecusaPelaDescompactacaoReal } from '../utils/limitesImportacao.js';

/**
 * Upload de arquivos.
 *
 * Memória, não disco: o arquivo é conferido (hash, extensão, leitura das
 * colunas) antes de ir para o armazenamento definitivo. Gravar primeiro e
 * validar depois deixaria arquivos órfãos a cada tentativa frustrada.
 *
 * O limite vem do ambiente e é aplicado pelo multer — a requisição é cortada
 * durante o stream, sem carregar 500 MB na memória para só então recusar.
 */

const EXTENSOES_PLANILHA = /\.(csv|xlsx|txt)$/i;

const MIMES_PLANILHA = new Set([
  'text/csv',
  'text/plain',
  'application/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream', // navegadores mandam isto para .csv com frequência
]);

function filtroPlanilha(req, arquivo, callback) {
  if (!EXTENSOES_PLANILHA.test(arquivo.originalname)) {
    // O .xls (Excel 97-2003) é citado por nome porque é o caso comum e a
    // recusa genérica não diz o que fazer: é um formato binário antigo que a
    // biblioteca de planilhas do projeto não lê, e "Salvar como .xlsx" no
    // próprio Excel resolve em um clique.
    const ehXlsAntigo = /\.xls$/i.test(arquivo.originalname);
    return callback(
      new ValidationError(
        [{
          campo: 'arquivo',
          mensagem: ehXlsAntigo
            ? 'Arquivos .xls (Excel 97-2003) não são aceitos. Abra a planilha no Excel e '
              + 'use "Salvar como" para gravar em .xlsx, ou exporte em .csv.'
            : 'Envie um arquivo .csv ou .xlsx',
        }],
        'Formato de arquivo não suportado.',
      ),
    );
  }
  if (!MIMES_PLANILHA.has(arquivo.mimetype)) {
    return callback(
      new ValidationError(
        [{ campo: 'arquivo', mensagem: `Tipo de conteúdo não aceito: ${arquivo.mimetype}` }],
        'Formato de arquivo não suportado.',
      ),
    );
  }
  return callback(null, true);
}

const uploadPlanilha = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.STORAGE_MAX_FILE_MB * 1024 * 1024 * 5, // planilha tem limite próprio
    files: 1,
  },
  fileFilter: filtroPlanilha,
});

/**
 * O nome que o cliente manda vai para colunas `arquivo_nome VARCHAR(255)` e para a trilha: nome
 * maior estourava no INSERT (500). Aqui, o ponto único de entrada de upload, o nome é limitado
 * mantendo a extensão (o tipo do arquivo segue legível).
 */
export const NOME_ARQUIVO_MAX = 200;

export function limitarNomeDoArquivo(nome) {
  if (typeof nome !== 'string') return nome;
  // Conta por ponto de código, não por unidade UTF-16: cortar no meio de um par substituto
  // (emoji, caractere fora do plano básico) deixa um surrogate solto e o INSERT quebra.
  // Conta e devolve SEMPRE a forma NFC: o nome NFD (macOS) tem mais pontos reais que o teste.
  const normalizado = nome.normalize('NFC');
  const pontos = Array.from(normalizado);
  if (pontos.length <= NOME_ARQUIVO_MAX) return normalizado;
  const extensao = (normalizado.match(/\.[a-z0-9]{1,10}$/i) ?? [''])[0];
  return `${pontos.slice(0, NOME_ARQUIVO_MAX - extensao.length).join('')}${extensao}`;
}

/** Middleware pronto para a rota de importação de saldo. */
export function receberPlanilha(campo = 'arquivo') {
  const handler = uploadPlanilha.single(campo);

  return (req, res, next) =>
    handler(req, res, async (erro) => {
      if (erro) return next(traduzirErro(erro, env.STORAGE_MAX_FILE_MB * 5));
      if (!req.file) {
        return next(
          new ValidationError([{ campo, mensagem: 'Nenhum arquivo foi enviado.' }]),
        );
      }
      req.file.originalname = limitarNomeDoArquivo(req.file.originalname);
      const ehXlsx = /\.xlsx$/i.test(req.file.originalname);
      const conteudoValido = ehXlsx ? pareceXlsx(req.file.buffer) : pareceTexto(req.file.buffer);
      if (!conteudoValido) return next(conteudoInvalido(campo));
      if (ehXlsx) {
        let motivo;
        try {
          motivo = motivoDeRecusaDoXlsx(req.file.buffer)
            ?? await motivoDeRecusaPelaDescompactacaoReal(req.file.buffer);
        } catch (falha) {
          return next(falha);
        }
        if (motivo) {
          return next(new ValidationError([{ campo, mensagem: motivo }], 'Planilha recusada.'));
        }
      }
      return next();
    });
}

/** O arquivo declara um formato e o conteúdo é outro — recusa sem dizer o que viu. */
function conteudoInvalido(campo) {
  return new ValidationError(
    [{ campo, mensagem: 'O conteúdo do arquivo não corresponde ao formato informado.' }],
    'Formato de arquivo não suportado.',
  );
}

/**
 * Confere a assinatura real e passa a valer o tipo DETECTADO, não o declarado:
 * é ele que `evidenciaService` grava e devolve no download.
 */
function exigirMidiaReal(req, campo, permitidos) {
  const real = detectarTipoMidia(req.file.buffer);
  if (!real || !permitidos.has(real)) return conteudoInvalido(campo);
  req.file.mimetype = real;
  return null;
}

// --- evidências (RN-28) -----------------------------------------------------
//
// Foto de prateleira, PDF de nota fiscal — quatro tipos, nada mais.
const EVIDENCIA_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

function filtroEvidencia(req, arquivo, callback) {
  if (!EVIDENCIA_MIMES.has(arquivo.mimetype)) {
    return callback(
      new ValidationError(
        [{ campo: 'arquivo', mensagem: `Tipo de arquivo não aceito: ${arquivo.mimetype}` }],
        'Envie uma imagem (JPEG/PNG/WEBP) ou um PDF.',
      ),
    );
  }
  return callback(null, true);
}

// O teto aqui é de infraestrutura, não de negócio: existe só para não deixar
// o multer aceitar um arquivo absurdo antes mesmo de a requisição chegar ao
// service. O limite que REALMENTE vale — configurável por parâmetro, e
// congelado na auditoria como todo o resto — é conferido em
// evidenciaService, contra o tamanho real do buffer recebido. Um valor
// configurado maior que este teto exigiria subir também `STORAGE_MAX_FILE_MB`
// no ambiente; um valor menor é sempre respeitado.
const uploadEvidencia = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.STORAGE_MAX_FILE_MB * 1024 * 1024 * 3,
    files: 1,
  },
  fileFilter: filtroEvidencia,
});

export function receberEvidencia(campo = 'arquivo') {
  const handler = uploadEvidencia.single(campo);

  return (req, res, next) =>
    handler(req, res, (erro) => {
      if (erro) return next(traduzirErro(erro, env.STORAGE_MAX_FILE_MB * 3));
      if (!req.file) {
        return next(new ValidationError([{ campo, mensagem: 'Nenhum arquivo foi enviado.' }]));
      }
      req.file.originalname = limitarNomeDoArquivo(req.file.originalname);
      return next(exigirMidiaReal(req, campo, EVIDENCIA_MIMES) ?? undefined);
    });
}

// --- contagem visual por IA (docs/10-contagem-visual-ia.md) -----------------
//
// Só imagem — nunca PDF, ao contrário de evidência de tratativa: é uma foto
// de câmera, não um documento anexado. Mesmo desenho de duas camadas do
// teto: VISUAL_COUNT_MAX_IMAGE_MB aqui é o técnico (multer); o limite de
// NEGÓCIO (congelável por auditoria) é conferido dentro do
// VisualCountingService, contra o buffer real.
const FOTO_CONTAGEM_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function filtroFotoContagem(req, arquivo, callback) {
  if (!FOTO_CONTAGEM_MIMES.has(arquivo.mimetype)) {
    return callback(
      new ValidationError(
        [{ campo: 'arquivo', mensagem: `Tipo de arquivo não aceito: ${arquivo.mimetype}` }],
        'Envie uma imagem (JPEG/PNG/WEBP).',
      ),
    );
  }
  return callback(null, true);
}

const uploadFotoContagem = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.VISUAL_COUNT_MAX_IMAGE_MB * 1024 * 1024,
    files: 1,
  },
  fileFilter: filtroFotoContagem,
});

export function receberFotoContagem(campo = 'arquivo') {
  const handler = uploadFotoContagem.single(campo);

  return (req, res, next) =>
    handler(req, res, (erro) => {
      if (erro) return next(traduzirErro(erro, env.VISUAL_COUNT_MAX_IMAGE_MB));
      if (!req.file) {
        return next(new ValidationError([{ campo, mensagem: 'Nenhuma fotografia foi enviada.' }]));
      }
      req.file.originalname = limitarNomeDoArquivo(req.file.originalname);
      return next(exigirMidiaReal(req, campo, FOTO_CONTAGEM_MIMES) ?? undefined);
    });
}

function traduzirErro(erro, limiteMb) {
  if (erro instanceof multer.MulterError) {
    if (erro.code === 'LIMIT_FILE_SIZE') {
      return new RegraNegocioError(
        'ARQUIVO_MUITO_GRANDE',
        `O arquivo excede o limite de ${limiteMb} MB.`,
      );
    }
    if (erro.code === 'LIMIT_UNEXPECTED_FILE') {
      return new ValidationError([{ campo: 'arquivo', mensagem: 'Envie um único arquivo.' }]);
    }
  }
  return erro;
}

export default receberPlanilha;
