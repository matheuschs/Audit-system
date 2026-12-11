import { CHAVES } from '../../config/parametros.js';
import { RegraNegocioError, ValidationError } from '../../errors/AppError.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import notificacaoRegraRepo from '../../repositories/notificacaoRegra.repository.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import usuarioRepo from '../../repositories/usuario.repository.js';
import { ACAO_LOG, PERFIS } from '../../config/constants.js';
import configService from '../config/configService.js';
import pushService from '../push/pushService.js';
import env from '../../config/env.js';
import { CANAL, CATEGORIA, definicao } from './catalogoEventos.js';

/**
 * Regras administrativas de envio — a fonte de verdade da aba "Regras de
 * envio": para cada evento, QUEM recebe e por QUAL canal. É o que faz o
 * critério de aceite do pedido valer:
 *
 *   Auditoria finalizada → Paulo: Push + E-mail + WhatsApp
 *                           Maria: só Push
 *
 * sem nada disso estar fixo em código.
 *
 * O catálogo (`destinatarios` em `catalogo/*.js`) continua existindo — não
 * como quem decide em produção, mas como o PADRÃO INICIAL que o seed 06
 * converte em linhas de `notificacao_regras` na primeira vez que cada evento
 * é visto (ver `db/seeds/06_notificacao_regras.js`). Depois disso, a tela
 * manda: o admin pode adicionar, remover ou trocar os canais de qualquer
 * alvo, e o motor de emissão nunca mais volta a olhar para o catálogo para
 * decidir destinatário nem canal.
 *
 * Decisão do usuário (não reabrir): a regra do admin é ABSOLUTA. A
 * preferência pessoal (`notificacao_preferencias_*`) não controla mais canal
 * externo nenhum — só a central continua sempre entregando a todos os
 * destinatários resolvidos, como sempre foi.
 */

const CHAVE_HABILITADO = {
  [CANAL.EMAIL]: CHAVES.NOTIFICACAO_EMAIL_HABILITADO,
  [CANAL.WHATSAPP]: CHAVES.NOTIFICACAO_WHATSAPP_HABILITADO,
  [CANAL.PUSH]: CHAVES.NOTIFICACAO_PUSH_HABILITADO,
};

/** Categorias que pertencem a uma loja — as outras só têm parâmetro global. */
const COM_LOJA = new Set([CATEGORIA.AUDITORIA, CATEGORIA.ESTOQUE]);

const PERFIS_VALIDOS = new Set(Object.values(PERFIS));
const PAPEIS_PARTICIPANTE_VALIDOS = new Set(['GESTOR', 'AUDITOR', 'RESPONSAVEL_LOJA', 'OBSERVADOR']);

/** Passo 1: o canal tem como funcionar neste ambiente? (mesmo critério de sempre) */
function disponivelNoAmbiente(canal) {
  if (canal === CANAL.PUSH) return pushService.habilitado();
  return true;
}

/**
 * Passo 2: a empresa ligou este canal (globalmente, ou para a loja/regional
 * do evento)? Continua sendo o *kill switch* operacional — nasce `false` por
 * loja, então nenhuma mensagem externa sai só porque uma regra foi criada; a
 * rede ainda precisa ligar o parâmetro, loja a loja, quando quiser.
 */
export async function canaisLiberadosPelaEmpresa(evento, contexto) {
  const escopo = COM_LOJA.has(evento.categoria)
    ? { lojaId: contexto.loja?.id, regionalId: contexto.loja?.regional_id }
    : {};

  const liberados = new Map();
  for (const canal of [CANAL.EMAIL, CANAL.WHATSAPP, CANAL.PUSH]) {
    if (!disponivelNoAmbiente(canal)) {
      liberados.set(canal, false);
      continue;
    }
    liberados.set(canal, await configService.resolverBooleano(CHAVE_HABILITADO[canal], escopo, false));
  }
  return liberados;
}

// --- resolução de alvo -> usuários ------------------------------------------

async function idsDoAlvo(regra, evento, contexto, { client } = {}) {
  switch (regra.alvo_tipo) {
    case 'PERFIL': {
      const usuarios = await usuarioRepo.listarPorPerfilEscopo({
        perfil: regra.alvo_valor,
        lojaId: contexto.loja?.id ?? null,
        regionalId: contexto.loja?.regional_id ?? null,
      }, { client });
      return usuarios.map((u) => u.id);
    }

    case 'PARTICIPANTE': {
      if (!contexto.auditoria?.id) return [];
      const participantes = await auditoriaRepo.listarParticipantes(contexto.auditoria.id, { client });
      return participantes
        .filter((p) => p.ativo && p.papel === regra.alvo_valor)
        .map((p) => p.usuario_id);
    }

    case 'USUARIO': {
      // Link não é autorização (seção 48 do pedido): mesmo escolhido por um
      // admin na tela, um usuário específico só recebe eventos de loja se o
      // próprio escopo dele alcançar aquela loja — a mesma régua RN-35 que
      // rege o resto do sistema.
      if (COM_LOJA.has(evento.categoria) && contexto.loja?.id) {
        const alcanca = await usuarioRepo.escopoAlcancaLoja(regra.alvo_valor, {
          lojaId: contexto.loja.id,
          regionalId: contexto.loja.regional_id,
        });
        if (!alcanca) return [];
      }
      return [regra.alvo_valor];
    }

    case 'RELACAO': {
      const id = contexto[regra.alvo_valor];
      return id ? [id] : [];
    }

    default:
      throw new Error(`Tipo de alvo de regra desconhecido: ${regra.alvo_tipo}`);
  }
}

/**
 * Resolve as regras administrativas de um evento em
 * `{ usuarioId -> Set(canais concedidos) }`. Várias regras podem atingir o
 * mesmo usuário (ex.: é ADMIN por perfil e também está listado como
 * PARTICIPANTE) — os canais se somam (OU lógico, seção "canais somados" do
 * plano): se qualquer regra que o atinge liga WhatsApp, ele recebe WhatsApp.
 */
export async function resolverConcessoes(evento, contexto, { client } = {}) {
  const regras = await notificacaoRegraRepo.listarPorTipo(evento.codigo, { client });
  const concessoes = new Map();

  for (const regra of regras) {
    const ids = await idsDoAlvo(regra, evento, contexto, { client });
    for (const id of ids) {
      const chave = String(id);
      if (!concessoes.has(chave)) concessoes.set(chave, new Set());
      const canais = concessoes.get(chave);
      if (regra.canal_push) canais.add(CANAL.PUSH);
      if (regra.canal_email) canais.add(CANAL.EMAIL);
      if (regra.canal_whatsapp) canais.add(CANAL.WHATSAPP);
    }
  }

  return concessoes;
}

/**
 * Verdadeiro se este usuário deve receber ESTE canal para este evento,
 * segundo as regras administrativas resolvidas por `resolverConcessoes`.
 * CENTRAL nunca passa por aqui — é sempre concedida a todo destinatário
 * resolvido, na mesma linha de sempre.
 */
export function concedeCanal(concessoes, usuarioId, canal) {
  if (canal === CANAL.CENTRAL) return true;
  return concessoes.get(String(usuarioId))?.has(canal) ?? false;
}

// --- API administrativa (tela "Regras de envio") ----------------------------

function validarAlvo(alvoTipo, alvoValor) {
  if (!['PERFIL', 'USUARIO', 'PARTICIPANTE', 'RELACAO'].includes(alvoTipo)) {
    throw new ValidationError({ alvo_tipo: 'Tipo de alvo inválido.' });
  }
  if (!alvoValor || String(alvoValor).length > 64) {
    throw new ValidationError({ alvo_valor: 'Valor de alvo inválido.' });
  }
  if (alvoTipo === 'PERFIL' && !PERFIS_VALIDOS.has(alvoValor)) {
    throw new ValidationError({ alvo_valor: 'Perfil desconhecido.' });
  }
  if (alvoTipo === 'PARTICIPANTE' && !PAPEIS_PARTICIPANTE_VALIDOS.has(alvoValor)) {
    throw new ValidationError({ alvo_valor: 'Papel de participante desconhecido.' });
  }
  if (alvoTipo === 'USUARIO' && !/^\d+$/.test(String(alvoValor))) {
    throw new ValidationError({ alvo_valor: 'Usuário inválido.' });
  }
}

function validarRelacao(evento, alvoTipo, alvoValor) {
  if (alvoTipo !== 'RELACAO') return;
  const relacoes = evento.relacoes ?? {};
  if (!(alvoValor in relacoes)) {
    throw new ValidationError({
      alvo_valor: `Este evento não declara a relação "${alvoValor}".`,
    });
  }
}

/**
 * Todos os eventos do catálogo, agrupados para a tela, com as regras
 * ativas de cada um e o estado (ambiente/empresa) de cada canal — o que a
 * tela precisa para mostrar "WhatsApp desligado na empresa" ao lado do
 * toggle, em vez de deixar o admin configurar algo que não vai sair mesmo.
 */
export async function listarParaTela() {
  const { EVENTOS } = await import('./catalogoEventos.js');
  const regras = await notificacaoRegraRepo.listarAgrupadoPorTipo(EVENTOS.map((e) => e.codigo));

  const porTipo = new Map();
  for (const regra of regras) {
    if (!porTipo.has(regra.tipo_codigo)) porTipo.set(regra.tipo_codigo, []);
    porTipo.get(regra.tipo_codigo).push({
      id: regra.id,
      alvoTipo: regra.alvo_tipo,
      alvoValor: regra.alvo_valor,
      canais: {
        PUSH: regra.canal_push,
        EMAIL: regra.canal_email,
        WHATSAPP: regra.canal_whatsapp,
      },
    });
  }

  const estadoCanal = {
    PUSH: { disponivelNoAmbiente: disponivelNoAmbiente(CANAL.PUSH) },
    EMAIL: { disponivelNoAmbiente: disponivelNoAmbiente(CANAL.EMAIL) },
    WHATSAPP: { disponivelNoAmbiente: disponivelNoAmbiente(CANAL.WHATSAPP) },
  };

  const porGrupo = new Map();
  for (const evento of EVENTOS) {
    const item = {
      codigo: evento.codigo,
      nome: evento.nome ?? evento.codigo,
      descricaoDisparo: evento.descricaoDisparo ?? evento.descricao,
      prioridade: evento.prioridadePadrao,
      subgrupo: evento.subgrupo ?? null,
      obrigatorio: Boolean(evento.obrigatorio),
      modo: evento.modo,
      relacoes: Object.entries(evento.relacoes ?? {}).map(([campo, rotulo]) => ({ campo, rotulo })),
      regras: porTipo.get(evento.codigo) ?? [],
    };
    const grupo = evento.grupo ?? 'Outros';
    if (!porGrupo.has(grupo)) porGrupo.set(grupo, []);
    porGrupo.get(grupo).push(item);
  }

  return {
    grupos: [...porGrupo].map(([grupo, eventos]) => ({ grupo, eventos })),
    canais: estadoCanal,
  };
}

async function registrarAlteracao({ acao, antes, depois, autor }) {
  await auditLogRepo.registrar({
    usuarioId: autor.id,
    usuarioNome: autor.nome,
    acao,
    entidade: 'notificacao_regras',
    entidadeId: depois?.id ?? antes?.id,
    valoresAnteriores: antes ?? null,
    valoresNovos: depois ?? null,
    contexto: { tipo_codigo: (depois ?? antes)?.tipo_codigo },
    ip: autor.ip,
    userAgent: autor.userAgent,
  });
}

export async function criarRegra({
  tipoCodigo, alvoTipo, alvoValor, canalPush, canalEmail, canalWhatsapp,
}, autor) {
  const evento = definicao(tipoCodigo); // lança se o código não existir
  validarAlvo(alvoTipo, alvoValor);
  validarRelacao(evento, alvoTipo, alvoValor);

  if (!canalPush && !canalEmail && !canalWhatsapp) {
    throw new ValidationError({ canais: 'Selecione ao menos um canal.' });
  }

  const regra = await notificacaoRegraRepo.criar(
    { tipoCodigo, alvoTipo, alvoValor: String(alvoValor), canalPush, canalEmail, canalWhatsapp },
    { usuarioId: autor.id },
  );
  await registrarAlteracao({ acao: ACAO_LOG.CRIAR, antes: null, depois: regra, autor });
  return regra;
}

export async function atualizarRegra(id, canais, autor) {
  const antes = await notificacaoRegraRepo.obterPorId(id);
  if (!antes) throw new RegraNegocioError('REGRA_NAO_ENCONTRADA', 'Regra de envio não encontrada.');

  const canaisResultantes = {
    canal_push: canais.canalPush ?? antes.canal_push,
    canal_email: canais.canalEmail ?? antes.canal_email,
    canal_whatsapp: canais.canalWhatsapp ?? antes.canal_whatsapp,
  };
  if (!canaisResultantes.canal_push && !canaisResultantes.canal_email
    && !canaisResultantes.canal_whatsapp) {
    throw new ValidationError({ canais: 'Ao menos um canal precisa continuar ligado; para remover o alvo, exclua a regra.' });
  }

  const depois = await notificacaoRegraRepo.atualizarCanais(id, canais, { usuarioId: autor.id });
  await registrarAlteracao({ acao: ACAO_LOG.ATUALIZAR, antes, depois, autor });
  return depois;
}

/**
 * Remove a regra — a menos que seja a ÚLTIMA regra ativa de um evento
 * `obrigatorio`: esses eventos (auditoria reaberta, divergência crítica,
 * índice de divergência alto, erro crítico do sistema) não podem ficar sem
 * NENHUM destinatário configurado. O admin pode trocar quem recebe, nunca
 * zerar — mesmo espírito que `preferenciaService.definirEvento` já aplicava
 * à preferência pessoal antes desta regra passar a mandar.
 */
export async function removerRegra(id, autor) {
  const regra = await notificacaoRegraRepo.obterPorId(id);
  if (!regra) throw new RegraNegocioError('REGRA_NAO_ENCONTRADA', 'Regra de envio não encontrada.');

  const evento = definicao(regra.tipo_codigo);
  if (evento.obrigatorio) {
    const restantes = await notificacaoRegraRepo.contarAtivasPorTipo(regra.tipo_codigo, { excluirId: id });
    if (restantes === 0) {
      throw new RegraNegocioError(
        'NOTIFICACAO_OBRIGATORIA',
        'Este evento é crítico e precisa de ao menos um destinatário configurado.',
      );
    }
  }

  const depois = await notificacaoRegraRepo.desativar(id, { usuarioId: autor.id });
  await registrarAlteracao({ acao: ACAO_LOG.EXCLUIR, antes: regra, depois, autor });
  return depois;
}

/** Estado bruto dos canais (ambiente + variável de app), para a tela de testes. */
export function estadoAmbiente() {
  return {
    push: { disponivel: disponivelNoAmbiente(CANAL.PUSH) },
    email: { driver: env.EMAIL_DRIVER },
    whatsapp: { driver: env.WHATSAPP_DRIVER },
  };
}

export default {
  canaisLiberadosPelaEmpresa,
  resolverConcessoes,
  concedeCanal,
  listarParaTela,
  criarRegra,
  atualizarRegra,
  removerRegra,
  estadoAmbiente,
};
