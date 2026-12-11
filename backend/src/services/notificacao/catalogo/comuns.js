import env from '../../../config/env.js';
import { PERFIS } from '../../../config/constants.js';

/**
 * Vocabulário compartilhado do catálogo de eventos.
 *
 * Os enums, as regras de destinatário e os formatadores que todo evento usa.
 * Fica separado porque os arquivos de categoria (`auditoria.js`, `estoque.js`…)
 * são listas de eventos e nada mais — quanto menos ruído entre uma definição e
 * a seguinte, mais fácil é conferir se o aviso certo vai para a pessoa certa.
 */

export const CATEGORIA = Object.freeze({
  AUDITORIA: 'AUDITORIA',
  ESTOQUE: 'ESTOQUE',
  USUARIO: 'USUARIO',
  SISTEMA: 'SISTEMA',
});

export const PRIORIDADE = Object.freeze({
  INFORMATIVA: 'INFORMATIVA',
  ATENCAO: 'ATENCAO',
  IMPORTANTE: 'IMPORTANTE',
  CRITICA: 'CRITICA',
});

export const CANAL = Object.freeze({
  CENTRAL: 'CENTRAL',
  EMAIL: 'EMAIL',
  WHATSAPP: 'WHATSAPP',
  PUSH: 'PUSH',
});

export const MODO = Object.freeze({ SYNC: 'SYNC', POLLED: 'POLLED' });

/**
 * Quais canais cada prioridade aciona (seção 7 do pedido).
 *
 * CENTRAL está em todas e nunca sai: é o único canal que não depende de
 * provedor externo, de parâmetro de loja nem de preferência do usuário, e por
 * isso é onde o histórico fica sempre completo.
 *
 * INFORMATIVA não manda e-mail por padrão — mas o usuário pode ligar evento a
 * evento nas preferências, e é por isso que EMAIL aparece como opcional em vez
 * de simplesmente não aparecer: a porta existe, nasce fechada.
 *
 * PUSH anda junto do e-mail, não do WhatsApp, apesar de ser "alerta rápido":
 * quem tem inscrição de push é porque clicou em "ativar notificações" no
 * próprio navegador — o opt-in já aconteceu ali, explicitamente. Quem nunca
 * ativou simplesmente não tem para onde receber (a entrega é descartada), e
 * quem ativou não precisa ligar de novo em outra tela. É o comportamento que a
 * Fase 8 já tinha e ninguém pediu para mudar.
 */
export const CANAIS_POR_PRIORIDADE = Object.freeze({
  [PRIORIDADE.INFORMATIVA]: {
    sempre: [CANAL.CENTRAL], opcionais: [CANAL.EMAIL, CANAL.PUSH],
  },
  [PRIORIDADE.ATENCAO]: {
    sempre: [CANAL.CENTRAL, CANAL.EMAIL, CANAL.PUSH], opcionais: [],
  },
  [PRIORIDADE.IMPORTANTE]: {
    sempre: [CANAL.CENTRAL, CANAL.EMAIL, CANAL.WHATSAPP, CANAL.PUSH], opcionais: [],
  },
  [PRIORIDADE.CRITICA]: {
    sempre: [CANAL.CENTRAL, CANAL.EMAIL, CANAL.WHATSAPP, CANAL.PUSH], opcionais: [],
  },
});

/**
 * Eventos que justificam e-mail por padrão: responsabilidade atribuída, ação a
 * executar, aprovação, devolução/reprovação, prazo crítico, situação crítica e
 * marcos. Todo o resto de AUDITORIA/ESTOQUE (contagem iniciada, setor
 * concluído, auditoria criada…) fica na central/push — a regra do administrador
 * pode ligar o e-mail depois, mas ele não nasce ligado.
 *
 * Só vale para o padrão inicial (seed 06). A decisão real é a de
 * `notificacao_regras`, editada na aba de Notificações.
 */
export const EVENTOS_COM_EMAIL_PADRAO = Object.freeze(new Set([
  'AUDITORIA_PARTICIPANTE_ADICIONADO',
  'AUDITORIA_RECONTAGEM_GERADA',
  'ESTOQUE_DIVERGENCIA_CRITICA',
  // Justificativa/aprovação saíram em 18/11/2026 (`EVENTOS_DESCONTINUADOS`).
  'AUDITORIA_AGENDADA_VENCIDA',
  'AUDITORIA_FINALIZADA',
  'AUDITORIA_REABERTA',
]));

/**
 * Canais que o evento aciona no padrão inicial. Eventos de auditoria/estoque
 * só levam e-mail se estiverem em `EVENTOS_COM_EMAIL_PADRAO`; usuário e sistema
 * seguem a prioridade (avisos ao administrador, não operação de auditoria).
 */
export function canaisPadraoDe(evento) {
  const { sempre } = CANAIS_POR_PRIORIDADE[evento.prioridadePadrao];
  if (evento.categoria !== CATEGORIA.AUDITORIA && evento.categoria !== CATEGORIA.ESTOQUE) {
    return sempre;
  }
  const semEmail = sempre.filter((canal) => canal !== CANAL.EMAIL);
  return EVENTOS_COM_EMAIL_PADRAO.has(evento.codigo) ? [...semEmail, CANAL.EMAIL] : semEmail;
}

/**
 * Regras de destinatário, declarativas de propósito.
 *
 * Fosse uma função `async destinatarios(ctx)` por evento, cada uma precisaria
 * de acesso a repositório e o catálogo deixaria de ser testável sem banco — e,
 * pior, "quem recebe o quê" ficaria espalhado em dezenas de funções em vez de
 * legível numa lista. `destinatarioService` sabe traduzir cada origem destas
 * numa lista de usuários; aqui só se declara a intenção.
 */
export const ORIGEM = Object.freeze({
  /** Participantes da própria auditoria, filtrados por papel. */
  PARTICIPANTES: 'PARTICIPANTES',
  /** Quem tem o perfil, com escopo compatível com a loja/regional do evento. */
  PERFIL_DA_LOJA: 'PERFIL_DA_LOJA',
  /** Quem tem o perfil em escopo que alcança o evento (rede ou regional). */
  PERFIL_GLOBAL: 'PERFIL_GLOBAL',
  /** Um usuário específico apontado pelo contexto (o auditor atribuído etc.). */
  USUARIO_DO_CONTEXTO: 'USUARIO_DO_CONTEXTO',
});

export const participantes = (...papeis) => ({ origem: ORIGEM.PARTICIPANTES, papeis });
export const gestoresDaLoja = () => ({
  origem: ORIGEM.PERFIL_DA_LOJA, perfil: PERFIS.GESTOR_LOJA,
});
export const diretoria = () => ({ origem: ORIGEM.PERFIL_GLOBAL, perfil: PERFIS.DIRETORIA });
export const administradores = () => ({ origem: ORIGEM.PERFIL_GLOBAL, perfil: PERFIS.ADMIN });
export const gestoresDeAuditoria = () => ({
  origem: ORIGEM.PERFIL_GLOBAL, perfil: PERFIS.GESTOR_AUDITORIA,
});
export const usuarioDoContexto = (campo) => ({ origem: ORIGEM.USUARIO_DO_CONTEXTO, campo });

/**
 * Vínculos dinâmicos que um evento pode declarar (seção 30 do pedido:
 * "RESOLUÇÃO DINÂMICA" — ex. `JUSTIFICATIVA_REPROVADA` para o autor da
 * justificativa, não para uma pessoa fixa). `relacoes` é um mapa
 * `{ campoDoContexto: 'Rótulo amigável' }` — a tela de regras só oferece,
 * para cada evento, as chaves que ele mesmo declarou; o motor de emissão só
 * sabe ler `contexto[campo]`, exatamente como `usuarioDoContexto` já fazia.
 * Isso é o que torna configurável, pela regra do admin, o que antes só podia
 * ser "sempre este usuário do contexto" fixo no catálogo.
 */

// --- formatação compartilhada pelos templates ------------------------------

const FUSO = env.TZ;

export const dataBR = (valor) => {
  if (!valor) return '—';
  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime())
      ? '—'
      : valor.toLocaleDateString('pt-BR', { timeZone: FUSO });
  }
  const [ano, mes, dia] = String(valor).slice(0, 10).split('-');
  return `${dia}/${mes}/${ano}`;
};

/** "01/10/2026 às 13:32", no fuso da operação. */
export const dataHoraBR = (valor) => {
  const data = valor instanceof Date ? valor : new Date(valor);
  if (!valor || Number.isNaN(data.getTime())) return '—';
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO, day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(data).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  return `${partes.day}/${partes.month}/${partes.year} às ${partes.hour}:${partes.minute}`;
};

/** Horário "HH:MM" a partir de "HH:MM[:SS]". */
export const horaBR = (valor) => (valor ? String(valor).slice(0, 5) : null);

export const percentual = (valor) => `${Number(valor ?? 0).toFixed(2).replace('.', ',')}%`;

/**
 * Acuracidade em UNIDADES (RN-23) da apuração — o MESMO número que a Central, o histórico e o corpo
 * do e-mail mostram. Sem apuração (contexto podado ou auditoria sem itens) vira "—", nunca "0,00%".
 */
export const acuracidadeUnidades = (ctx) => {
  const valor = ctx.apuracao?.acuracidade_unidades;
  return valor === null || valor === undefined ? '—' : percentual(valor);
};

export const dinheiro = (valor) =>
  Number(valor ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const numero = (valor) => Number(valor ?? 0).toLocaleString('pt-BR');

/** Código da loja: é ele que identifica a auditoria nos avisos (não o número interno dela). */
export const codLoja = (ctx) => ctx.loja?.codigo ?? '?';

/** Rótulo como as pessoas falam: "17908 — Loja Centro". */
export const rotulo = (ctx) => `${codLoja(ctx)} — ${ctx.loja?.nome ?? 'loja'}`;

export const linkAuditoria = (ctx, sufixo = '') => `/auditorias/${ctx.auditoria?.id}${sufixo}`;

export const entidadeAuditoria = (ctx) => ({ tipo: 'auditoria', id: ctx.auditoria?.id });

const TIPO_AUDITORIA = { GERAL: 'Geral', PARCIAL: 'Parcial', CICLICA: 'Cíclica', DIRIGIDA: 'Dirigida' };
export const tipoAuditoriaBR = (tipo) => (tipo ? (TIPO_AUDITORIA[tipo] ?? tipo) : null);

const STATUS_AUDITORIA = {
  RASCUNHO: 'Rascunho', AGENDADA: 'Agendada', PREPARANDO: 'Em preparação',
  EM_CONTAGEM: 'Em contagem', CONTAGEM_FINALIZADA: 'Contagem finalizada',
  EM_RECONTAGEM: 'Em recontagem', EM_ANALISE: 'Em análise',
  AGUARDANDO_JUSTIFICATIVA: 'Aguardando justificativa',
  AGUARDANDO_APROVACAO: 'Aguardando aprovação', FINALIZADA: 'Finalizada', CANCELADA: 'Cancelada',
};
export const statusAuditoriaBR = (status) => (status ? (STATUS_AUDITORIA[status] ?? status) : null);

const PAPEL = {
  GESTOR: 'Gestor', AUDITOR: 'Auditor', RESPONSAVEL_LOJA: 'Responsável da loja',
};
export const papelBR = (papel) => (papel ? (PAPEL[papel] ?? papel) : null);

/** "Assunto — AUD-0001 | Loja Centro", sem quebra de linha no meio. */
export const assuntoAuditoria = (prefixo, ctx) =>
  `${prefixo} — ${codLoja(ctx)} | ${ctx.loja?.nome ?? ''}`
    .replace(/\s+/g, ' ').trim();

/** Momento da emissão — o evento acabou de acontecer quando o e-mail é montado. */
export const agora = () => dataHoraBR(new Date());

/** Dias inteiros entre uma data (YYYY-MM-DD) e hoje, ou null se ainda não passou. */
export function diasDeAtraso(dataPrevista) {
  if (!dataPrevista) return null;
  const alvo = new Date(`${String(dataPrevista).slice(0, 10)}T00:00:00`);
  const dias = Math.floor((Date.now() - alvo.getTime()) / 86_400_000);
  return dias > 0 ? dias : null;
}

/** Campos que abrem todo e-mail de auditoria — o "onde/quem/quando". */
export const camposAuditoria = (ctx) => [
  ['Código da loja', codLoja(ctx)],
  ['Loja', ctx.loja?.nome ?? '—'],
  ['Data prevista', dataBR(ctx.auditoria?.data_prevista)],
];

/**
 * Grupos da tela de regras — mais fino que `categoria` (que só distingue
 * AUDITORIA/ESTOQUE/USUARIO/SISTEMA e não pode mudar sem migração, porque tem
 * CHECK). `grupo` é puramente de apresentação: organiza o acordeão da tela
 * "Regras de envio" sem tocar em `categoria`.
 */
export const GRUPO = Object.freeze({
  AUDITORIAS: 'Auditorias',
  CONTAGEM: 'Contagem',
  SETORES: 'Setores',
  DIVERGENCIAS: 'Divergências',
  JUSTIFICATIVAS: 'Justificativas',
  ENCERRAMENTO: 'Encerramento',
  PRAZOS: 'Prazos',
  ESTOQUE: 'Estoque e importação',
  USUARIOS: 'Usuários',
  SISTEMA: 'Sistema',
});
