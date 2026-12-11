import bcrypt from 'bcrypt';

import env from '../../config/env.js';
import { ACAO_LOG, PERFIS, PERM } from '../../config/constants.js';
import { query, withTransaction } from '../../config/database.js';
import {
  ConflitoError,
  NaoEncontradoError,
  RegraNegocioError,
} from '../../errors/AppError.js';
import usuarioRepo from '../../repositories/usuario.repository.js';
import perfilRepo from '../../repositories/perfil.repository.js';
import lojaRepo from '../../repositories/loja.repository.js';
import cadastrosBasicosRepo from '../../repositories/cadastrosBasicos.repository.js';
import refreshTokenRepo from '../../repositories/refreshToken.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import eventoService from '../notificacao/eventoService.js';
import { gerarSenhaProvisoria } from '../../utils/senha.js';
import permissaoService from '../auth/permissaoService.js';

/** Regras de negócio de usuários. Não conhece HTTP. */

/**
 * Quem administra usuários (`usuario.editar`, hoje só o Admin) vê o cadastro inteiro. Quem só tem
 * `usuario.listar` (Auditor, Gestor de Auditoria) usa a lista para montar equipe: recebe apenas os
 * candidatos, no formato do seletor — sem ADMIN/Diretoria, sem telefone nem dados de acesso.
 * `resumido` diz ao serializer qual formato é.
 */
const administraUsuarios = (principal) => permissaoService.temPermissao(principal, PERM.USUARIO_EDITAR);

export async function listar(filtros, principal) {
  const consulta = {
    q: filtros.q,
    perfil: filtros.perfil,
    cursor: filtros.cursor,
    limite: filtros.limit,
  };
  if (administraUsuarios(principal)) return usuarioRepo.listar({ ...consulta, ativo: filtros.ativo });
  return { ...(await usuarioRepo.listarCandidatosEquipe(consulta)), resumido: true };
}

export async function obter(id, principal) {
  if (!administraUsuarios(principal)) {
    const candidato = await usuarioRepo.buscarCandidatoEquipe(id);
    if (!candidato) throw new NaoEncontradoError('Usuário');
    return { ...candidato, resumido: true };
  }
  const usuario = await usuarioRepo.buscarPorId(id);
  if (!usuario) throw new NaoEncontradoError('Usuário');
  usuario.vinculos = await usuarioRepo.listarVinculos(id);
  return usuario;
}

/**
 * Quem tem `usuario.criar` mas NÃO tem `perfil.gerenciar` (Gestor de Auditoria e Auditor,
 * 30/11/2026) cadastra só os perfis abaixo da sua função, e com abrangência dentro do próprio
 * escopo (RN-35): o Gestor de Auditoria, Auditor e Ajudante; o Auditor, só Ajudante. Sem esta
 * trava, o cadastro individual daria a qualquer um deles o poder de criar um ADMIN: `perfis` do
 * corpo é aplicado sem outra checagem.
 */
export function perfisQueOAutorPodeCadastrar(principal) {
  const permitidos = new Set();
  if (permissaoService.temPerfil(principal, PERFIS.GESTOR_AUDITORIA)) {
    permitidos.add(PERFIS.AUDITOR).add(PERFIS.AJUDANTE);
  }
  if (permissaoService.temPerfil(principal, PERFIS.AUDITOR)) permitidos.add(PERFIS.AJUDANTE);
  return permitidos;
}

async function garantirPerfisPermitidos(perfis = [], principal) {
  if (!principal || permissaoService.temPermissao(principal, 'perfil.gerenciar')) return;

  const escopo = permissaoService.resolverEscopo(principal);
  const permitidos = perfisQueOAutorPodeCadastrar(principal);
  for (const vinculo of perfis) {
    if (!permitidos.has(vinculo.perfil)) {
      throw new RegraNegocioError(
        'PERFIL_NAO_PERMITIDO',
        permitidos.has(PERFIS.AUDITOR)
          ? 'Você só pode cadastrar usuários com o perfil Auditor ou Ajudante.'
          : 'Você só pode cadastrar usuários com o perfil Ajudante.',
      );
    }
    if (escopo.global) continue;

    const tipo = vinculo.escopo_tipo ?? 'GLOBAL';
    let permitido = false;
    if (tipo === 'REGIONAL') {
      permitido = escopo.regionalIds.includes(String(vinculo.escopo_id));
    } else if (tipo === 'LOJA') {
      const loja = await lojaRepo.buscarPorId(vinculo.escopo_id);
      permitido = Boolean(loja) && (escopo.lojaIds.includes(String(loja.id))
        || escopo.regionalIds.includes(String(loja.regional_id)));
    }
    if (!permitido) {
      throw new RegraNegocioError(
        'ESCOPO_NAO_PERMITIDO',
        'Você só pode dar acesso a lojas e regionais que fazem parte do seu próprio escopo.',
      );
    }
  }
}

export async function criar(dados, autor, principal = null) {
  await garantirPerfisPermitidos(dados.perfis, principal);

  const jaExiste = await usuarioRepo.buscarPorEmail(dados.email);
  if (jaExiste) {
    throw new ConflitoError('EMAIL_EM_USO', 'Já existe um usuário com este e-mail.');
  }

  const senhaProvisoria = dados.senha ?? gerarSenhaProvisoria();
  const senhaHash = await bcrypt.hash(senhaProvisoria, env.BCRYPT_ROUNDS);

  const usuario = await withTransaction((client) => criarNaTransacao(client, {
    ...dados,
    senhaHash,
  }, autor));

  usuario.vinculos = await usuarioRepo.listarVinculos(usuario.id);

  // A senha provisória volta uma única vez, na resposta da criação.
  // Não é persistida em texto e não pode ser recuperada depois.
  return {
    usuario,
    senha_provisoria: dados.senha ? undefined : senhaProvisoria,
  };
}

/**
 * Núcleo da criação de usuário — INSERT, vínculos de perfil, trilha de
 * auditoria e evento, todos numa única transação já aberta pelo chamador.
 *
 * Extraído para que a importação em massa (`importacaoUsuarioService.js`)
 * crie usuários chamando ESTA função, e não um segundo caminho de criação
 * (seção 3 do pedido de importação: "não criar segundo fluxo de cadastro").
 * `criar()` acima é a única outra chamadora, e seu comportamento não mudou —
 * este é só o corpo movido para fora da abertura da transação.
 *
 * @param {object} dados        mesmos campos de `criar()`, mais `senhaHash` já calculado
 * @param {object} autor        quem está criando (para a trilha de auditoria)
 * @param {object} opcoes
 * @param {string} [opcoes.origem='MANUAL']  registrado na trilha de auditoria,
 *   para diferenciar cadastro individual de importação em massa (seção 55 do
 *   pedido de importação: "audit log por usuário... origem IMPORT").
 * @param {boolean} [opcoes.emitirEvento=true]  a importação emite UM evento
 *   agregado para o lote inteiro em vez de um `USUARIO_CRIADO` por linha
 *   (seção 51 do pedido: nada de notificar o mesmo fato centenas de vezes).
 */
export async function criarNaTransacao(client, dados, autor, { origem = 'MANUAL', emitirEvento = true } = {}) {
  const criado = await usuarioRepo.criar(
    {
      nome: dados.nome,
      email: dados.email,
      senha_hash: dados.senhaHash,
      matricula: dados.matricula,
      telefone: dados.telefone,
      ativo: dados.ativo,
      // Senha definida por terceiro sempre exige troca no primeiro acesso.
      deve_trocar_senha: dados.deveTrocarSenha ?? true,
      perfil_solicitado: dados.perfilSolicitado,
      autor_id: autor.id,
    },
    { client },
  );

  for (const vinculo of dados.perfis ?? []) {
    await aplicarVinculo(criado.id, vinculo, autor, client);
  }

  await auditLogRepo.registrar(
    {
      usuarioId: autor.id,
      usuarioNome: autor.nome,
      acao: ACAO_LOG.CRIAR,
      entidade: 'usuarios',
      entidadeId: criado.id,
      valoresNovos: {
        nome: criado.nome,
        email: criado.email,
        ativo: criado.ativo,
        perfis: dados.perfis ?? [],
        origem,
      },
      ip: autor.ip,
      userAgent: autor.userAgent,
    },
    { client },
  );

  if (emitirEvento) {
    await eventoService.emitir(client, {
      tipoCodigo: 'USUARIO_CRIADO',
      contexto: {
        usuario: { id: criado.id, nome: criado.nome, email: criado.email },
        autor: { id: autor.id, nome: autor.nome },
      },
      ocorrencia: `usuario${criado.id}`,
    });
  }

  return criado;
}

export async function atualizar(id, dados, autor) {
  const anterior = await usuarioRepo.buscarPorId(id);
  if (!anterior) throw new NaoEncontradoError('Usuário');

  if (dados.email && dados.email !== anterior.email) {
    const conflito = await usuarioRepo.buscarPorEmail(dados.email);
    if (conflito && String(conflito.id) !== String(id)) {
      throw new ConflitoError('EMAIL_EM_USO', 'Já existe um usuário com este e-mail.');
    }
  }

  return withTransaction(async (client) => {
    const atualizado = await usuarioRepo.atualizar(id, { ...dados, autor_id: autor.id }, { client });
    if (!atualizado) throw new NaoEncontradoError('Usuário');

    // Desativação encerra as sessões abertas imediatamente — sem isso, o
    // access token continuaria válido pelos próximos 15 minutos.
    if (dados.ativo === false && anterior.ativo) {
      await refreshTokenRepo.revogarTodosDoUsuario(id, 'USUARIO_DESATIVADO', { client });
    }

    const log = await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'usuarios',
        entidadeId: id,
        valoresAnteriores: diferencas(anterior, dados),
        valoresNovos: dados,
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    // Só a mudança de acesso vira aviso. Corrigir um telefone ou uma matrícula
    // é manutenção de cadastro e não interessa a ninguém além de quem edita;
    // ativar ou desativar alguém é controle de acesso, e isso interessa.
    //
    // A ocorrência é o id do log que acabou de ser gravado: desativar hoje e de
    // novo daqui a um mês são dois fatos, com dois logs e dois avisos, mas
    // reexecutar este trecho com o mesmo log não duplica nada.
    if (dados.ativo !== undefined && dados.ativo !== anterior.ativo) {
      await eventoService.emitir(client, {
        tipoCodigo: dados.ativo ? 'USUARIO_ATIVADO' : 'USUARIO_DESATIVADO',
        contexto: {
          usuario: { id: atualizado.id, nome: atualizado.nome, email: atualizado.email },
          autor: { id: autor.id, nome: autor.nome },
        },
        ocorrencia: `log${log.id}`,
      });
    }

    atualizado.vinculos = await usuarioRepo.listarVinculos(id, { client });
    return atualizado;
  });
}

export async function desativar(id, autor) {
  if (String(id) === String(autor.id)) {
    throw new RegraNegocioError(
      'AUTOEXCLUSAO',
      'Você não pode desativar o próprio usuário.',
    );
  }

  const alvo = await usuarioRepo.buscarPorId(id);
  if (!alvo) throw new NaoEncontradoError('Usuário');

  await garantirQueRestaAdmin(id);

  return withTransaction(async (client) => {
    const ok = await usuarioRepo.desativar(id, autor.id, { client });
    if (!ok) throw new NaoEncontradoError('Usuário');

    await refreshTokenRepo.revogarTodosDoUsuario(id, 'USUARIO_EXCLUIDO', { client });

    const log = await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.EXCLUIR,
        entidade: 'usuarios',
        entidadeId: id,
        valoresAnteriores: { nome: alvo.nome, email: alvo.email, ativo: alvo.ativo },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    await eventoService.emitir(client, {
      tipoCodigo: 'USUARIO_DESATIVADO',
      contexto: {
        usuario: { id: alvo.id, nome: alvo.nome, email: alvo.email },
        autor: { id: autor.id, nome: autor.nome },
      },
      ocorrencia: `log${log.id}`,
    });
  });
}

export async function vincularPerfil(usuarioId, vinculo, autor) {
  const usuario = await usuarioRepo.buscarPorId(usuarioId);
  if (!usuario) throw new NaoEncontradoError('Usuário');

  return withTransaction(async (client) => {
    const criado = await aplicarVinculo(usuarioId, vinculo, autor, client);

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.VINCULAR_PERFIL,
        entidade: 'usuarios_perfis',
        entidadeId: criado.id,
        valoresNovos: { usuario_id: usuarioId, ...vinculo },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    await eventoService.emitir(client, {
      tipoCodigo: 'USUARIO_PERFIL_ALTERADO',
      contexto: {
        usuario: { id: usuario.id, nome: usuario.nome, email: usuario.email },
        autor: { id: autor.id, nome: autor.nome },
        vinculo: {
          acao: 'CONCEDIDO',
          perfil: vinculo.perfil,
          escopo: vinculo.escopo_tipo ?? 'GLOBAL',
        },
      },
      ocorrencia: `vinculo${criado.id}`,
    });

    return usuarioRepo.listarVinculos(usuarioId, { client });
  });
}

export async function removerVinculo(usuarioId, vinculoId, autor) {
  const vinculos = await usuarioRepo.listarVinculos(usuarioId);
  const alvo = vinculos.find((v) => String(v.id) === String(vinculoId));
  if (!alvo) throw new NaoEncontradoError('Vínculo de perfil');

  if (alvo.perfil === PERFIS.ADMIN) {
    await garantirQueRestaAdmin(usuarioId);
  }

  return withTransaction(async (client) => {
    const removido = await usuarioRepo.removerVinculo(vinculoId, usuarioId, { client });
    if (!removido) throw new NaoEncontradoError('Vínculo de perfil');

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.DESVINCULAR_PERFIL,
        entidade: 'usuarios_perfis',
        entidadeId: vinculoId,
        valoresAnteriores: { usuario_id: usuarioId, perfil: alvo.perfil, escopo: alvo.escopo_tipo },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    const usuario = await usuarioRepo.buscarPorId(usuarioId, { client });
    await eventoService.emitir(client, {
      tipoCodigo: 'USUARIO_PERFIL_ALTERADO',
      contexto: {
        usuario: { id: usuarioId, nome: usuario?.nome, email: usuario?.email },
        autor: { id: autor.id, nome: autor.nome },
        vinculo: { acao: 'REMOVIDO', perfil: alvo.perfil, escopo: alvo.escopo_tipo },
      },
      ocorrencia: `vinculo${vinculoId}:removido`,
    });

    return usuarioRepo.listarVinculos(usuarioId, { client });
  });
}

export async function resetarSenha(usuarioId, senhaInformada, autor) {
  const usuario = await usuarioRepo.buscarPorId(usuarioId);
  if (!usuario) throw new NaoEncontradoError('Usuário');

  const senha = senhaInformada ?? gerarSenhaProvisoria();
  const hash = await bcrypt.hash(senha, env.BCRYPT_ROUNDS);

  await withTransaction(async (client) => {
    await usuarioRepo.definirSenha(usuarioId, hash, { client, deveTrocar: true });
    await refreshTokenRepo.revogarTodosDoUsuario(usuarioId, 'SENHA_REDEFINIDA', { client });
    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.RESETAR_SENHA,
        entidade: 'usuarios',
        entidadeId: usuarioId,
        contexto: { alvo: usuario.email },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );
  });

  return { senha_provisoria: senhaInformada ? undefined : senha };
}

// ---------------------------------------------------------------------------

async function aplicarVinculo(usuarioId, vinculo, autor, client) {
  const perfil = await perfilRepo.buscarPorCodigo(vinculo.perfil, { client });
  if (!perfil) throw new NaoEncontradoError(`Perfil ${vinculo.perfil}`);

  const escopoTipo = vinculo.escopo_tipo ?? 'GLOBAL';
  const escopoId = escopoTipo === 'GLOBAL' ? null : vinculo.escopo_id;

  // O Gestor Regional só existe preso a uma regional: sem ela, o perfil
  // alcançaria a rede inteira (GLOBAL) ou uma loja só, nenhum dos dois é a função.
  if (vinculo.perfil === PERFIS.GESTOR_REGIONAL && escopoTipo !== 'REGIONAL') {
    throw new RegraNegocioError(
      'GESTOR_REGIONAL_EXIGE_REGIONAL',
      'O perfil Gestor Regional precisa ser vinculado a uma regional.',
    );
  }

  if (escopoTipo !== 'GLOBAL' && !escopoId) {
    throw new RegraNegocioError(
      'ESCOPO_OBRIGATORIO',
      `O escopo ${escopoTipo} exige informar a loja ou regional correspondente.`,
    );
  }

  // `usuarios_perfis.escopo_id` não tem FK para lojas/regionais (o mesmo
  // campo aponta para tabelas diferentes conforme o escopo), então esta é a
  // única barreira contra um escopo_id que não existe. Sem ela, um vínculo
  // REGIONAL/LOJA com id inventado seria aceito e nunca alcançaria ninguém.
  if (escopoTipo !== 'GLOBAL') {
    const existe = escopoTipo === 'LOJA'
      ? await lojaRepo.buscarPorId(escopoId, { client })
      : await cadastrosBasicosRepo.regionais.buscarPorId(escopoId, { client });
    if (!existe) {
      throw new NaoEncontradoError(escopoTipo === 'LOJA' ? 'Loja' : 'Regional');
    }
  }

  try {
    return await usuarioRepo.vincularPerfil(
      { usuarioId, perfilId: perfil.id, escopoTipo, escopoId, autorId: autor.id },
      { client },
    );
  } catch (erro) {
    if (erro.code === '23505') {
      throw new ConflitoError('VINCULO_DUPLICADO', 'Este perfil já está vinculado neste escopo.');
    }
    throw erro;
  }
}

/**
 * Impede que o sistema fique sem administrador.
 * Um sistema de auditoria sem ninguém capaz de reabrir uma auditoria ou
 * corrigir um vínculo é um sistema travado.
 */
async function garantirQueRestaAdmin(usuarioIdSendoAlterado) {
  const { rows } = await query(
    `SELECT count(DISTINCT up.usuario_id)::int AS total
       FROM usuarios_perfis up
       JOIN perfis p   ON p.id = up.perfil_id AND p.codigo = $1
       JOIN usuarios u ON u.id = up.usuario_id
      WHERE u.ativo AND u.deleted_at IS NULL AND up.usuario_id <> $2`,
    [PERFIS.ADMIN, usuarioIdSendoAlterado],
  );

  if ((rows[0]?.total ?? 0) === 0) {
    throw new RegraNegocioError(
      'ULTIMO_ADMINISTRADOR',
      'Esta ação deixaria o sistema sem nenhum administrador ativo.',
    );
  }
}

/** Recorta do registro anterior apenas os campos que estão sendo alterados. */
function diferencas(anterior, novos) {
  const recorte = {};
  for (const campo of Object.keys(novos)) {
    if (campo in anterior) recorte[campo] = anterior[campo];
  }
  return recorte;
}

export default {
  listar,
  obter,
  criar,
  criarNaTransacao,
  atualizar,
  desativar,
  vincularPerfil,
  removerVinculo,
  resetarSenha,
};
