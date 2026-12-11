import importacaoUsuarioService from '../services/usuario/importacao/importacaoUsuarioService.js';
import { dadosValidados } from '../middlewares/validate.js';

function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

function serializarImportacao(importacao) {
  if (!importacao) return null;
  return {
    id: String(importacao.id),
    arquivo_nome: importacao.arquivo_nome,
    formato: importacao.formato,
    status: importacao.status,
    total_linhas: importacao.total_linhas,
    criados: importacao.criados,
    ignorados: importacao.ignorados,
    falhas: importacao.falhas,
    created_at: importacao.created_at,
    concluida_em: importacao.concluida_em,
    expira_em: importacao.expira_em,
  };
}

export async function baixarModelo(req, res) {
  res.set('Content-Disposition', 'attachment; filename="modelo-importacao-usuarios.xlsx"');
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(Buffer.from(await importacaoUsuarioService.modelo()));
}

export async function receber(req, res) {
  const resultado = await importacaoUsuarioService.receber({ arquivo: req.file, autor: autorDe(req) });
  res.status(201).json({ ...resultado, importacao: serializarImportacao(resultado.importacao) });
}

export async function analisar(req, res) {
  const { importacaoId } = dadosValidados(req, 'params');
  const resultado = await importacaoUsuarioService.analisar({
    importacaoId,
    mapeamento: req.body.mapeamento,
    autor: autorDe(req),
  });
  res.json({ ...resultado, importacao: serializarImportacao(resultado.importacao) });
}

export async function validar(req, res) {
  const { importacaoId } = dadosValidados(req, 'params');
  const resultado = await importacaoUsuarioService.validar({
    importacaoId,
    linhasEditadas: req.body.linhas,
    autor: autorDe(req),
  });
  res.json({ ...resultado, importacao: serializarImportacao(resultado.importacao) });
}

export async function confirmar(req, res) {
  const { importacaoId } = dadosValidados(req, 'params');
  const resultado = await importacaoUsuarioService.confirmar({
    importacaoId,
    linhas: req.body.linhas,
    privilegiadosConfirmados: req.body.privilegiados_confirmados,
    autor: autorDe(req),
  });
  res.json({ ...resultado, importacao: serializarImportacao(resultado.importacao) });
}

export async function obter(req, res) {
  const { importacaoId } = dadosValidados(req, 'params');
  const importacao = await importacaoUsuarioService.obter({ importacaoId, autor: autorDe(req) });
  res.json(serializarImportacao(importacao));
}

export async function baixarRelatorio(req, res) {
  const { importacaoId } = dadosValidados(req, 'params');
  const buffer = await importacaoUsuarioService.relatorio({ importacaoId, autor: autorDe(req) });
  res.set('Content-Disposition', `attachment; filename="importacao-${importacaoId}-nao-importados.xlsx"`);
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(Buffer.from(buffer));
}

export async function baixarCredenciais(req, res) {
  const { importacaoId } = dadosValidados(req, 'params');
  const buffer = await importacaoUsuarioService.credenciais({ importacaoId, autor: autorDe(req) });
  res.set('Content-Disposition', `attachment; filename="importacao-${importacaoId}-credenciais.xlsx"`);
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(Buffer.from(buffer));
}

export default {
  baixarModelo,
  receber,
  analisar,
  validar,
  confirmar,
  obter,
  baixarRelatorio,
  baixarCredenciais,
};
