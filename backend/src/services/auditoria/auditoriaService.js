import { ACAO_LOG, PERFIS, PERM } from '../../config/constants.js';
import { withAdvisoryLock, withTransaction } from '../../config/database.js';
import {
  ConflitoError,
  NaoEncontradoError,
  RegraNegocioError,
} from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import lojaRepo from '../../repositories/loja.repository.js';
import produtoRepo from '../../repositories/produto.repository.js';
import usuarioRepo from '../../repositories/usuario.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import permissaoService from '../auth/permissaoService.js';
import configService from '../config/configService.js';
import { CHAVES } from '../../config/parametros.js';
import eventoService from '../notificacao/eventoService.js';
import { contextoDaAuditoria } from '../notificacao/contextoAuditoria.js';
import { podeIniciarSetor } from '../contagem/setorSequencia.js';
import guards from './guards.js';
import setoresService from './setoresService.js';
import statusMachine, { STATUS } from './statusMachine.js';

/** Cadastro da auditoria, equipe e áreas. O ciclo de vida fica em cicloVidaService. */

export const AREA_PADRAO = { codigo: 'GERAL', nome: 'Loja (geral)', ordem: 0 };

export async function listar(filtros, principal) {
  return auditoriaRepo.listar(
    { ...filtros, limite: filtros.limit },
    {
      montarFiltroEscopo: (proximoIndice) =>
        permissaoService.filtroEscopoSql(principal, {
          colunaLoja: 'a.loja_id',
          colunaRegional: 'l.regional_id',
          proximoIndice,
        }),
    },
  );
}

/** Tela inicial do Auditor: só as auditorias abertas dele (ver o repositório). */
export async function minhas(principal) {
  return auditoriaRepo.minhasDoAuditor(principal.sub);
}

export async function obter(id, principal, { comDetalhes = true } = {}) {
  const auditoria = await auditoriaRepo.buscarPorId(id);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');

  await garantirAcesso(auditoria, principal);

  if (!comDetalhes) return auditoria;

  const [participantes, areas] = await Promise.all([
    auditoriaRepo.listarParticipantes(id),
    auditoriaRepo.listarAreas(id),
  ]);

  if (!setoresService.ehSetorAtribuido(auditoria)) return { ...auditoria, participantes, areas };

  const [atribuicoes, veTodos] = await Promise.all([
    auditoriaRepo.listarAtribuicoes(id),
    setoresService.veTodosOsSetores(auditoria, principal),
  ]);
  return {
    ...auditoria,
    participantes,
    areas: setoresService.montarSetores(auditoria, areas, atribuicoes, { usuarioId: principal.sub, veTodos }),
  };
}

/** Quem vai contar um setor passa pelas mesmas regras da equipe (ativo, Gestor de Loja, RN-36). */
async function validarAuditorDoSetor(auditoria, usuarioId) {
  await setoresService.usuarioAtivo(usuarioId);
  await validarPapelDoGestorDeLoja({ usuarioId, papel: 'AUDITOR' });
  await validarAutoauditoria({
    auditoria: { loja_id: auditoria.loja_id, regional_id: auditoria.regional_id }, usuarioId, papel: 'AUDITOR',
  });
}

export function definirAuditoresDoSetor(auditoriaId, areaId, usuarioIds, autor, principal) {
  return setoresService.definirAuditores(auditoriaId, areaId, usuarioIds, autor, principal, {
    garantirAcesso, validarAuditor: validarAuditorDoSetor,
  });
}

export function trocarAuditorDoSetor(auditoriaId, areaId, dados, autor, principal) {
  return setoresService.trocarAuditor(auditoriaId, areaId, dados, autor, principal, {
    garantirAcesso, validarAuditor: validarAuditorDoSetor,
  });
}

/** Setor criado pelo Auditor durante a contagem (migration 043). */
export function criarSetorNaContagem(auditoriaId, dados, autor, principal) {
  return setoresService.criarSetorNaContagem(auditoriaId, dados, autor, principal, { garantirAcesso });
}

/** Nomes de setor que esta loja já usou — a lista que o app oferece. */
export function sugestoesDeSetor(auditoriaId, principal) {
  return setoresService.sugestoesDeSetor(auditoriaId, principal, { garantirAcesso });
}

export async function criar(dados, autor, principal) {
  const loja = await lojaRepo.buscarPorId(dados.loja_id);
  if (!loja) throw new NaoEncontradoError('Loja');

  if (!permissaoService.podeAcessarLoja(principal, {
    lojaId: loja.id,
    regionalId: loja.regional_id,
  })) {
    throw new NaoEncontradoError('Loja');
  }

  if (loja.status !== 'ATIVA') {
    throw new RegraNegocioError(
      'LOJA_INATIVA',
      `A loja ${loja.codigo_loja} está com status ${loja.status} e não pode ser auditada.`,
    );
  }

  const aberta = await lojaRepo.auditoriaAberta(dados.loja_id);
  if (aberta) {
    throw new ConflitoError(
      'AUDITORIA_ABERTA_NA_LOJA',
      `A loja já possui a auditoria ${aberta.numero} em andamento (${aberta.status}).`,
      { auditoria_id: String(aberta.id), numero: aberta.numero, status: aberta.status },
    );
  }

  if (dados.tipo === 'CICLICA') {
    await validarCategorias(dados.categorias, dados.loja_id);
  }

  // Equipe informada no cadastro: cada auditor passa pelas MESMAS regras de
  // `adicionarParticipante` (ativo, Gestor de Loja só como responsável,
  // RN-36 autoauditoria) — validadas antes da transação para a auditoria
  // nem nascer se um deles for recusado.
  // `setores` (cadastro novo): cada setor com seus auditores. Quem conta algum
  // setor entra na equipe como AUDITOR — mesmas validações abaixo.
  // Setores livres (03/11/2026): quem manda `setores` — mesmo vazio, como o
  // cadastro da tela sempre manda — cria a auditoria contada por setores, que
  // podem nascer depois, por auditor ou gestor; "Loja (geral)" nunca é
  // oferecida para bipar. Sem o campo, segue o modelo antigo (integrações e
  // auditorias pela API que contam na área geral).
  const modeloSetores = Array.isArray(dados.setores);
  const {
    auditores = [], setores = [], conduzir_sozinho: conduzirSozinho = false, ...cabecalho
  } = dados;
  if (setores.length || modeloSetores) cabecalho.usa_areas = true;
  // Uma pessoa só conduz e conta (RN-71): quem cria entra também como AUDITOR, pelas mesmas
  // validações de qualquer outro (ativo, Gestor de Loja, RN-36) e só se a contagem é permitida
  // ao perfil dele — a decisão não amplia permissão nenhuma, só aproveita a que ele já tem.
  if (conduzirSozinho && !permissaoService.temPermissao(principal, PERM.AUDITORIA_CONTAR)) {
    throw new RegraNegocioError(
      'SEM_PERMISSAO_CONTAR',
      'Seu perfil não conta auditorias: escolha outra pessoa para a contagem.',
    );
  }
  const idsAuditores = [...new Set([
    ...(conduzirSozinho ? [autor.id] : []),
    ...auditores, ...setores.flatMap((s) => s.auditores ?? []),
  ].map(String))];
  const usuariosAuditores = [];
  for (const usuarioId of idsAuditores) {
    const usuario = await usuarioRepo.buscarPorId(usuarioId);
    if (!usuario) throw new NaoEncontradoError('Usuário');
    if (!usuario.ativo) {
      throw new RegraNegocioError('USUARIO_INATIVO', 'Usuário inativo não pode compor a equipe.');
    }
    await validarPapelDoGestorDeLoja({ usuarioId, papel: 'AUDITOR' });
    await validarAutoauditoria({
      auditoria: { loja_id: loja.id, regional_id: loja.regional_id },
      usuarioId,
      papel: 'AUDITOR',
    });
    usuariosAuditores.push(usuario);
  }

  const id = await withTransaction(async (client) => {
    const novoId = await auditoriaRepo.criar({ ...cabecalho, autor_id: autor.id }, { client });

    // Área padrão sempre existe: é o que permite area_id NOT NULL em toda a
    // contagem e elimina o caminho alternativo para auditoria sem áreas.
    await auditoriaRepo.criarArea(
      { ...AREA_PADRAO, auditoria_id: novoId, padrao: true, autor_id: autor.id },
      { client },
    );

    // Quem cria já entra como gestor: auditoria sem responsável não existe.
    await auditoriaRepo.adicionarParticipante(
      { auditoria_id: novoId, usuario_id: autor.id, papel: 'GESTOR', autor_id: autor.id },
      { client },
    );

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.CRIAR,
        entidade: 'auditorias',
        entidadeId: novoId,
        auditoriaId: novoId,
        valoresNovos: dados,
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    // Relida em vez de montada com `dados`: o número da auditoria é gerado pelo
    // banco, e é justamente ele que as mensagens usam para se referir a ela.
    const criada = await auditoriaRepo.buscarPorId(novoId, { client });
    await eventoService.emitir(client, {
      tipoCodigo: 'AUDITORIA_CRIADA',
      contexto: await contextoDaAuditoria(
        criada, { autor: { id: autor.id, nome: autor.nome } }, { client },
      ),
      ocorrencia: `auditoria${novoId}`,
    });

    for (const usuario of usuariosAuditores) {
      const participante = await auditoriaRepo.adicionarParticipante(
        { auditoria_id: novoId, usuario_id: usuario.id, papel: 'AUDITOR', autor_id: autor.id },
        { client },
      );
      // Quem se inclui ao criar não precisa ser avisado do que acabou de fazer.
      if (String(usuario.id) === String(autor.id)) continue;
      await eventoService.emitir(client, {
        tipoCodigo: 'AUDITORIA_PARTICIPANTE_ADICIONADO',
        contexto: await contextoDaAuditoria(
          criada,
          {
            autor: { id: autor.id, nome: autor.nome },
            participanteUsuarioId: usuario.id,
            participante: { nome: usuario.nome, papel: 'AUDITOR' },
          },
          { client },
        ),
        ocorrencia: `participante${participante.id}`,
      });
    }

    // A bandeira do modelo é ligada por "a loja será dividida em setores", e
    // não por "o Gestor digitou algum setor agora": com setores livres é
    // legítimo criar a auditoria sem setor nenhum e deixar que apareçam na
    // contagem. Sem isto, a auditoria sem setor cadastrado cairia no modelo
    // ANTIGO (área "Loja (geral)" contável, setores em sequência) — o
    // contrário do que a mudança pretende.
    if (cabecalho.usa_areas) {
      await auditoriaRepo.marcarModeloDeSetores(novoId, { client });
    }
    if (setores.length) {
      await setoresService.criarSetoresNoCadastro(client, {
        auditoriaId: novoId, setores, autor, canalDaLoja: loja.canal,
      });
    }

    // Loja, data e ao menos um auditor já existem? Então nasce AGENDADA — é a
    // mesma guarda e a mesma transição do `POST /auditorias/:id/agendar`,
    // só que sem exigir um segundo clique de quem acabou de preencher tudo.
    if (usuariosAuditores.length) {
      const travada = await auditoriaRepo.travarParaAtualizacao(novoId, client);
      const participantes = await auditoriaRepo.listarParticipantes(novoId, { client });
      if (!guards.podeAgendar({ auditoria: travada, participantes }).length) {
        await statusMachine.transicionar(client, {
          auditoria: travada, statusNovo: STATUS.AGENDADA, autor,
        });
      }
    }

    return novoId;
  });

  return obter(id, principal);
}

export async function atualizar(id, dados, autor, principal) {
  const anterior = await auditoriaRepo.buscarPorId(id);
  if (!anterior) throw new NaoEncontradoError('Auditoria');
  await garantirAcesso(anterior, principal);

  if (!guards.podeEditarCabecalho(anterior.status)) {
    throw new RegraNegocioError(
      'AUDITORIA_NAO_EDITAVEL',
      `Auditoria em ${anterior.status} não permite alterar o cabeçalho.`,
      { status: anterior.status },
    );
  }

  // O schema valida cada campo isoladamente, mas tipo×categorias é uma regra
  // cruzada que numa atualização PARCIAL só o registro atual resolve: "tipo"
  // pode não vir no corpo (mantém o de antes) e "categorias" idem.
  const tipoFinal = dados.tipo ?? anterior.tipo;
  let categoriasFinal = null;
  if (tipoFinal === 'CICLICA') {
    categoriasFinal = dados.categorias ?? anterior.categorias;
    if (!categoriasFinal?.length) {
      throw new RegraNegocioError(
        'CATEGORIAS_OBRIGATORIAS',
        'Auditoria cíclica precisa de ao menos uma categoria.',
      );
    }
    await validarCategorias(categoriasFinal, anterior.loja_id);
  } else if (dados.categorias?.length) {
    throw new RegraNegocioError(
      'CATEGORIAS_INESPERADAS',
      'Categorias só se aplicam à auditoria cíclica.',
    );
  }

  // Mesma régua de "atualização parcial resolvida pelo registro atual": o
  // schema só recusa incoerência quando as DUAS horas vêm no mesmo corpo
  // (validators/auditoria.schema.js); aqui, com o valor salvo em mãos, é
  // onde um PUT que só manda uma das duas é conferido contra a outra.
  const horaInicioFinal = dados.hora_inicio_prevista !== undefined
    ? dados.hora_inicio_prevista
    : anterior.hora_inicio_prevista;
  const horaFimFinal = dados.hora_fim_prevista !== undefined
    ? dados.hora_fim_prevista
    : anterior.hora_fim_prevista;
  if (
    horaInicioFinal && horaFimFinal
    && String(horaFimFinal).slice(0, 5) <= String(horaInicioFinal).slice(0, 5)
  ) {
    throw new RegraNegocioError(
      'HORARIO_INCOERENTE',
      'O horário de término precisa ser depois do início.',
    );
  }

  await withTransaction(async (client) => {
    const ok = await auditoriaRepo.atualizarCabecalho(
      id,
      {
        ...dados,
        categorias: categoriasFinal,
        hora_inicio_prevista: horaInicioFinal,
        hora_fim_prevista: horaFimFinal,
        autor_id: autor.id,
      },
      { client },
    );
    if (!ok) throw new NaoEncontradoError('Auditoria');

    const log = await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditorias',
        entidadeId: id,
        auditoriaId: id,
        valoresAnteriores: recorte(anterior, dados),
        valoresNovos: dados,
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    // Reagendamento é só quando a DATA muda numa auditoria já AGENDADA — em
    // RASCUNHO é só o formulário sendo preenchido, ninguém está "esperando"
    // aquela data ainda. `dados.data_prevista` pode vir undefined (PUT
    // parcial sem tocar na data), daí a checagem explícita antes de comparar.
    const dataMudou = dados.data_prevista !== undefined
      && String(dados.data_prevista) !== String(anterior.data_prevista);
    if (anterior.status === 'AGENDADA' && dataMudou) {
      const contextoNotificacao = await contextoDaAuditoria(
        { ...anterior, data_prevista: dados.data_prevista },
        { autor: { id: autor.id, nome: autor.nome }, dataAnterior: anterior.data_prevista },
        { client },
      );
      await eventoService.emitir(client, {
        tipoCodigo: 'AUDITORIA_REAGENDADA',
        contexto: contextoNotificacao,
        ocorrencia: `auditlog${log.id}`,
      });
    }
  });

  return obter(id, principal);
}

// --- equipe ----------------------------------------------------------------

export async function adicionarParticipante(auditoriaId, dados, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await garantirAcesso(auditoria, principal);

  if (!guards.podeAlterarEquipe(auditoria.status)) {
    throw new RegraNegocioError(
      'EQUIPE_NAO_EDITAVEL',
      `Auditoria em ${auditoria.status} não permite alterar a equipe.`,
    );
  }

  const usuario = await usuarioRepo.buscarPorId(dados.usuario_id);
  if (!usuario) throw new NaoEncontradoError('Usuário');
  if (!usuario.ativo) {
    throw new RegraNegocioError('USUARIO_INATIVO', 'Usuário inativo não pode compor a equipe.');
  }

  await validarPapelDoGestorDeLoja({ usuarioId: dados.usuario_id, papel: dados.papel });
  await validarAutoauditoria({ auditoria, usuarioId: dados.usuario_id, papel: dados.papel });

  return withTransaction(async (client) => {
    const participante = await auditoriaRepo.adicionarParticipante(
      { ...dados, auditoria_id: auditoriaId, autor_id: autor.id },
      { client },
    );

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.CRIAR,
        entidade: 'auditoria_participantes',
        entidadeId: participante.id,
        auditoriaId: auditoriaId,
        valoresNovos: { usuario: usuario.nome, papel: dados.papel },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    // Avisa só quem foi atribuído. O id do vínculo é a ocorrência: reatribuir a
    // mesma pessoa depois de removê-la gera vínculo novo e aviso novo, enquanto
    // salvar a mesma equipe duas vezes não gera nada (o repo faz upsert e
    // devolve o mesmo id). Quem se inclui não é avisado do que acabou de fazer
    // (mesmo padrão da criação com `conduzir_sozinho`, RN-71).
    if (String(usuario.id) !== String(autor.id)) await eventoService.emitir(client, {
      tipoCodigo: 'AUDITORIA_PARTICIPANTE_ADICIONADO',
      contexto: await contextoDaAuditoria(
        auditoria,
        {
          autor: { id: autor.id, nome: autor.nome },
          participanteUsuarioId: usuario.id,
          participante: { nome: usuario.nome, papel: dados.papel },
        },
        { client },
      ),
      ocorrencia: `participante${participante.id}`,
    });

    return auditoriaRepo.listarParticipantes(auditoriaId, { client });
  });
}

export async function removerParticipante(auditoriaId, participanteId, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await garantirAcesso(auditoria, principal);

  const participantes = await auditoriaRepo.listarParticipantes(auditoriaId);
  const alvo = participantes.find((x) => String(x.id) === String(participanteId));
  if (!alvo) throw new NaoEncontradoError('Participante');

  // A auditoria não pode ficar sem gestor responsável.
  if (alvo.papel === 'GESTOR') {
    const outrosGestores = participantes.filter(
      (x) => x.papel === 'GESTOR' && x.ativo && String(x.id) !== String(participanteId),
    );
    if (!outrosGestores.length) {
      throw new RegraNegocioError(
        'SEM_GESTOR',
        'A auditoria precisa de ao menos um gestor responsável.',
      );
    }
  }

  return withTransaction(async (client) => {
    const removido = await auditoriaRepo.removerParticipante(participanteId, auditoriaId, { client });
    if (!removido) throw new NaoEncontradoError('Participante');

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.EXCLUIR,
        entidade: 'auditoria_participantes',
        entidadeId: participanteId,
        auditoriaId: auditoriaId,
        valoresAnteriores: { usuario: alvo.usuario_nome, papel: alvo.papel },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    await eventoService.emitir(client, {
      tipoCodigo: 'AUDITORIA_PARTICIPANTE_REMOVIDO',
      contexto: await contextoDaAuditoria(
        auditoria,
        {
          autor: { id: autor.id, nome: autor.nome },
          participanteUsuarioId: alvo.usuario_id,
          participante: { nome: alvo.usuario_nome, papel: alvo.papel },
        },
        { client },
      ),
      ocorrencia: `participante${participanteId}:removido`,
    });

    return auditoriaRepo.listarParticipantes(auditoriaId, { client });
  });
}

// --- áreas -----------------------------------------------------------------

export async function criarArea(auditoriaId, dados, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await garantirAcesso(auditoria, principal);

  const atribuido = setoresService.ehSetorAtribuido(auditoria);
  garantirSetoresEditaveis(auditoria, 'definidas');
  await setoresService.garantirEquipeOuGestao(auditoria, principal, PERM.AUDITORIA_EDITAR);
  if (!atribuido && !dados.codigo) {
    throw new RegraNegocioError('CODIGO_OBRIGATORIO', 'Informe o código da área.');
  }
  const tipo = dados.tipo ?? 'SETOR';
  setoresService.garantirCaixaValida({ tipo, nome: dados.nome, linha: dados.linha, rack: dados.rack });
  setoresService.garantirRackPermitido(auditoria.loja_canal, dados.rack);
  const auditores = [...new Set((dados.auditores ?? []).map(String))];
  if (atribuido) for (const id of auditores) await validarAuditorDoSetor(auditoria, id);

  return withTransaction(async (client) => {
    const { auditores: _ignorado, ...campos } = dados;
    const existentes = await auditoriaRepo.listarAreas(auditoriaId, { client });
    if (atribuido && await auditoriaRepo.areaComMesmoNome(auditoriaId, campos.nome, {
      linha: campos.linha ?? null, rack: campos.rack ?? null, tipo, client,
    })) {
      throw new ConflitoError('SETOR_DUPLICADO', 'Já existe um setor com esta coluna e linha.');
    }

    // Dois aparelhos criando setor ao mesmo tempo disputam o mesmo código
    // (S03, por exemplo): o SAVEPOINT deixa tentar o próximo sem perder a
    // transação inteira.
    let area;
    for (let tentativa = 0; !area; tentativa += 1) {
      await client.query('SAVEPOINT criar_area');
      try {
        const atuais = tentativa ? await auditoriaRepo.listarAreas(auditoriaId, { client }) : existentes;
        area = await auditoriaRepo.criarArea(
          {
            ...campos,
            codigo: atribuido ? setoresService.proximoCodigo(atuais) : campos.codigo,
            // Setor/caixa novo sobe para o topo da lista (23/11/2026): o auditor não precisa rolar a tela.
            ordem: campos.ordem ?? (atribuido ? setoresService.ordemNoTopo(atuais) : undefined),
            auditoria_id: auditoriaId,
            autor_id: autor.id,
          },
          { client },
        );
        await client.query('RELEASE SAVEPOINT criar_area');
      } catch (erro) {
        await client.query('ROLLBACK TO SAVEPOINT criar_area');
        if (erro.code !== '23505') throw erro;
        if (!atribuido || tentativa >= 4) {
          throw new ConflitoError('AREA_DUPLICADA', 'Já existe uma área com este código.');
        }
      }
    }

    if (atribuido && auditores.length) {
      for (const id of auditores) {
        await auditoriaRepo.adicionarParticipante(
          { auditoria_id: auditoriaId, usuario_id: id, papel: 'AUDITOR', autor_id: autor.id }, { client },
        );
      }
      await auditoriaRepo.definirAuditoresDoSetor(auditoriaId, area.id, auditores, autor.id, { client });
    }

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.CRIAR,
        entidade: 'auditoria_areas',
        entidadeId: area.id,
        auditoriaId,
        valoresNovos: {
          codigo: area.codigo, nome: area.nome, linha: area.linha ?? null, rack: area.rack ?? null, tipo: area.tipo,
        },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return auditoriaRepo.listarAreas(auditoriaId, { client });
  });
}

/**
 * Janela em que setores podem ser criados, editados e removidos. Modelo novo
 * (setores livres): até a auditoria encerrar. Modelo antigo: só antes do
 * início, como sempre foi — a regra não muda no meio de uma auditoria velha.
 */
function garantirSetoresEditaveis(auditoria, verbo) {
  const livre = setoresService.ehSetorLivre(auditoria);
  const pode = livre
    ? setoresService.podeGerirSetores(auditoria.status)
    : guards.podeEditarCabecalho(auditoria.status);
  if (!pode) {
    throw new RegraNegocioError(
      'AREAS_NAO_EDITAVEIS',
      livre
        ? `Auditoria em ${auditoria.status} não permite mais mudar os setores.`
        : `As áreas só podem ser ${verbo} antes do início da contagem.`,
    );
  }
}

/**
 * Edita uma área ("setor" na UI): coluna (nome) e linha.
 *
 * Modelo antigo: só antes da contagem, porque mudar o nome no meio dela
 * confundiria quem já está com o roteiro impresso. Setores livres: até a
 * auditoria encerrar — quem conta é quem organiza o percurso, no dia.
 */
export async function renomearArea(auditoriaId, areaId, { nome, linha, rack }, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await garantirAcesso(auditoria, principal);
  garantirSetoresEditaveis(auditoria, 'editadas');
  await setoresService.garantirEquipeOuGestao(auditoria, principal, PERM.AUDITORIA_EDITAR);
  setoresService.garantirRackPermitido(auditoria.loja_canal, rack);

  return withTransaction(async (client) => {
    const areas = await auditoriaRepo.listarAreas(auditoriaId, { client });
    const atual = areas.find((a) => String(a.id) === String(areaId));
    if (!atual) throw new NaoEncontradoError('Área');

    let area;
    if (setoresService.ehSetorAtribuido(auditoria)) {
      if (atual.padrao) throw new NaoEncontradoError('Setor');
      // Caixa só troca o número; o tipo não muda depois de criado.
      setoresService.garantirCaixaValida({ tipo: atual.tipo, nome: nome ?? atual.nome, linha, rack });
      const alvo = {
        nome: nome ?? atual.nome,
        linha: linha === undefined ? atual.linha : linha,
        rack: rack === undefined ? atual.rack : rack,
      };
      if (await auditoriaRepo.areaComMesmoNome(auditoriaId, alvo.nome, {
        linha: alvo.linha ?? null, rack: alvo.rack ?? null, tipo: atual.tipo, excetoId: areaId, client,
      })) {
        throw new ConflitoError('SETOR_DUPLICADO', 'Já existe um setor com esta coluna e linha.');
      }
      area = await auditoriaRepo.editarSetor(areaId, auditoriaId, { nome, linha, rack }, { client });
    } else {
      if (!nome) throw new RegraNegocioError('NOME_OBRIGATORIO', 'Informe o nome da área.');
      area = await auditoriaRepo.renomearArea(areaId, auditoriaId, nome, { client });
    }
    if (!area) throw new NaoEncontradoError('Área');

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_areas',
        entidadeId: areaId,
        auditoriaId,
        valoresAnteriores: { nome: atual.nome, linha: atual.linha ?? null, rack: atual.rack ?? null },
        valoresNovos: { nome: area.nome, linha: area.linha ?? null, rack: area.rack ?? null },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return auditoriaRepo.listarAreas(auditoriaId, { client });
  });
}

/**
 * Apaga um setor ou caixa (setores livres) e, junto, tudo que foi bipado nele (RN-64).
 * Vale até a auditoria encerrar. Quem apaga fica na trilha com a contagem do que saiu, e o resultado
 * (divergências) é refeito quando já existia.
 */
export async function removerArea(auditoriaId, areaId, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await garantirAcesso(auditoria, principal);
  if (!setoresService.ehSetorLivre(auditoria)) {
    throw new RegraNegocioError('MODELO_ANTIGO', 'Só auditorias com setores livres permitem remover setor.');
  }
  garantirSetoresEditaveis(auditoria, 'removidas');
  await setoresService.garantirEquipeOuGestao(auditoria, principal, PERM.AUDITORIA_EDITAR);

  // Import tardio: o serviço de cálculo importa este arquivo (ciclo), então só na hora de usar.
  const { executar: apurar } = await import('../calculo/resultadoService.js');

  return withAdvisoryLock(`auditoria:calculo:${auditoriaId}`, async (client) => {
    const travada = await auditoriaRepo.travarParaAtualizacao(auditoriaId, client);
    if (!travada) throw new NaoEncontradoError('Auditoria');
    if (!setoresService.podeGerirSetores(travada.status)) {
      throw new RegraNegocioError(
        'AREAS_NAO_EDITAVEIS',
        `Auditoria em ${travada.status} não permite mais mudar os setores.`,
      );
    }

    const area = (await auditoriaRepo.listarAreas(auditoriaId, { client }))
      .find((a) => String(a.id) === String(areaId) && !a.padrao);
    if (!area) throw new NaoEncontradoError('Setor');

    const { leituras } = await auditoriaRepo.apagarSetorComLeituras(area.id, auditoriaId, { client });

    // Resultado já apurado (saldo importado + contagem encerrada): refaz sem o setor.
    const { rows: [apurado] } = await client.query(
      'SELECT EXISTS (SELECT 1 FROM auditoria_itens_resultado WHERE auditoria_id = $1) AS sim',
      [auditoriaId],
    );
    let recalculado = false;
    if (leituras.total > 0 && apurado.sim && travada.snapshot_id) {
      await apurar(client, { auditoria: travada, autor });
      recalculado = true;
    }

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.EXCLUIR,
        entidade: 'auditoria_areas',
        entidadeId: area.id,
        auditoriaId,
        valoresAnteriores: {
          codigo: area.codigo, nome: area.nome, tipo: area.tipo ?? 'SETOR', linha: area.linha ?? null,
        },
        contexto: {
          leituras_apagadas: leituras.total,
          produtos_distintos: leituras.produtos,
          unidades: leituras.unidades,
          resultado_recalculado: recalculado,
        },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return auditoriaRepo.listarAreas(auditoriaId, { client });
  });
}

/**
 * Reordena as áreas ("setores", S02) — mesma guarda de `criarArea`/
 * `renomearArea`: só antes do início da contagem. Isso também é o que evita,
 * por ora, o caso "setor já concluído/em contagem precisa ficar fixo": antes
 * da contagem começar nenhuma área tem status diferente de PENDENTE.
 *
 * `ordem` é a lista de IDs de área na ordem desejada — a posição no array
 * vira o valor de `ordem` (0, 1, 2…), não um número escolhido à parte, o que
 * evita o cliente mandar posições repetidas ou com buracos.
 */
export async function reordenarAreas(auditoriaId, areaIds, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await garantirAcesso(auditoria, principal);

  if (!guards.podeEditarCabecalho(auditoria.status)) {
    throw new RegraNegocioError(
      'AREAS_NAO_EDITAVEIS',
      'A ordem dos setores só pode mudar antes do início da contagem.',
    );
  }

  return withTransaction(async (client) => {
    const atuais = await auditoriaRepo.listarAreas(auditoriaId, { client });
    const idsAtuais = new Set(atuais.map((a) => String(a.id)));

    if (areaIds.length !== atuais.length || !areaIds.every((id) => idsAtuais.has(String(id)))) {
      throw new RegraNegocioError(
        'ORDEM_INCOMPLETA',
        'A nova ordem precisa incluir exatamente os setores existentes desta auditoria, uma vez cada.',
      );
    }

    const ordens = areaIds.map((_, indice) => indice);
    const areas = await auditoriaRepo.reordenarAreas(auditoriaId, areaIds, ordens, { client });

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_areas',
        entidadeId: auditoriaId,
        auditoriaId,
        valoresNovos: { ordem: areaIds },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return areas;
  });
}

/**
 * Inicia a contagem de uma área ("setor" na UI do Auditor, S03) —
 * PENDENTE → EM_CONTAGEM.
 *
 * Duas guardas, nesta ordem — a mesma disciplina de `contextoContavel` em
 * `contagemService.js` (status da auditoria primeiro, sempre): a auditoria
 * precisa estar em contagem (RN análoga a `STATUS_CONTAVEIS` — não faz
 * sentido "iniciar um setor" antes da contagem nº 1 existir), e a sequência
 * dos setores precisa estar respeitada (`podeIniciarSetor`, mesma função
 * pura que o frontend usa para desabilitar o botão — aqui ela é a rede de
 * segurança contra quem contornar o frontend).
 */
export async function iniciarArea(auditoriaId, areaId, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await garantirAcesso(auditoria, principal);

  if (!['EM_CONTAGEM', 'EM_RECONTAGEM'].includes(auditoria.status)) {
    throw new RegraNegocioError(
      'AUDITORIA_NAO_ESTA_EM_CONTAGEM',
      `A auditoria ${auditoria.numero} está em ${auditoria.status} e não aceita iniciar setor.`,
    );
  }

  return withTransaction(async (client) => {
    const areas = await auditoriaRepo.listarAreas(auditoriaId, { client });
    const ordenadas = [...areas].sort((a, b) => a.ordem - b.ordem || a.id - b.id);
    const indice = ordenadas.findIndex((a) => String(a.id) === String(areaId));

    if (indice === -1) throw new NaoEncontradoError('Área');

    let area;
    if (setoresService.ehSetorAtribuido(auditoria)) {
      // Modelo novo: sem sequência; só o auditor do setor começa a SUA parte.
      if (ordenadas[indice].padrao) throw new NaoEncontradoError('Setor');
      await setoresService.iniciarParte(client, { auditoria, area: ordenadas[indice], usuarioId: autor.id, principal });
      area = { ...ordenadas[indice], status: 'EM_CONTAGEM' };
    } else {
      if (!podeIniciarSetor(ordenadas, indice)) {
        throw new RegraNegocioError(
          'SETOR_FORA_DE_ORDEM',
          'Finalize o setor anterior para liberar este.',
        );
      }
      area = await auditoriaRepo.iniciarArea(areaId, { client, auditoriaId });
      if (!area) throw new NaoEncontradoError('Área pendente');
    }

    const log = await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_areas',
        entidadeId: areaId,
        auditoriaId,
        valoresNovos: { status: 'EM_CONTAGEM', area: area.codigo },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    const contextoNotificacao = await contextoDaAuditoria(
      auditoria,
      { autor: { id: autor.id, nome: autor.nome }, setor: { id: area.id, nome: area.nome ?? area.codigo } },
      { client },
    );
    await eventoService.emitir(client, {
      tipoCodigo: 'AUDITORIA_SETOR_INICIADO',
      contexto: contextoNotificacao,
      ocorrencia: `auditlog${log.id}`,
    });

    return setoresService.ehSetorAtribuido(auditoria)
      ? obterSetoresComPartes(auditoria, principal, client)
      : auditoriaRepo.listarAreas(auditoriaId, { client });
  });
}

export async function concluirArea(auditoriaId, areaId, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await garantirAcesso(auditoria, principal);

  return withTransaction(async (client) => {
    let area;
    if (setoresService.ehSetorAtribuido(auditoria)) {
      // Modelo novo: "Terminei minha parte". O setor só fecha (e só então os
      // eventos abaixo saem) quando a última parte ativa fechar.
      if (!['EM_CONTAGEM', 'EM_RECONTAGEM'].includes(auditoria.status)) {
        throw new RegraNegocioError(
          'AUDITORIA_NAO_ESTA_EM_CONTAGEM',
          `A auditoria ${auditoria.numero} está em ${auditoria.status} e não aceita terminar setor.`,
        );
      }
      const setor = (await auditoriaRepo.listarAreas(auditoriaId, { client }))
        .find((a) => String(a.id) === String(areaId) && !a.padrao);
      if (!setor) throw new NaoEncontradoError('Setor');
      const r = await setoresService.concluirParte(client, { auditoria, area: setor, autor, principal });
      await auditLogRepo.registrar({
        usuarioId: autor.id, usuarioNome: autor.nome, acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_area_auditores', entidadeId: setor.id, auditoriaId,
        valoresNovos: { status: 'CONCLUIDA', setor: setor.nome, parte_de: String(autor.id) },
        ip: autor.ip, userAgent: autor.userAgent,
      }, { client });
      if (!r.setorFechou) return obterSetoresComPartes(auditoria, principal, client);
      area = r.area;
    } else {
      area = await auditoriaRepo.concluirArea(areaId, autor.id, { client, auditoriaId });
      if (!area) throw new NaoEncontradoError('Área pendente');
    }

    const log = await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_areas',
        entidadeId: areaId,
        auditoriaId: auditoriaId,
        valoresNovos: { status: 'CONCLUIDA', area: area.codigo },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    const todasAreas = await auditoriaRepo.listarAreas(auditoriaId, { client });
    const contextoNotificacao = await contextoDaAuditoria(
      auditoria,
      { autor: { id: autor.id, nome: autor.nome }, setor: { id: area.id, nome: area.nome ?? area.codigo } },
      { client },
    );

    // RN-07 (contagem cega): o conteúdo deste evento nunca cita número de
    // divergência — a régua fica em contextoSeguro.js, mas o texto do
    // catálogo já nasce neutro por decisão própria (ver comentário no evento).
    await eventoService.emitir(client, {
      tipoCodigo: 'AUDITORIA_SETOR_CONCLUIDO',
      contexto: contextoNotificacao,
      ocorrencia: `auditlog${log.id}`,
    });

    // "Todos os setores concluídos" — só dispara quando ESTA conclusão foi a
    // que zerou a fila de pendentes, não a cada vez que a lista já está vazia
    // (senão reabrir e fechar áreas repetidamente reemitiria o aviso; a
    // idempotência de `chaveDedupe` já cobriria, mas nem chega a tentar).
    // A ocorrência usa o id desta MESMA linha de log (não um identificador
    // fixo por auditoria): uma recontagem reabre as áreas (`reabrirAreas`) e
    // concluí-las de novo é um fato NOVO que deve notificar de novo — usar
    // uma chave fixa por auditoria faria a segunda rodada ser silenciada pela
    // deduplicação da primeira.
    // No modelo novo a área padrão nunca fecha (não é contável): fica fora.
    const atribuido = setoresService.ehSetorAtribuido(auditoria);
    const semPendentes = todasAreas
      .filter((a) => !(atribuido && a.padrao))
      .every((a) => a.status === 'CONCLUIDA');
    if (semPendentes) {
      await eventoService.emitir(client, {
        tipoCodigo: 'AUDITORIA_SETORES_CONCLUIDOS',
        contexto: contextoNotificacao,
        ocorrencia: `auditlog${log.id}:todos-setores`,
      });
    }

    return atribuido ? obterSetoresComPartes(auditoria, principal, client) : todasAreas;
  });
}

/** Setores no formato do modelo novo (com auditores e a parte de quem pediu). */
async function obterSetoresComPartes(auditoria, principal, client) {
  const areas = await auditoriaRepo.listarAreas(auditoria.id, { client });
  const atribuicoes = await auditoriaRepo.listarAtribuicoes(auditoria.id, { client });
  // Quem não acompanha a auditoria inteira (o auditor) só recebe os SEUS
  // setores: devolver todos expunha os setores e os nomes dos colegas e fazia
  // a tela oferecer como "próximo" um setor que não é dele.
  const veTodos = await setoresService.veTodosOsSetores(auditoria, principal, { client });
  return setoresService.montarSetores(auditoria, areas, atribuicoes, { usuarioId: principal.sub, veTodos });
}

export async function historico(id, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(id);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await garantirAcesso(auditoria, principal);
  return auditoriaRepo.historicoStatus(id);
}

// ---------------------------------------------------------------------------

/**
 * O auditor só enxerga auditorias em que participa. Os demais perfis seguem
 * o escopo de loja/regional (RN-35).
 */
export async function garantirAcesso(auditoria, principal) {
  const alcance = permissaoService.podeAcessarLoja(principal, {
    lojaId: auditoria.loja_id,
    regionalId: auditoria.regional_id,
  });

  if (alcance) return;

  const papeis = await auditoriaRepo.ehParticipante(auditoria.id, principal.sub);
  if (papeis.length) return;

  throw new NaoEncontradoError('Auditoria');
}

/**
 * Quem tem o perfil Gestor de Loja só entra na equipe como RESPONSAVEL_LOJA. O perfil não
 * tem `auditoria.contar` (RN-07: a loja acompanha, não conta), então qualquer outro papel
 * prometeria um acesso que as rotas de contagem recusam com 403. Vale para qualquer loja e
 * não depende de parâmetro, diferente da autoauditoria (RN-36) abaixo.
 */
async function validarPapelDoGestorDeLoja({ usuarioId, papel }) {
  if (papel === 'RESPONSAVEL_LOJA') return;

  const vinculos = await usuarioRepo.listarVinculos(usuarioId);
  if (vinculos.some((v) => v.perfil === PERFIS.GESTOR_LOJA)) {
    throw new RegraNegocioError(
      'PAPEL_INVALIDO_GESTOR_LOJA',
      'Usuário com perfil Gestor de Loja só pode participar como Responsável da loja.',
      { perfil: PERFIS.GESTOR_LOJA, papel_informado: papel },
    );
  }
}

/** RN-36 — responsável pela loja não audita a própria loja. */
async function validarAutoauditoria({ auditoria, usuarioId, papel }) {
  if (papel !== 'AUDITOR') return;

  const impedir = await configService.resolverBooleano(
    CHAVES.AUDITORIA_IMPEDIR_AUTOAUDITORIA,
    { lojaId: auditoria.loja_id, regionalId: auditoria.regional_id },
    true,
  );
  if (!impedir) return;

  const vinculos = await usuarioRepo.listarVinculos(usuarioId);
  if (permissaoService.ehAutoauditoria(vinculos, auditoria.loja_id)) {
    throw new RegraNegocioError(
      'AUTOAUDITORIA',
      'Este usuário é responsável pela loja e não pode auditá-la. ' +
        'Se a política mudar, ajuste o parâmetro auditoria.impedir_autoauditoria.',
      { perfil: PERFIS.GESTOR_LOJA, loja_id: String(auditoria.loja_id) },
    );
  }
}

/**
 * Impede criar/editar uma auditoria cíclica que nasceria vazia: uma
 * categoria digitada errado (ou que ainda não tem produto ativo) não vira
 * "auditoria sem SKU nenhum" descoberta só na hora de aplicar o saldo.
 */
async function validarCategorias(categorias, lojaId) {
  const contagem = await produtoRepo.contarPorCategorias(categorias);
  const semProduto = categorias.filter((c) => !contagem.get(c));
  if (semProduto.length) {
    throw new RegraNegocioError(
      'CATEGORIA_SEM_PRODUTOS',
      `Nenhum produto ativo cadastrado para: ${semProduto.join(', ')}.`,
      { categorias: semProduto },
    );
  }
}

function recorte(anterior, novos) {
  const saida = {};
  for (const campo of Object.keys(novos)) {
    if (campo in anterior) saida[campo] = anterior[campo];
  }
  return saida;
}

export default {
  listar,
  minhas,
  obter,
  criar,
  atualizar,
  adicionarParticipante,
  removerParticipante,
  criarArea,
  renomearArea,
  removerArea,
  reordenarAreas,
  iniciarArea,
  concluirArea,
  definirAuditoresDoSetor,
  trocarAuditorDoSetor,
  criarSetorNaContagem,
  sugestoesDeSetor,
  historico,
  garantirAcesso,
};
