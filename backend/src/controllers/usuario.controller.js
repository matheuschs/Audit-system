import usuarioService from '../services/usuario/usuarioService.js';
import perfilRepo from '../repositories/perfil.repository.js';
import { dadosValidados } from '../middlewares/validate.js';
import {
  serializarLista,
  serializarUsuario,
  serializarUsuarioDoDiretorio,
  serializarVinculos,
} from '../serializers/usuario.serializer.js';

/** Dados do autor da ação, para a trilha de auditoria. */
function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export async function listar(req, res) {
  const filtros = dadosValidados(req, 'query');
  const pagina = await usuarioService.listar(filtros, req.principal);
  res.json(serializarLista(pagina));
}

export async function obter(req, res) {
  const { id } = dadosValidados(req, 'params');
  const usuario = await usuarioService.obter(id, req.principal);
  res.json(serializarUsuarioDoDiretorio(usuario));
}

export async function criar(req, res) {
  const { usuario, senha_provisoria: senhaProvisoria } = await usuarioService.criar(
    req.body,
    autorDe(req),
    req.principal,
  );
  res.status(201).json({
    ...serializarUsuario(usuario),
    // Retornada apenas nesta resposta; não é recuperável depois.
    ...(senhaProvisoria ? { senha_provisoria: senhaProvisoria } : {}),
  });
}

export async function atualizar(req, res) {
  const { id } = dadosValidados(req, 'params');
  const usuario = await usuarioService.atualizar(id, req.body, autorDe(req));
  res.json(serializarUsuario(usuario));
}

export async function desativar(req, res) {
  const { id } = dadosValidados(req, 'params');
  await usuarioService.desativar(id, autorDe(req));
  res.status(204).end();
}

export async function vincularPerfil(req, res) {
  const { id } = dadosValidados(req, 'params');
  const vinculos = await usuarioService.vincularPerfil(id, req.body, autorDe(req));
  res.status(201).json({ vinculos: serializarVinculos(vinculos) });
}

export async function removerVinculo(req, res) {
  const { id, vinculoId } = dadosValidados(req, 'params');
  const vinculos = await usuarioService.removerVinculo(id, vinculoId, autorDe(req));
  res.json({ vinculos: serializarVinculos(vinculos) });
}

export async function resetarSenha(req, res) {
  const { id } = dadosValidados(req, 'params');
  const resultado = await usuarioService.resetarSenha(id, req.body?.senha, autorDe(req));
  res.json(resultado);
}

export async function listarPerfis(req, res) {
  res.json({ data: await perfilRepo.listar() });
}

export async function listarPermissoes(req, res) {
  res.json({ data: await perfilRepo.listarPermissoes() });
}

export default {
  listar,
  obter,
  criar,
  atualizar,
  desativar,
  vincularPerfil,
  removerVinculo,
  resetarSenha,
  listarPerfis,
  listarPermissoes,
};
