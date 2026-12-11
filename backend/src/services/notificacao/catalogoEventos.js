import {
  CANAIS_POR_PRIORIDADE, CANAL, CATEGORIA, MODO, ORIGEM, PRIORIDADE,
} from './catalogo/comuns.js';
import { EVENTOS_AUDITORIA, EVENTOS_AUDITORIA_POLLED } from './catalogo/auditoria.js';
import { EVENTOS_ESTOQUE } from './catalogo/estoque.js';
import { EVENTOS_USUARIO } from './catalogo/usuario.js';
import { EVENTOS_SISTEMA } from './catalogo/sistema.js';

/**
 * Catálogo de eventos que geram notificação.
 *
 * Mesma relação que `CONFIGURACOES_PADRAO` tem com a tabela `configuracoes` e
 * `CATALOGO_PERMISSOES` com `permissoes`: este catálogo é a verdade, a tabela
 * `notificacao_tipos` é o espelho (seed 05) que existe para servir de chave
 * estrangeira e alimentar a tela de preferências.
 *
 * O catálogo é DELIBERADAMENTE PURO: nenhum import de repositório, nenhuma
 * consulta, nenhuma chamada de rede. Um evento descreve o que é, como se
 * escreve e quem deve saber — resolver "quem" contra o banco é trabalho do
 * `destinatarioService`, montar o HTML é do `templates/layoutEmail.js`, e
 * decidir se aquele destinatário quer aquele canal é do `preferenciaService`.
 * A consequência prática é que o catálogo inteiro se testa sem banco.
 *
 * Está dividido por categoria (`catalogo/auditoria.js`, `catalogo/estoque.js`…)
 * porque a lista cresce: são dezenas de eventos, e procurar um deles numa lista
 * única de centenas de linhas é o tipo de atrito que faz alguém duplicar um
 * evento em vez de editar o que já existe.
 *
 * Adicionar um evento novo é: acrescentar uma entrada no arquivo da categoria,
 * rodar `npm run seed` e chamar `eventoService.emitir()` do ponto onde o fato
 * acontece. Nenhuma tabela nova, nenhuma rota nova, nenhum canal novo.
 */

export {
  CATEGORIA, PRIORIDADE, CANAL, MODO, ORIGEM, CANAIS_POR_PRIORIDADE, GRUPO,
} from './catalogo/comuns.js';

/**
 * Eventos da justificativa da loja e da aprovação, que saíram do fluxo em
 * 18/11/2026. Ficam fora do catálogo — o seed 05 desativa o tipo, sem apagar o
 * histórico das notificações já enviadas — e nada mais os dispara.
 */
export const EVENTOS_DESCONTINUADOS = Object.freeze(new Set([
  'AUDITORIA_JUSTIFICATIVA_SOLICITADA',
  'AUDITORIA_JUSTIFICATIVA_REGISTRADA',
  'AUDITORIA_JUSTIFICATIVA_APROVADA',
  'AUDITORIA_JUSTIFICATIVA_REPROVADA',
  'AUDITORIA_JUSTIFICATIVA_PENDENTE',
  'AUDITORIA_APROVACAO_SOLICITADA',
  'AUDITORIA_APROVACAO_PENDENTE',
  'AUDITORIA_DEVOLVIDA',
  'AUDITORIA_REPROVADA',
]));

export const EVENTOS = Object.freeze([
  ...EVENTOS_AUDITORIA,
  ...EVENTOS_AUDITORIA_POLLED,
  ...EVENTOS_ESTOQUE,
  ...EVENTOS_USUARIO,
  ...EVENTOS_SISTEMA,
].filter((e) => !EVENTOS_DESCONTINUADOS.has(e.codigo))
  .map((e) => Object.freeze({ obrigatorio: false, ...e })));

const POR_CODIGO = new Map(EVENTOS.map((e) => [e.codigo, e]));

/**
 * Definição de um evento. Lança se o código não existir — errar aqui é bug de
 * quem chamou, não entrada inválida de usuário, e falhar alto é o que faz esse
 * bug aparecer no primeiro teste em vez de virar uma notificação silenciosa
 * que nunca sai.
 */
export function definicao(codigo) {
  const evento = POR_CODIGO.get(codigo);
  if (!evento) throw new Error(`Evento de notificação desconhecido: ${codigo}`);
  return evento;
}

export function existe(codigo) {
  return POR_CODIGO.has(codigo);
}

export const EVENTOS_POLLED = Object.freeze(EVENTOS.filter((e) => e.modo === MODO.POLLED));

/**
 * Canais que este evento aciona para um destinatário que não configurou nada.
 * `opcionais` só entram por escolha explícita do usuário nas preferências.
 */
export function canaisDe(evento) {
  return CANAIS_POR_PRIORIDADE[evento.prioridadePadrao];
}

export default {
  CATEGORIA, PRIORIDADE, CANAL, MODO, ORIGEM,
  CANAIS_POR_PRIORIDADE, EVENTOS, EVENTOS_POLLED,
  definicao, existe, canaisDe,
};
