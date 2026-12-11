import { RegraNegocioError } from '../../errors/AppError.js';
import usuarioRepo from '../../repositories/usuario.repository.js';

/**
 * Garante que o usuário escolhido como gestor da regional ou responsável da
 * loja existe e está ativo. O vínculo é só informativo (não concede perfil nem
 * escopo), mas apontar para alguém desligado deixaria o contato inútil.
 */
export async function exigirUsuarioAtivo(id, { codigo, rotulo }) {
  const usuario = await usuarioRepo.buscarPorId(id);
  if (!usuario) {
    throw new RegraNegocioError(codigo, `${rotulo} informado não existe.`);
  }
  if (!usuario.ativo) {
    throw new RegraNegocioError(codigo, `${rotulo} informado está inativo.`);
  }
  return usuario;
}

export default { exigirUsuarioAtivo };
