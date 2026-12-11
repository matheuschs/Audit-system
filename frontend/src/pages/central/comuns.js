import { el } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import { secao, selaTendencia, metrica, vazio } from '../../components/ui/Metricas.js';

/**
 * Peças visuais da Central.
 *
 * `secao`/`selaTendencia`/`metrica`/`vazio` foram promovidas para
 * `components/ui/Metricas.js` quando a Agenda de Auditorias virou o SEGUNDO
 * consumidor delas — reexportadas aqui só para não alterar nenhum import já
 * existente nas telas da Central. O que continua sendo linguagem exclusiva
 * desta tela (cartão de gráfico, "dado insuficiente", paleta de série) fica
 * abaixo.
 *
 * As duas tabelas que a Central mostra (desempenho da equipe e últimas
 * auditorias) são AMOSTRAS de até cinco linhas — sem busca, sem paginação, sem
 * ação em massa — e por isso usam `.central-tabela` puro, não `DataTable` (o
 * componente de listagem paginada por cursor). Onde havia uma lista de
 * verdade, continua havendo só um número, um gráfico e um link para o módulo
 * dono.
 */
export { secao, selaTendencia, metrica, vazio };

/**
 * Cartão de gráfico — a unidade da faixa visual do Dashboard.
 *
 * Separado de `secao` porque o gráfico tem uma necessidade que o cartão de
 * texto não tem: rolar na horizontal dentro do PRÓPRIO cartão quando não
 * cabe, em vez de empurrar a página inteira para o lado. É a regra de
 * responsividade que mais quebra dashboard em celular.
 */
export function cartaoGrafico({ id, titulo, descricao, acao, corpo, classe, ajuda }) {
  return secao({
    id,
    titulo,
    descricao,
    acao,
    ajuda,
    classe: ['central-grafico', classe].filter(Boolean).join(' '),
    corpo: el('div', { class: 'central-grafico__area' }, corpo),
  });
}

/**
 * "Dado insuficiente" não é "sem dado".
 *
 * Um indicador que precisa de série histórica e ainda não tem duas
 * auditorias finalizadas precisa DIZER isso — deixar o espaço em branco faz
 * a pessoa procurar o problema no filtro que ela acabou de escolher.
 */
export function insuficiente(mensagem) {
  return el('p', { class: 'central-insuficiente' }, [
    icone('notificacao', { tamanho: 16 }),
    el('span', {}, mensagem),
  ]);
}

/** Monta um componente de gráfico dentro de um contêiner descartável. */
export function grafico(componente) {
  const container = el('div');
  componente.mount(container);
  return container;
}

/**
 * Paleta das séries — sempre por TOKEN, nunca hex literal.
 *
 * Azul domina, teal destaca. As cores semânticas
 * (verde/âmbar/vermelho) ficam reservadas a conforme/atenção/erro e NÃO são
 * usadas como cor de série arbitrária: pintar "auditorias criadas" de verde
 * faria o olho ler "isso está bom".
 */
export const CORES = Object.freeze({
  primaria: 'var(--primaria-500)',
  secundaria: 'var(--destaque)',
  terciaria: 'var(--primaria-300)',
  escura: 'var(--primaria-900)',
  conforme: 'var(--conforme)',
  atencao: 'var(--sobra)',
  erro: 'var(--falta)',
  neutra: 'var(--neutro-300)',
  critica: 'var(--crit-critica)',
  alta: 'var(--crit-alta)',
  media: 'var(--crit-media)',
  baixa: 'var(--crit-baixa)',
});

/** Status em que uma auditoria ainda está viva — o mesmo critério do servidor. */
export const STATUS_ABERTOS = [
  'RASCUNHO', 'AGENDADA', 'PREPARANDO', 'EM_CONTAGEM', 'CONTAGEM_FINALIZADA',
  'EM_RECONTAGEM', 'EM_ANALISE', 'AGUARDANDO_JUSTIFICATIVA', 'AGUARDANDO_APROVACAO',
].join(',');

export const STATUS_PENDENTES = ['RASCUNHO', 'AGENDADA', 'PREPARANDO'].join(',');

/**
 * Faixa semântica de um percentual. `null` devolve `null` — sem dado não é
 * "ruim", e pintar a barra de vermelho por ausência de dado seria mentir.
 *
 * Usada pelos KPIs e por qualquer tabela que mostre conformidade (amostra de
 * auditorias) com a MESMA régua (98 bom / 90 aceitável) — duplicar os
 * limiares em cada consumidor criaria dois lugares para eles divergirem sem
 * ninguém notar.
 */
export function faixa(valor, bom, aceitavel) {
  if (valor === null || valor === undefined) return null;
  if (valor >= bom) return 'ok';
  if (valor >= aceitavel) return 'atencao';
  return 'erro';
}

/** Rótulo curto do período — aparece no cabeçalho e nos títulos de seção. */
export const ROTULO_PERIODO = Object.freeze({
  hoje: 'Hoje',
  '7d': 'Últimos 7 dias',
  '30d': 'Últimos 30 dias',
  '90d': 'Últimos 3 meses',
  '180d': 'Últimos 6 meses',
  '365d': 'Últimos 12 meses',
  mes: 'Este mês',
  mes_anterior: 'Mês anterior',
  ano: 'Este ano',
  personalizado: 'Período personalizado',
});

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/**
 * Rótulo de um ponto da série.
 *
 * Lido em UTC de propósito: o servidor agrupa os baldes em UTC
 * (`central.repository.truncUTC`), e formatar em horário local devolveria o
 * dia anterior para quem está a oeste de Greenwich — a linha inteira
 * apareceria deslocada em um dia.
 */
export function rotuloInstante(valor, granularidade) {
  // `valor == null` antes de `new Date()`: `new Date(null)` NÃO produz
  // `Invalid Date` — vira silenciosamente 1970-01-01 (epoch), que o guard
  // de `NaN` abaixo não pega. Hoje a série da Central (`generate_series` +
  // `truncUTC`) nunca produz um ponto sem instante, mas a mesma classe de
  // bug já apareceu num gráfico irmão (`renderRegionalERanking.js` /
  // `renderEvolucaoConformidade.js`, achado real: "dez. de 69" no eixo X) —
  // rede de segurança barata para não repetir se a query mudar.
  if (valor == null) return '';
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return '';

  const dia = String(d.getUTCDate()).padStart(2, '0');
  const mes = MESES[d.getUTCMonth()];

  if (granularidade === 'month') return `${mes}/${String(d.getUTCFullYear()).slice(2)}`;
  if (granularidade === 'week') return `${dia}/${mes}`;
  return `${dia}/${mes}`;
}

/** Rótulo por extenso, para o balão do gráfico (onde há espaço). */
export function rotuloInstanteLongo(valor, granularidade) {
  if (valor == null) return '';
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return '';

  const dia = String(d.getUTCDate()).padStart(2, '0');
  const mes = MESES[d.getUTCMonth()];
  const ano = d.getUTCFullYear();

  if (granularidade === 'month') return `${mes}/${ano}`;
  if (granularidade === 'week') return `Semana de ${dia}/${mes}/${ano}`;
  return `${dia}/${mes}/${ano}`;
}

export default {
  secao, cartaoGrafico, selaTendencia, metrica, vazio, insuficiente, grafico,
  CORES, STATUS_ABERTOS, STATUS_PENDENTES, faixa, ROTULO_PERIODO, rotuloInstante, rotuloInstanteLongo,
};
