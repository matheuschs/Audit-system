/**
 * Avaliação de desempenho de pessoas (Admin/Diretoria, 01/12/2026) — funções puras.
 *
 * Cada pessoa recebe uma nota de 0 a 100: a média PONDERADA das notas dos seus critérios,
 * mais um selo (Ótimo/Bom/Regular/Ruim). Critério sem dado no período (`null`) não vira
 * zero: os pesos dos que existem são renormalizados, para "sem dado" não punir ninguém.
 * Quem ainda não tem `MINIMO_AUDITORIAS` auditoria FINALIZADA no período fica "em avaliação", sem nota
 * (desde 01/12/2026 basta uma finalizada; antes eram três auditorias de qualquer status).
 *
 * Como cada critério vira nota (decisões validadas no mockup de 01/12/2026):
 *   · produtividade — relativa ao grupo do mesmo perfil: a média do grupo vale 75;
 *   · acuracidade — escala fixa: 85% ou menos = 0, 99% ou mais = 100;
 *   · recontagens — escala fixa, menos é melhor: 0% = 100, 20% ou mais = 0;
 *   · constância e cobertura — o próprio percentual de auditorias no prazo;
 *   · ciclo — escala fixa, menos é melhor: 5 dias ou menos = 100, 20 dias ou mais = 0;
 *   · resultado das lojas — mesma escala da acuracidade;
 *   · equipe — a média das notas dos auditores dele.
 */

export const MINIMO_AUDITORIAS = 1;

export const PERFIL_AUDITOR = 'AUDITOR';
export const PERFIL_GESTOR = 'GESTOR_AUDITORIA';

export const CRITERIOS = Object.freeze({
  [PERFIL_AUDITOR]: [
    { chave: 'produtividade', nome: 'Produtividade', peso: 30, unidade: 'itens_hora',
      ajuda: 'Itens bipados por hora de tempo ativo, comparado com a média do grupo.' },
    { chave: 'acuracidade', nome: 'Acuracidade', peso: 30, unidade: 'pct',
      ajuda: 'Acuracidade (por unidades) das auditorias em que ele atuou (a contagem é de equipe, não individual).' },
    { chave: 'recontagens', nome: 'Recontagens', peso: 20, unidade: 'pct',
      ajuda: 'Parte dos SKUs das auditorias dele que precisou ser recontada. Menos é melhor.' },
    { chave: 'constancia', nome: 'Pontualidade e constância', peso: 20, unidade: 'pct',
      ajuda: 'Auditorias iniciadas no prazo, entre as concluídas e as que estão atrasadas.' },
  ],
  [PERFIL_GESTOR]: [
    { chave: 'cobertura', nome: 'Cobertura de auditorias', peso: 30, unidade: 'pct',
      ajuda: 'Auditorias dele iniciadas no prazo, entre as concluídas e as que estão atrasadas.' },
    { chave: 'ciclo', nome: 'Tempo do ciclo', peso: 25, unidade: 'dias',
      ajuda: 'Dias da criação até finalizar a auditoria. Menos é melhor.' },
    { chave: 'resultado', nome: 'Resultado das lojas', peso: 25, unidade: 'pct',
      ajuda: 'Acuracidade (por unidades) média das auditorias finalizadas sob responsabilidade dele.' },
    { chave: 'equipe', nome: 'Desempenho da equipe', peso: 20, unidade: 'nota',
      ajuda: 'Nota média dos auditores das auditorias dele.' },
  ],
});

/** Faixas da nota, da melhor para a pior. */
export const SELOS = Object.freeze([
  { chave: 'otimo', rotulo: 'Ótimo', minimo: 85 },
  { chave: 'bom', rotulo: 'Bom', minimo: 70 },
  { chave: 'regular', rotulo: 'Regular', minimo: 50 },
  { chave: 'ruim', rotulo: 'Ruim', minimo: 0 },
]);

const limitar = (v) => Math.max(0, Math.min(100, v));
const ehNumero = (v) => typeof v === 'number' && Number.isFinite(v);

/** Interpola `valor` entre `zero` (nota 0) e `cem` (nota 100); vale para os dois sentidos. */
function linear(valor, zero, cem) {
  if (!ehNumero(valor)) return null;
  return Math.round(limitar(((valor - zero) / (cem - zero)) * 100));
}

export const NOTAS = Object.freeze({
  produtividade: (valor, referencia) => (
    ehNumero(valor) && ehNumero(referencia) && referencia > 0
      ? Math.round(limitar((75 * valor) / referencia)) : null),
  acuracidade: (pct) => linear(pct, 85, 99),
  recontagens: (pct) => linear(pct, 20, 0),
  constancia: (pct) => (ehNumero(pct) ? Math.round(limitar(pct)) : null),
  cobertura: (pct) => (ehNumero(pct) ? Math.round(limitar(pct)) : null),
  ciclo: (dias) => linear(dias, 20, 5),
  resultado: (pct) => linear(pct, 85, 99),
  equipe: (nota) => (ehNumero(nota) ? Math.round(limitar(nota)) : null),
});

export function seloDaNota(nota) {
  if (!ehNumero(nota)) return null;
  return SELOS.find((s) => nota >= s.minimo).chave;
}

/** Média ponderada, renormalizando os pesos de quem tem nota. `null` se nenhum tem. */
export function notaComposta(criterios) {
  const comNota = criterios.filter((c) => ehNumero(c.nota));
  if (!comNota.length) return null;
  const pesos = comNota.reduce((s, c) => s + c.peso, 0);
  return Math.round(comNota.reduce((s, c) => s + c.nota * c.peso, 0) / pesos);
}

const NUMERO = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const DECIMAL = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function formatarValor(unidade, valor) {
  if (!ehNumero(valor)) return '—';
  switch (unidade) {
    case 'itens_hora': return `${NUMERO.format(valor)} itens/h`;
    case 'pct': return `${DECIMAL.format(valor)}%`;
    case 'dias': return `${NUMERO.format(valor)} ${Math.round(valor) === 1 ? 'dia' : 'dias'}`;
    default: return `nota ${NUMERO.format(valor)}`;
  }
}

/**
 * Monta os critérios de uma pessoa: `valores` e `referencias` (média do grupo) por chave.
 * `valores[chave]` é o número cru (ou `null`).
 */
export function montarCriterios(perfil, valores, referencias) {
  return CRITERIOS[perfil].map((def) => {
    const valor = valores[def.chave] ?? null;
    const referencia = referencias[def.chave] ?? null;
    const nota = NOTAS[def.chave](valor, referencia);
    return {
      ...def,
      valor,
      referencia,
      valor_texto: formatarValor(def.unidade, valor),
      referencia_texto: formatarValor(def.unidade, referencia),
      nota,
      selo: seloDaNota(nota),
    };
  });
}

/** A frase curta da tabela: o pior critério de quem vai mal, o melhor de quem vai bem. */
export function motivoDe({ nota, criterios, finalizadas }) {
  if (nota === null) {
    return finalizadas < MINIMO_AUDITORIAS
      ? 'Nenhuma auditoria finalizada no período: ainda sem avaliação.'
      : 'Sem dados suficientes nos critérios: ainda sem avaliação.';
  }
  const comNota = criterios.filter((c) => ehNumero(c.nota)).sort((a, b) => a.nota - b.nota);
  const alvo = nota >= 70 ? comNota[comNota.length - 1] : comNota[0];
  const acima = alvo.nota >= 70;
  const comparacao = alvo.referencia_texto === '—' ? '' : ` (${alvo.valor_texto} vs ${alvo.referencia_texto})`;
  return `${alvo.nome} ${acima ? 'acima' : 'abaixo'} da média do grupo${comparacao}`;
}

export function media(valores) {
  const v = valores.filter(ehNumero);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** Nota final e selo de uma pessoa; sem o mínimo de auditorias finalizadas não há nota. */
export function avaliar({ perfil, finalizadas, valores, referencias }) {
  const criterios = montarCriterios(perfil, valores, referencias);
  const nota = finalizadas >= MINIMO_AUDITORIAS ? notaComposta(criterios) : null;
  return { criterios, nota, selo: seloDaNota(nota) };
}

export default {
  MINIMO_AUDITORIAS, CRITERIOS, SELOS, NOTAS, seloDaNota, notaComposta, montarCriterios,
  motivoDe, media, avaliar, formatarValor,
};
