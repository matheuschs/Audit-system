import { ACAO_LOG, PERM } from '../../config/constants.js';
import { withTransaction } from '../../config/database.js';
import {
  ConflitoError,
  NaoAutorizadoError,
  NaoEncontradoError,
  RegraNegocioError,
} from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import usuarioRepo from '../../repositories/usuario.repository.js';
import permissaoService from '../auth/permissaoService.js';
import guards from './guards.js';

/**
 * Setores (migration 041, afrouxados pela 043 — "setores livres").
 *
 * Só vale para auditorias com `setores_atribuidos`. Regras de sempre:
 * - só os setores são contados; a área padrão "Loja (geral)" existe, mas fica
 *   oculta e não recebe leitura — ela só guarda o zero da contagem nº 1 que
 *   transforma em falta a SKU do saldo que ninguém bipou (o consenso RN-18
 *   depende de c1 = 0, não de c1 ausente);
 * - cada pessoa termina a SUA parte; o setor fecha quando todas as partes
 *   ativas fecharem.
 *
 * Com `setores_livres` (todas as auditorias novas):
 * - o setor é a COLUNA (o nome é o número dela) e pode ter uma linha opcional;
 * - auditor e gestor criam, editam e removem setores até a auditoria encerrar
 *   (`podeGerirSetores`); setor com leitura só pode ser editado;
 * - todo setor é de toda a EQUIPE: quem é auditor ou gestor da auditoria vê
 *   todos e bipa em qualquer um, em qualquer ordem. A "parte" nasce no
 *   primeiro contato (`garantirParte`) — é ela que diz quem contou e quando o
 *   setor fecha;
 * - setor terminado pode ser revisado (reaberto) enquanto a contagem está aberta.
 *
 * Sem `setores_livres` (auditorias de antes da 043): o Gestor distribui os
 * setores, cada auditor só vê e bipa nos seus, e setor fechado não reabre.
 */

export const ehSetorAtribuido = (auditoria) => Boolean(auditoria?.setores_atribuidos);

/**
 * Setores livres (migration 043) — o AFROUXAMENTO da RN-46, não um modelo
 * paralelo: `setores_atribuidos` continua ligado e tudo o que depende dele
 * segue valendo. Só muda o que está marcado com `ehSetorLivre` neste arquivo:
 * quem pode bipar onde, quem enxerga o quê, o que trava o início e quando dá
 * para criar setor.
 */
export const ehSetorLivre = (auditoria) => Boolean(auditoria?.setores_livres);

/**
 * Setores livres, revisão de 04/11/2026: auditor e gestor criam, editam
 * (coluna e linha) e removem setores "até a auditoria encerrar" — depois da
 * análise, o percurso da loja fica fixo.
 */
const STATUS_SETORES_EDITAVEIS = [
  'RASCUNHO', 'AGENDADA', 'PREPARANDO', 'EM_CONTAGEM',
  'CONTAGEM_FINALIZADA', 'EM_RECONTAGEM', 'EM_ANALISE',
];

export const podeGerirSetores = (status) => STATUS_SETORES_EDITAVEIS.includes(status);

/** Canal da loja que divide o espaço em racks (VD). */
export const CANAL_COM_RACK = 'VD';

/**
 * O rack só existe na auditoria de loja VD; loja comum segue só com coluna e
 * linha. Recusar aqui (e não ignorar em silêncio) evita um número que a tela
 * dessa loja nem mostra mas que passaria a diferenciar dois setores iguais.
 */
export function garantirRackPermitido(canalDaLoja, rack) {
  if (rack === null || rack === undefined) return;
  if (String(canalDaLoja ?? '').toUpperCase() !== CANAL_COM_RACK) {
    throw new RegraNegocioError(
      'RACK_SO_EM_LOJA_VD',
      'O rack só é usado em auditoria de loja VD. Nesta loja, informe apenas coluna e linha.',
    );
  }
}

/**
 * Caixa (09/11/2026) é um tipo de setor identificado só por um número: sem linha
 * e sem rack. O número fica em `nome`, como a coluna no setor comum. "Caixa 5" e
 * "Coluna 5" são setores diferentes (o tipo entra na identidade).
 */
export function garantirCaixaValida({ tipo, nome, linha, rack }) {
  if (tipo !== 'CAIXA') return;
  // Qualquer caractere (letras, números, espaço, hífen…) e sem limite de tamanho
  // (18/11/2026). Só não pode ficar vazia — o validador já recusa nome em branco.
  if (linha || (rack !== null && rack !== undefined)) {
    throw new RegraNegocioError('CAIXA_SO_NUMERO', 'A caixa não tem linha nem rack: informe apenas a identificação da caixa.');
  }
}

/**
 * Ordem de um setor ou caixa NOVO: acima de todos (23/11/2026). O setor que a pessoa acaba de
 * abrir é o que ela vai contar agora, então sobe para o topo da lista em vez de ir para o fim,
 * onde o auditor teria de rolar a tela. Vale o menor valor existente menos 1 (pode ficar
 * negativo; o "reordenar" refaz 0, 1, 2… e todas as listas ordenam por `ordem, id`).
 */
export function ordemNoTopo(areas) {
  return Math.min(0, ...areas.map((a) => Number(a.ordem) || 0)) - 1;
}

/** S01, S02… — o código do setor é gerado, o Gestor só dá o nome. */
export function proximoCodigo(areas) {
  const usados = new Set(areas.map((a) => a.codigo));
  for (let n = 1; ; n += 1) {
    const codigo = `S${String(n).padStart(2, '0')}`;
    if (!usados.has(codigo)) return codigo;
  }
}

/**
 * Cria os setores do cadastro e as partes de cada auditor, dentro da
 * transação de `auditoriaService.criar`. Os auditores já foram validados
 * (ativos, RN-36) e incluídos como participantes AUDITOR por quem chama.
 */
export async function criarSetoresNoCadastro(client, { auditoriaId, setores, autor, canalDaLoja = null }) {
  for (const setor of setores) {
    garantirCaixaValida({ tipo: setor.tipo, nome: setor.nome, linha: setor.linha, rack: setor.rack });
    garantirRackPermitido(canalDaLoja, setor.rack);
  }
  await auditoriaRepo.marcarModeloDeSetores(auditoriaId, { client });
  const existentes = await auditoriaRepo.listarAreas(auditoriaId, { client });
  for (const [indice, setor] of setores.entries()) {
    const area = await auditoriaRepo.criarArea(
      {
        auditoria_id: auditoriaId,
        codigo: proximoCodigo(existentes),
        nome: setor.nome.trim(),
        linha: setor.linha?.trim() || null,
        rack: setor.rack ?? null,
        tipo: setor.tipo ?? 'SETOR',
        ordem: indice + 1,
        autor_id: autor.id,
      },
      { client },
    );
    existentes.push(area);
    // Setor sem auditor no cadastro é normal no modelo livre: o Gestor
    // adianta o nome das áreas que já conhece e quem conta cada uma se
    // define na contagem, quando alguém chega lá.
    const auditores = [...new Set((setor.auditores ?? []).map(String))];
    if (auditores.length) {
      await auditoriaRepo.definirAuditoresDoSetor(auditoriaId, area.id, auditores, autor.id, { client });
    }
  }
}

/**
 * Áreas como o usuário deve vê-las. Com setores atribuídos a área padrão some
 * e cada setor vem com seus auditores; quem não acompanha a auditoria inteira
 * (o auditor) só recebe os setores DELE, com a própria parte.
 */
export function montarSetores(auditoria, areas, atribuicoes, { usuarioId, veTodos }) {
  if (!ehSetorAtribuido(auditoria)) return areas;
  return areas
    .filter((a) => !a.padrao)
    .map((a) => {
      const partes = atribuicoes.filter((x) => String(x.area_id) === String(a.id));
      const minha = partes.find((x) => String(x.usuario_id) === String(usuarioId));
      return {
        ...a,
        auditores: partes.map((x) => ({
          usuario_id: x.usuario_id, nome: x.usuario_nome, status: x.status,
          iniciada_em: x.iniciada_em ?? null, concluida_em: x.concluida_em ?? null,
        })),
        minha_parte: minha ? minha.status : null,
      };
    })
    // No modelo livre o setor é de todos: esconder os dos colegas obrigaria o
    // auditor a pedir que alguém "libere" o setor — exatamente a espera que
    // esta mudança existe para remover. Ele continua vendo a própria parte
    // (`minha_parte`) e quem mais está contando ali (`auditores`).
    .filter((a) => veTodos || ehSetorLivre(auditoria) || a.minha_parte);
}

/**
 * Quem acompanha a auditoria inteira (vê todos os setores): o Gestor da
 * equipe e quem pode encerrar a contagem. No modelo livre todo mundo vê todos
 * (o filtro de `montarSetores` cuida disso); no atribuído, o auditor só os seus.
 */
export async function veTodosOsSetores(auditoria, principal, { client } = {}) {
  if (permissaoService.temPermissao(principal, PERM.AUDITORIA_FINALIZAR_CONTAGEM)) return true;
  const papeis = await auditoriaRepo.ehParticipante(auditoria.id, principal.sub, { client });
  return papeis.includes('GESTOR');
}

/**
 * Só conta quem está na EQUIPE desta auditoria — como AUDITOR ou como o
 * GESTOR dela (o gestor também bipa, decisão do usuário em 03/11/2026).
 *
 * No modelo atribuído esta trava existia de graça: sem o Gestor ter
 * distribuído a parte, não se bipava. Ao abrir o setor ela sumiu junto — e
 * `garantirAcesso` não a substitui, porque ele libera por ESCOPO (quem
 * alcança a loja/regional), não por participação. Sem esta checagem,
 * qualquer um com `auditoria.contar` cujo escopo cobrisse a loja passaria a
 * bipar em auditoria de que não faz parte e a constar como quem contou o
 * setor — poluindo o ranking de desempenho, que é construído a partir
 * dessas mesmas linhas.
 *
 * "Aberto" sempre significou aberto DENTRO da equipe. É também o que mantém
 * de pé as validações de entrada na equipe (usuário ativo, RN-36
 * autoauditoria, papel do Gestor de Loja): elas rodam em
 * `adicionarParticipante`, e entrar na equipe continua sendo o único caminho
 * para contar.
 *
 * Exceção (04/11/2026, "o gestor deve bipar também"): quem responde pela
 * contagem (`auditoria.finalizar_contagem`) e alcança a loja, mas não está na
 * equipe porque outra pessoa criou a auditoria, ENTRA nela como GESTOR ao
 * começar a contar, com registro na trilha. Assim ele conta sem pedir nada a
 * ninguém e continua aparecendo como quem contou — e o auditor de fora segue
 * barrado.
 */
async function garantirAuditorDaEquipe(client, auditoria, usuarioId, principal = null) {
  const papeis = await auditoriaRepo.ehParticipante(auditoria.id, usuarioId, { client });
  if (papeis.includes('AUDITOR') || papeis.includes('GESTOR')) return;

  if (client && principal && permissaoService.temPermissao(principal, PERM.AUDITORIA_FINALIZAR_CONTAGEM)) {
    await auditoriaRepo.adicionarParticipante(
      { auditoria_id: auditoria.id, usuario_id: usuarioId, papel: 'GESTOR', autor_id: usuarioId }, { client },
    );
    await auditLogRepo.registrar({
      usuarioId, usuarioNome: principal.nome, acao: ACAO_LOG.CRIAR,
      entidade: 'auditoria_participantes', entidadeId: usuarioId, auditoriaId: auditoria.id,
      valoresNovos: { papel: 'GESTOR', entrou_ao_contar: true },
    }, { client });
    return;
  }

  throw new NaoAutorizadoError(
    'Você não faz parte da equipe desta auditoria.',
    { codigo: 'SETOR_NAO_ATRIBUIDO' },
  );
}

/**
 * Mexer nos setores ou corrigir quantidade, para quem NÃO gere a auditoria:
 * mesma trava de contar — precisa ser da equipe, não basta alcançar a loja.
 * Quem tem a permissão de gestão indicada (`auditoria.editar`,
 * `auditoria.analisar`) passa pelo escopo, como em todo o resto da gestão.
 */
export async function garantirEquipeOuGestao(auditoria, principal, permissaoDeGestao, { client } = {}) {
  if (permissaoService.temPermissao(principal, permissaoDeGestao)) return;
  await garantirAuditorDaEquipe(client ?? null, auditoria, principal.sub);
}

/**
 * Guarda da leitura: o setor existe, não é a área padrão e não fechou.
 *
 * Modelo livre: quem é da equipe bipa em qualquer setor; a parte nasce aqui,
 * no primeiro bip, e quem já tinha terminado a sua volta a contar (o setor
 * ainda está aberto). Some o 403 SETOR_NAO_ATRIBUIDO, que era devolvido como
 * erro definitivo e PARAVA a fila de envio do aparelho. Modelo atribuído
 * (antigo): só bipa quem tem parte ativa no setor.
 *
 * Devolve a parte (para marcar EM_CONTAGEM) ou um código de recusa para o
 * lote inteiro.
 */
export async function validarSetorParaLeitura(client, { auditoria, area, usuarioId, principal = null }) {
  const livre = ehSetorLivre(auditoria);
  if (area.padrao) {
    return {
      recusa: 'SETOR_OBRIGATORIO',
      mensagem: livre ? 'Escolha ou crie o setor antes de bipar.' : 'Escolha um dos seus setores para bipar.',
    };
  }
  if (area.status === 'CONCLUIDA') {
    return { recusa: 'SETOR_CONCLUIDO', mensagem: 'Este setor já foi terminado e não aceita mais leituras.' };
  }
  if (livre) {
    await garantirAuditorDaEquipe(client, auditoria, usuarioId, principal);
    const parte = await auditoriaRepo.garantirParte(auditoria.id, area.id, usuarioId, usuarioId, { client });
    if (parte.status === 'CONCLUIDA') await auditoriaRepo.reabrirParte(parte.id, { client });
    return { parte };
  }
  const parte = await auditoriaRepo.atribuicaoDoUsuario(auditoria.id, area.id, usuarioId, { client });
  if (!parte) {
    throw new NaoAutorizadoError('Este setor não está atribuído a você.', { codigo: 'SETOR_NAO_ATRIBUIDO' });
  }
  if (parte.status === 'CONCLUIDA') {
    return { recusa: 'SETOR_CONCLUIDO', mensagem: 'Este setor já foi terminado e não aceita mais leituras.' };
  }
  return { parte };
}

/** Pendências de início específicas do modelo: todo setor precisa de auditor. */
export function pendenciasDeInicio(auditoria, areas, atribuicoes) {
  if (!ehSetorAtribuido(auditoria)) return [];
  // No modelo livre a auditoria começa mesmo sem setor nenhum: os setores
  // aparecem durante a contagem, criados por quem está na loja. Exigir
  // auditor em cada setor aqui seria exigir o planejamento que a mudança
  // acabou de dispensar.
  if (ehSetorLivre(auditoria)) return [];
  const setores = areas.filter((a) => !a.padrao);
  const semAuditor = setores.filter((s) => !atribuicoes.some((x) => String(x.area_id) === String(s.id)));
  return semAuditor.length
    ? [{
        codigo: 'SETOR_SEM_AUDITOR',
        mensagem: `Falta auditor em: ${semAuditor.map((s) => s.nome).join(', ')}.`,
        detalhes: { setores: semAuditor.map((s) => s.nome) },
      }]
    : [];
}

// --- contagem: criar o setor na frente da gôndola ------------------------------

/** Status em que faz sentido criar setor: o auditor está na loja, contando. */
const STATUS_CRIACAO_NA_CONTAGEM = ['EM_CONTAGEM', 'EM_RECONTAGEM'];

/**
 * POST /auditorias/:id/setores — o Auditor cria o setor na hora de bipar.
 *
 * A razão de existir: definir todos os setores no cadastro dava trabalho e
 * segurava o início da auditoria. Aqui o setor nasce quando alguém chega
 * nele, com o nome que a loja usa de verdade.
 *
 * Rota separada de `POST /:id/areas` de propósito. Aquela é planejamento do
 * Gestor (`auditoria.editar`, só antes do início); esta é parte do ato de
 * contar (`auditoria.contar`, só durante a contagem) — mesma distinção que
 * já separa "iniciar setor" de "reordenar setores".
 *
 * Só online: a fila offline guarda ids de setor do SERVIDOR, então um setor
 * criado sem rede teria id local e derrubaria o envio do lote inteiro. O
 * app pede conexão antes de abrir este caminho.
 */
export async function criarSetorNaContagem(auditoriaId, dados, autor, principal, { garantirAcesso }) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await garantirAcesso(auditoria, principal);

  if (!ehSetorLivre(auditoria)) {
    throw new RegraNegocioError(
      'SETOR_LIVRE_INDISPONIVEL',
      'Esta auditoria foi criada com os setores definidos no planejamento; fale com o gestor para incluir um setor.',
    );
  }
  if (!STATUS_CRIACAO_NA_CONTAGEM.includes(auditoria.status)) {
    throw new RegraNegocioError(
      'SETOR_FORA_DA_CONTAGEM',
      'O setor é criado durante a contagem. Antes dela, quem inclui setores é o gestor.',
    );
  }

  const nome = String(dados.nome ?? '').trim();
  const linha = String(dados.linha ?? '').trim() || null;
  const rack = dados.rack ?? null;
  const tipo = dados.tipo ?? 'SETOR';
  garantirCaixaValida({ tipo, nome, linha, rack });
  garantirRackPermitido(auditoria.loja_canal, rack);

  return withTransaction(async (client) => {
    // Criar setor aqui JÁ TORNA quem criou um contador dele (a parte nasce
    // junto, logo abaixo), então vale a mesma trava da leitura: é ação de
    // quem está contando, não de quem apenas alcança a loja pelo escopo.
    // Quem planeja usa `POST /:id/areas`, antes do início.
    await garantirAuditorDaEquipe(client, auditoria, autor.id, principal);

    const jaExiste = await auditoriaRepo.areaComMesmoNome(auditoriaId, nome, {
      linha, rack, tipo, client,
    });
    if (jaExiste) {
      throw new ConflitoError(
        'SETOR_DUPLICADO',
        `Já existe o setor "${jaExiste.nome}" nesta auditoria. Use ele para bipar.`,
        { setor: { id: String(jaExiste.id), nome: jaExiste.nome } },
      );
    }

    const existentes = await auditoriaRepo.listarAreas(auditoriaId, { client });
    const area = await auditoriaRepo.criarArea(
      {
        auditoria_id: auditoriaId,
        codigo: proximoCodigo(existentes),
        nome,
        linha,
        rack,
        tipo,
        // Entra no TOPO da lista: sem sequência obrigatória, a ordem é só a de exibição,
        // e o setor recém-criado é o que a pessoa vai contar agora.
        ordem: ordemNoTopo(existentes),
        autor_id: autor.id,
      },
      { client },
    );

    // Quem cria já é quem vai contar: a parte nasce junto, e o setor aparece
    // para o colega como "sendo contado por fulano" em vez de órfão.
    await auditoriaRepo.garantirParte(auditoriaId, area.id, autor.id, autor.id, { client });

    await auditLogRepo.registrar({
      usuarioId: autor.id, usuarioNome: autor.nome, acao: ACAO_LOG.CRIAR,
      entidade: 'auditoria_areas', entidadeId: area.id, auditoriaId,
      valoresNovos: { setor: area.nome, tipo: area.tipo, codigo: area.codigo, criado_na_contagem: true },
      ip: autor.ip, userAgent: autor.userAgent,
    }, { client });

    return area;
  });
}

/**
 * GET /auditorias/:id/setores/sugestoes — os setores que esta LOJA já usou.
 *
 * O catálogo da loja é o próprio histórico: nenhuma tabela a manter, nenhuma
 * curadoria, e a lista reflete como a loja realmente se divide. Serve para o
 * auditor tocar num nome em vez de digitar — que é o que mantém a grafia
 * estável entre auditorias e, por consequência, a busca do SKU por setor
 * confiável.
 */
export async function sugestoesDeSetor(auditoriaId, principal, { garantirAcesso }) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await garantirAcesso(auditoria, principal);

  const [usados, historico] = await Promise.all([
    auditoriaRepo.listarAreas(auditoriaId),
    auditoriaRepo.nomesDeSetorDaLoja(auditoria.loja_id, { excetoAuditoriaId: auditoriaId }),
  ]);

  // O que já existe nesta auditoria sai da lista: sugerir um setor que já
  // está na tela só produziria a recusa de duplicado.
  const normalizar = (t) => String(t).trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const jaNaAuditoria = new Set(
    usados.filter((a) => !a.padrao && a.tipo === 'SETOR').map((a) => normalizar(a.nome)),
  );

  return {
    sugestoes: historico
      .filter((h) => !jaNaAuditoria.has(normalizar(h.nome)))
      .map((h) => ({ nome: h.nome, vezes: h.vezes })),
  };
}

// --- planejamento: auditores do setor -----------------------------------------

/**
 * PUT /auditorias/:id/areas/:areaId/auditores — sugestão de quem conta o
 * setor. Com setores livres não trava mais nada (qualquer um bipa em
 * qualquer setor), então vale enquanto a equipe puder mudar.
 */
export async function definirAuditores(auditoriaId, areaId, usuarioIds, autor, principal, { garantirAcesso, validarAuditor }) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await garantirAcesso(auditoria, principal);
  exigirModelo(auditoria);

  if (!guards.podeEditarCabecalho(auditoria.status)) {
    throw new RegraNegocioError(
      'SETORES_FIXOS',
      'Depois que a contagem começa, os setores ficam fixos. Para uma falta, use "Trocar auditor".',
    );
  }

  const ids = [...new Set(usuarioIds.map(String))];
  for (const id of ids) await validarAuditor(auditoria, id);

  return withTransaction(async (client) => {
    const area = (await auditoriaRepo.listarAreas(auditoriaId, { client }))
      .find((a) => String(a.id) === String(areaId) && !a.padrao);
    if (!area) throw new NaoEncontradoError('Setor');

    for (const id of ids) {
      await auditoriaRepo.adicionarParticipante(
        { auditoria_id: auditoriaId, usuario_id: id, papel: 'AUDITOR', autor_id: autor.id }, { client },
      );
    }
    await auditoriaRepo.definirAuditoresDoSetor(auditoriaId, area.id, ids, autor.id, { client });
    await auditLogRepo.registrar({
      usuarioId: autor.id, usuarioNome: autor.nome, acao: ACAO_LOG.ATUALIZAR,
      entidade: 'auditoria_area_auditores', entidadeId: area.id, auditoriaId,
      valoresNovos: { setor: area.nome, auditores: ids }, ip: autor.ip, userAgent: autor.userAgent,
    }, { client });

    return auditoriaRepo.listarAtribuicoes(auditoriaId, { client });
  });
}

/**
 * POST /auditorias/:id/areas/:areaId/trocar-auditor — depois do início, a
 * única mudança permitida na divisão (decisão do usuário). Motivo
 * obrigatório, na trilha de auditoria. O que já foi contado continua valendo.
 */
export async function trocarAuditor(auditoriaId, areaId, dados, autor, principal, { garantirAcesso, validarAuditor }) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await garantirAcesso(auditoria, principal);
  exigirModelo(auditoria);

  if (!guards.podeAlterarEquipe(auditoria.status)) {
    throw new RegraNegocioError(
      'TROCA_NAO_PERMITIDA', `Auditoria em ${auditoria.status} não permite trocar auditor.`,
    );
  }
  await validarAuditor(auditoria, dados.entra_usuario_id);

  return withTransaction(async (client) => {
    const area = (await auditoriaRepo.listarAreas(auditoriaId, { client }))
      .find((a) => String(a.id) === String(areaId) && !a.padrao);
    if (!area) throw new NaoEncontradoError('Setor');

    const sai = await auditoriaRepo.atribuicaoDoUsuario(auditoriaId, area.id, dados.sai_usuario_id, { client, travar: true });
    if (!sai) throw new RegraNegocioError('AUDITOR_FORA_DO_SETOR', 'Quem sai não está neste setor.');
    if (sai.status === 'CONCLUIDA') {
      throw new RegraNegocioError('PARTE_JA_TERMINADA', 'Este auditor já terminou a parte dele neste setor.');
    }
    const jaEsta = await auditoriaRepo.atribuicaoDoUsuario(auditoriaId, area.id, dados.entra_usuario_id, { client });
    if (jaEsta) throw new RegraNegocioError('AUDITOR_JA_NO_SETOR', 'Quem entra já está neste setor.');

    await auditoriaRepo.adicionarParticipante(
      { auditoria_id: auditoriaId, usuario_id: dados.entra_usuario_id, papel: 'AUDITOR', autor_id: autor.id }, { client },
    );
    await auditoriaRepo.substituirAuditor(auditoriaId, area.id, {
      saiId: dados.sai_usuario_id, entraId: dados.entra_usuario_id, motivo: dados.motivo, autorId: autor.id,
    }, { client });

    await auditLogRepo.registrar({
      usuarioId: autor.id, usuarioNome: autor.nome, acao: ACAO_LOG.ATUALIZAR,
      entidade: 'auditoria_area_auditores', entidadeId: area.id, auditoriaId,
      valoresAnteriores: { setor: area.nome, auditor: String(dados.sai_usuario_id) },
      valoresNovos: { setor: area.nome, auditor: String(dados.entra_usuario_id), motivo: dados.motivo, troca: true },
      ip: autor.ip, userAgent: autor.userAgent,
    }, { client });

    return auditoriaRepo.listarAtribuicoes(auditoriaId, { client });
  });
}

// --- contagem: começar e terminar a própria parte ------------------------------

/**
 * "Começar": sem sequência obrigatória.
 *
 * Modelo livre: quem é da equipe ganha parte no setor ao começar. "Revisar"
 * (04/11/2026): num setor já terminado, enquanto a contagem está aberta (quem
 * chama já garantiu o status), o setor REABRE para quem pediu — dá para
 * bipar o que faltou, desfazer leituras ou apagar o histórico. Ele fecha de
 * novo quando as partes abertas terminarem. Depois que o gestor encerra a
 * contagem, a correção é a edição de quantidade.
 *
 * Modelo atribuído (antigo): só a parte do próprio auditor, e setor terminado
 * não reabre.
 */
export async function iniciarParte(client, { auditoria, area, usuarioId, principal = null }) {
  if (ehSetorLivre(auditoria)) {
    await garantirAuditorDaEquipe(client, auditoria, usuarioId, principal);
    if (area.status === 'CONCLUIDA') await auditoriaRepo.reabrirSetor(area.id, auditoria.id, { client });
    const parte = await auditoriaRepo.garantirParte(auditoria.id, area.id, usuarioId, usuarioId, { client });
    if (parte.status === 'CONCLUIDA') await auditoriaRepo.reabrirParte(parte.id, { client });
    else await auditoriaRepo.iniciarParte(parte.id, { client });
    await auditoriaRepo.iniciarArea(area.id, { client, auditoriaId: auditoria.id });
    return;
  }
  const parte = await auditoriaRepo.atribuicaoDoUsuario(auditoria.id, area.id, usuarioId, { client, travar: true });
  if (!parte) throw new NaoAutorizadoError('Este setor não está atribuído a você.', { codigo: 'SETOR_NAO_ATRIBUIDO' });
  if (parte.status === 'CONCLUIDA' || area.status === 'CONCLUIDA') {
    throw new RegraNegocioError('SETOR_CONCLUIDO', 'Este setor já foi terminado.');
  }
  await auditoriaRepo.iniciarParte(parte.id, { client });
  await auditoriaRepo.iniciarArea(area.id, { client, auditoriaId: auditoria.id });
}

/**
 * "Terminei minha parte". Devolve `{ setorFechou }`: o setor só fecha quando
 * a última parte ativa fechar — ninguém fecha o setor com leitura do colega
 * ainda por fazer.
 */
export async function concluirParte(client, { auditoria, area, autor, principal = null }) {
  // "Terminei" de quem passou pelo setor e não bipou nada (conferiu e estava
  // vazio) também fecha uma parte — por isso ela é garantida aqui também.
  if (ehSetorLivre(auditoria)) await garantirAuditorDaEquipe(client, auditoria, autor.id, principal);
  const parte = ehSetorLivre(auditoria)
    ? await auditoriaRepo.garantirParte(auditoria.id, area.id, autor.id, autor.id, { client })
    : await auditoriaRepo.atribuicaoDoUsuario(auditoria.id, area.id, autor.id, { client, travar: true });
  if (!parte) throw new NaoAutorizadoError('Este setor não está atribuído a você.', { codigo: 'SETOR_NAO_ATRIBUIDO' });
  await auditoriaRepo.concluirParte(parte.id, { client });

  const abertas = await auditoriaRepo.partesAbertasDoSetor(area.id, { client });
  if (abertas > 0) return { setorFechou: false, partesAbertas: abertas };

  const fechada = await auditoriaRepo.concluirArea(area.id, autor.id, { client, auditoriaId: auditoria.id });
  return { setorFechou: Boolean(fechada), area: fechada ?? area, partesAbertas: 0 };
}

// --- recontagem: para quem vai cada SKU ----------------------------------------

/**
 * Pares (produto, setor) da recontagem. Cada SKU volta para os setores em que
 * foi bipada (se em vários, para todos — o resultado é a soma, como na 1ª).
 * A que não apareceu em setor nenhum vai para os setores que o Gestor
 * escolheu em `destinos` ou, sem escolha (recontagem automática), para TODOS.
 */
export async function rotearRecontagem(client, { auditoria, produtoIds, destinos = [] }) {
  const areas = (await auditoriaRepo.listarAreas(auditoria.id, { client })).filter((a) => !a.padrao);
  const idsSetores = new Set(areas.map((a) => String(a.id)));
  const origens = await auditoriaRepo.setoresOndeApareceu(auditoria.id, produtoIds, { client });
  const escolhidos = new Map(destinos.map((d) => [String(d.produto_id), d.area_ids.map(String)]));

  for (const [, ids] of escolhidos) {
    if (ids.some((id) => !idsSetores.has(id))) {
      throw new RegraNegocioError('SETOR_INVALIDO', 'Um dos setores escolhidos não pertence a esta auditoria.');
    }
  }

  const pares = [];
  for (const produtoId of produtoIds.map(String)) {
    const onde = origens.filter((o) => String(o.produto_id) === produtoId).map((o) => String(o.area_id));
    const alvo = onde.length ? onde : (escolhidos.get(produtoId) ?? [...idsSetores]);
    for (const areaId of alvo) pares.push({ produto_id: produtoId, area_id: areaId });
  }
  return { pares, areaIds: [...new Set(pares.map((p) => p.area_id))] };
}

function exigirModelo(auditoria) {
  if (!ehSetorAtribuido(auditoria)) {
    throw new RegraNegocioError(
      'MODELO_ANTIGO',
      'Esta auditoria usa o modelo antigo de áreas; a equipe é definida sem setores atribuídos.',
    );
  }
}

/** Mesmo filtro de `adicionarParticipante` para quem vai contar um setor. */
export async function usuarioAtivo(usuarioId) {
  const usuario = await usuarioRepo.buscarPorId(usuarioId);
  if (!usuario) throw new NaoEncontradoError('Usuário');
  if (!usuario.ativo) throw new RegraNegocioError('USUARIO_INATIVO', 'Usuário inativo não pode compor a equipe.');
  return usuario;
}

export default {
  ehSetorAtribuido,
  ehSetorLivre,
  garantirEquipeOuGestao,
  criarSetorNaContagem,
  sugestoesDeSetor,
  podeGerirSetores,
  proximoCodigo,
  criarSetoresNoCadastro,
  garantirRackPermitido,
  garantirCaixaValida,
  ordemNoTopo,
  montarSetores,
  veTodosOsSetores,
  validarSetorParaLeitura,
  pendenciasDeInicio,
  definirAuditores,
  trocarAuditor,
  iniciarParte,
  concluirParte,
  rotearRecontagem,
  usuarioAtivo,
};
