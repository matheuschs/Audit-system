import { AppError } from '../../errors/AppError.js';
import notificacaoRegraRepo from '../../repositories/notificacaoRegra.repository.js';
import usuarioRepo from '../../repositories/usuario.repository.js';
import { CANAL, definicao } from './catalogoEventos.js';

/**
 * "O que eu recebo" — leitura, não configuração.
 *
 * Até esta entrega, esta tela era onde CADA USUÁRIO decidia os próprios
 * canais. Isso mudou por decisão do usuário (não reabrir): a regra do admin
 * (`regraService.js`, aba "Regras de envio") passou a ser ABSOLUTA — a
 * preferência pessoal não controla mais nenhum canal externo. A central
 * continua entregando a todo destinatário resolvido, como sempre.
 *
 * Esta tela agora só EXPLICA, para a própria pessoa, quais eventos ela está
 * configurada para receber e por quais canais — útil para ela entender por
 * que recebeu (ou não recebeu) algo, sem poder mudar isso aqui. Mudar é
 * responsabilidade de quem tem `notificacao.regras_gerenciar`.
 *
 * As tabelas `notificacao_preferencias_canal`/`_evento` continuam existindo
 * no banco, congeladas — não foram apagadas, só paradas de ler/escrever —
 * para não perder o histórico de quem tinha configurado o quê antes da
 * migração para regra administrativa.
 */

/**
 * Para o próprio usuário: em quais grupos de alvo ele se encaixa hoje,
 * globalmente (sem contexto de uma auditoria/loja específica) — perfis que
 * possui e, se aplicável, "é participante de auditorias" fica de fora porque
 * depende de CADA auditoria, não é algo que se resuma aqui.
 */
async function perfisDoUsuario(usuarioId) {
  const vinculos = await usuarioRepo.listarVinculos(usuarioId);
  return new Set(vinculos.map((v) => v.perfil));
}

export async function obterPreferencias(usuarioId) {
  const { EVENTOS } = await import('./catalogoEventos.js');
  const perfis = await perfisDoUsuario(usuarioId);
  const regras = await notificacaoRegraRepo.listarAgrupadoPorTipo(EVENTOS.map((e) => e.codigo));

  const porTipo = new Map();
  for (const regra of regras) {
    if (!porTipo.has(regra.tipo_codigo)) porTipo.set(regra.tipo_codigo, []);
    porTipo.get(regra.tipo_codigo).push(regra);
  }

  const porCategoria = new Map();
  for (const evento of EVENTOS) {
    const regrasDoEvento = porTipo.get(evento.codigo) ?? [];

    // Só avalia os alvos que não dependem de uma auditoria específica: PERFIL
    // (o usuário tem esse perfil?) e USUARIO (é ele mesmo?). PARTICIPANTE e
    // RELACAO variam por auditoria — não têm resposta "sim/não" global, então
    // entram sempre como "pode variar por auditoria" em vez de um canal fixo.
    const meAtingem = regrasDoEvento.filter((r) => (
      (r.alvo_tipo === 'PERFIL' && perfis.has(r.alvo_valor))
      || (r.alvo_tipo === 'USUARIO' && r.alvo_valor === String(usuarioId))
    ));
    const variavel = regrasDoEvento.some((r) => r.alvo_tipo === 'PARTICIPANTE' || r.alvo_tipo === 'RELACAO');

    const canais = [CANAL.EMAIL, CANAL.WHATSAPP, CANAL.PUSH].map((canal) => ({
      canal,
      habilitado: meAtingem.some((r) => (
        (canal === CANAL.EMAIL && r.canal_email)
        || (canal === CANAL.WHATSAPP && r.canal_whatsapp)
        || (canal === CANAL.PUSH && r.canal_push)
      )),
    }));

    const item = {
      codigo: evento.codigo,
      nome: evento.nome ?? evento.codigo,
      descricao: evento.descricaoDisparo ?? evento.descricao,
      prioridade: evento.prioridadePadrao,
      obrigatorio: Boolean(evento.obrigatorio),
      recebeCentral: true, // incondicional, sempre
      canais,
      podeVariarPorAuditoria: variavel,
    };

    const categoria = evento.categoria;
    if (!porCategoria.has(categoria)) porCategoria.set(categoria, []);
    porCategoria.get(categoria).push(item);
  }

  return {
    // Estado dos canais no ambiente — a tela usa isso para explicar por que
    // um canal aparece cinza mesmo quando uma regra o concede.
    canais: [CANAL.EMAIL, CANAL.WHATSAPP, CANAL.PUSH].map((canal) => ({
      canal,
      gerenciadoPeloAdmin: true,
    })),
    categorias: [...porCategoria].map(([categoria, itens]) => ({ categoria, eventos: itens })),
  };
}

/**
 * As duas rotas de escrita continuam existindo (compatibilidade de URL), mas
 * agora recusam a alteração: a fonte de verdade é a aba "Regras de envio".
 * 410 (Gone), não 403 — o recurso mudou de dono, não é uma questão de
 * permissão do usuário que chama.
 */
export async function definirCanal() {
  throw new AppError(
    'PREFERENCIA_GERIDA_PELO_ADMIN',
    'Os canais de notificação agora são definidos pela administração, em '
      + 'Notificações > Regras de envio.',
    410,
  );
}

export async function definirEvento(usuarioId, tipoCodigo) {
  definicao(tipoCodigo); // valida o código, mesmo recusando a escrita
  return definirCanal();
}

export default { obterPreferencias, definirCanal, definirEvento };
