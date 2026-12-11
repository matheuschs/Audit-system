import bcrypt from 'bcrypt';

import env from '../../config/env.js';
import { ACAO_LOG } from '../../config/constants.js';
import { withTransaction } from '../../config/database.js';
import { getLogger } from '../../config/logger.js';
import { NaoAutenticadoError, RegraNegocioError } from '../../errors/AppError.js';
import usuarioRepo from '../../repositories/usuario.repository.js';
import refreshTokenRepo from '../../repositories/refreshToken.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import bloqueioLogin from './bloqueioLogin.js';
import tokenService from './tokenService.js';

/**
 * Autenticação.
 *
 * Regra transversal: nenhuma resposta revela se um e-mail existe. E-mail
 * inexistente, senha errada e usuário desativado produzem exatamente a mesma
 * mensagem e o mesmo custo de tempo.
 */

/** Hash descartável usado para igualar o tempo de resposta quando o e-mail não existe. */
const HASH_FICTICIO = '$2b$12$abcdefghijklmnopqrstuuT8Bt3/BC1lXqEUgcBQOqxCPiJ8kWQO';

const CREDENCIAIS_INVALIDAS = 'E-mail ou senha incorretos.';
const MENSAGEM_BLOQUEADO =
  'Muitas tentativas incorretas a partir deste acesso. Tente novamente em alguns minutos.';

export async function login({ email, senha, ip, userAgent }) {
  // Teto global por e-mail (todos os IPs somados): acima do limiar, toda tentativa espera, igual
  // para e-mail existente ou não e sem bloquear o dono (ver bloqueioLogin.js).
  const atraso = bloqueioLogin.atrasoMs(email);
  if (atraso > 0) await new Promise((r) => { setTimeout(r, atraso); });

  // Bloqueio por e-mail+IP, ANTES de consultar o banco: a resposta e o custo são os mesmos para
  // e-mail cadastrado ou não (ver bloqueioLogin.js).
  if (bloqueioLogin.estaBloqueado(email, ip)) {
    const usuario = await usuarioRepo.buscarPorEmail(email);
    await registrarFalha({ email, usuarioId: usuario?.id, motivo: 'BLOQUEADO', ip, userAgent });
    throw new NaoAutenticadoError(MENSAGEM_BLOQUEADO, 'CONTA_BLOQUEADA');
  }

  const usuario = await usuarioRepo.buscarPorEmail(email);

  if (!usuario) {
    // Compara mesmo assim: sem isto, a diferença de tempo entre "e-mail
    // inexistente" e "senha errada" permite enumerar usuários válidos.
    await bcrypt.compare(senha, HASH_FICTICIO);
    return recusarCredenciais({ email, motivo: 'EMAIL_INEXISTENTE', ip, userAgent });
  }

  const senhaConfere = await bcrypt.compare(senha, usuario.senha_hash);

  if (!senhaConfere) {
    return recusarCredenciais({ email, usuarioId: usuario.id, motivo: 'SENHA_INCORRETA', ip, userAgent });
  }

  if (!usuario.ativo) {
    await registrarFalha({ email, usuarioId: usuario.id, motivo: 'INATIVO', ip, userAgent });
    // A senha já conferiu, então dizer que o cadastro espera aprovação não
    // revela nada a quem não é o dono da conta.
    if (usuario.perfil_solicitado) {
      throw new NaoAutenticadoError(
        'Seu cadastro está aguardando aprovação de um administrador.',
        'CADASTRO_PENDENTE',
      );
    }
    throw new NaoAutenticadoError(CREDENCIAIS_INVALIDAS);
  }

  bloqueioLogin.limpar(email, ip);
  await usuarioRepo.registrarLoginSucesso(usuario.id);
  const sessao = await emitirSessao({ usuarioId: usuario.id, ip, userAgent });

  await auditLogRepo.registrar({
    usuarioId: usuario.id,
    usuarioNome: usuario.nome,
    acao: ACAO_LOG.LOGIN,
    entidade: 'usuarios',
    entidadeId: usuario.id,
    contexto: { user_agent: userAgent },
    ip,
    userAgent,
  });

  return { ...sessao, deve_trocar_senha: usuario.deve_trocar_senha };
}

/**
 * Renova a sessão. O refresh token é de uso único: cada renovação revoga o
 * token apresentado e emite outro na mesma família.
 */
export async function renovar({ refreshToken, ip, userAgent }) {
  const hash = tokenService.hashRefreshToken(refreshToken);
  const registro = await refreshTokenRepo.buscarPorHash(hash);

  if (!registro) {
    throw new NaoAutenticadoError('Sessão inválida. Faça login novamente.');
  }

  // --- caminhos de recusa -------------------------------------------------
  //
  // ATENÇÃO: a revogação e o log destes casos precisam ser COMMITADOS antes
  // de lançar o erro. Se ficassem dentro da mesma transação do caminho feliz,
  // o `throw` provocaria ROLLBACK e desfaria a própria revogação — o token
  // roubado continuaria valendo e o evento de segurança sumiria do log.

  if (registro.revogado_em) {
    // Token já revogado sendo reapresentado: ou é uma cópia antiga no
    // dispositivo, ou o token foi roubado. Nos dois casos, derruba a família.
    await withTransaction(async (client) => {
      const revogados = await refreshTokenRepo.revogarFamilia(
        registro.familia_id,
        'REUSO_DETECTADO',
        { client },
      );
      await auditLogRepo.registrar(
        {
          usuarioId: registro.usuario_id,
          acao: ACAO_LOG.ACESSO_NEGADO,
          entidade: 'refresh_tokens',
          entidadeId: null,
          contexto: {
            motivo: 'REUSO_DE_REFRESH_TOKEN',
            familia_id: registro.familia_id,
            tokens_revogados: revogados,
          },
          ip,
          userAgent,
        },
        { client },
      );
    });

    throw new NaoAutenticadoError(
      'Sessão encerrada por motivo de segurança. Faça login novamente.',
    );
  }

  if (new Date(registro.expira_em) <= new Date()) {
    await refreshTokenRepo.revogar(registro.id, 'EXPIRADO');
    throw new NaoAutenticadoError('Sessão expirada. Faça login novamente.');
  }

  if (!registro.usuario_ativo || registro.usuario_removido_em) {
    await refreshTokenRepo.revogarFamilia(registro.familia_id, 'USUARIO_INATIVO');
    throw new NaoAutenticadoError('Sessão inválida. Faça login novamente.');
  }

  // --- rotação ------------------------------------------------------------
  // Aqui a transação é correta: revogar o token atual e emitir o novo par
  // precisam acontecer juntos ou não acontecer.
  return withTransaction(async (client) => {
    // Releitura sob lock: se duas renovações do mesmo token chegarem juntas,
    // a segunda encontra o registro já revogado e é recusada.
    const atual = await refreshTokenRepo.buscarPorHash(hash, { client, paraAtualizar: true });
    if (!atual || atual.revogado_em) {
      throw new NaoAutenticadoError('Sessão inválida. Faça login novamente.');
    }

    await refreshTokenRepo.revogar(atual.id, 'ROTACIONADO', { client });

    return emitirSessao({
      usuarioId: atual.usuario_id,
      familiaId: atual.familia_id,
      substituiId: atual.id,
      ip,
      userAgent,
      client,
    });
  });
}

export async function logout({ refreshToken, usuarioId, ip, userAgent }) {
  if (!refreshToken) return;
  const hash = tokenService.hashRefreshToken(refreshToken);
  const registro = await refreshTokenRepo.buscarPorHash(hash);
  if (!registro) return;

  await refreshTokenRepo.revogar(registro.id, 'LOGOUT');
  await auditLogRepo.registrar({
    usuarioId: usuarioId ?? registro.usuario_id,
    acao: ACAO_LOG.LOGOUT,
    entidade: 'usuarios',
    entidadeId: registro.usuario_id,
    ip,
    userAgent,
  });
}

export async function logoutTodos({ usuarioId, ip, userAgent }) {
  const total = await refreshTokenRepo.revogarTodosDoUsuario(usuarioId, 'LOGOUT_TOTAL');
  await auditLogRepo.registrar({
    usuarioId,
    acao: ACAO_LOG.LOGOUT,
    entidade: 'usuarios',
    entidadeId: usuarioId,
    contexto: { escopo: 'todas_as_sessoes', sessoes_encerradas: total },
    ip,
    userAgent,
  });
  return total;
}

export async function trocarSenha({ usuarioId, senhaAtual, senhaNova, ip, userAgent }) {
  const hashAtual = await usuarioRepo.buscarSenhaHash(usuarioId);
  if (!hashAtual) throw new NaoAutenticadoError();

  const confere = await bcrypt.compare(senhaAtual, hashAtual);
  if (!confere) {
    throw new RegraNegocioError('SENHA_ATUAL_INCORRETA', 'A senha atual informada está incorreta.');
  }

  if (await bcrypt.compare(senhaNova, hashAtual)) {
    throw new RegraNegocioError(
      'SENHA_REPETIDA',
      'A nova senha precisa ser diferente da senha atual.',
    );
  }

  const novoHash = await bcrypt.hash(senhaNova, env.BCRYPT_ROUNDS);

  await withTransaction(async (client) => {
    await usuarioRepo.definirSenha(usuarioId, novoHash, { client, deveTrocar: false });
    // Trocar a senha encerra as demais sessões — comportamento esperado
    // quando a troca acontece por suspeita de comprometimento.
    await refreshTokenRepo.revogarTodosDoUsuario(usuarioId, 'TROCA_DE_SENHA', { client });
    await auditLogRepo.registrar(
      {
        usuarioId,
        acao: ACAO_LOG.TROCAR_SENHA,
        entidade: 'usuarios',
        entidadeId: usuarioId,
        ip,
        userAgent,
      },
      { client },
    );
  });
}

/** Perfil, permissões e escopos do usuário autenticado. */
export async function contextoDoUsuario(usuarioId) {
  const [usuario, permissoes, vinculos] = await Promise.all([
    usuarioRepo.buscarPorId(usuarioId),
    usuarioRepo.listarPermissoes(usuarioId),
    usuarioRepo.listarVinculos(usuarioId),
  ]);
  if (!usuario) throw new NaoAutenticadoError();
  return { usuario, permissoes, vinculos };
}

// ---------------------------------------------------------------------------

async function emitirSessao({ usuarioId, familiaId, substituiId, ip, userAgent, client }) {
  const { usuario, permissoes, vinculos } = await contextoDoUsuario(usuarioId);

  const refresh = tokenService.gerarRefreshToken({ familiaId });
  const accessToken = tokenService.gerarAccessToken({
    usuario, permissoes, vinculos, familiaId: refresh.familiaId,
  });

  await refreshTokenRepo.criar(
    {
      usuarioId,
      tokenHash: refresh.hash,
      familiaId: refresh.familiaId,
      expiraEm: refresh.expiraEm,
      userAgent,
      ip,
      substituiId,
    },
    { client },
  );

  return {
    access_token: accessToken,
    refresh_token: refresh.token,
    expira_em: refresh.expiraEm.toISOString(),
    usuario: {
      id: String(usuario.id),
      nome: usuario.nome,
      email: usuario.email,
    },
    permissoes,
    vinculos: vinculos.map((v) => ({
      perfil: v.perfil,
      escopo_tipo: v.escopo_tipo,
      escopo_id: v.escopo_id === null ? null : String(v.escopo_id),
    })),
  };
}

/** Conta a falha do par e-mail+IP e responde sempre o mesmo 401 genérico (existente ou não). */
async function recusarCredenciais({ email, usuarioId, motivo, ip, userAgent }) {
  const tentativas = bloqueioLogin.registrarFalha(email, ip);
  await registrarFalha({ email, usuarioId, motivo, tentativas, ip, userAgent });
  const falhasGlobais = bloqueioLogin.alertaPendente(email);
  if (falhasGlobais) {
    // Uma vez por janela: muitas falhas para a mesma conta vindas de IPs diferentes.
    getLogger().warn({ email, falhas_globais: falhasGlobais }, 'login: força bruta distribuída contra um e-mail');
    await registrarFalha({ email, usuarioId, motivo: 'FORCA_BRUTA_DISTRIBUIDA', tentativas: falhasGlobais, ip, userAgent });
  }
  throw new NaoAutenticadoError(CREDENCIAIS_INVALIDAS);
}

async function registrarFalha({ email, usuarioId, motivo, tentativas, ip, userAgent }) {
  await auditLogRepo.registrar({
    usuarioId: usuarioId ?? null,
    acao: ACAO_LOG.LOGIN_FALHA,
    entidade: 'usuarios',
    entidadeId: usuarioId ?? null,
    contexto: { email, motivo, tentativas },
    ip,
    userAgent,
  });
}

export default {
  login,
  renovar,
  logout,
  logoutTodos,
  trocarSenha,
  contextoDoUsuario,
};
