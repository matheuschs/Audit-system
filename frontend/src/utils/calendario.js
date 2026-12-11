/**
 * Utilitários de data para a Agenda de Auditorias.
 *
 * Cálculos em calendário LOCAL, nunca `toISOString()` (UTC): a Agenda mostra
 * dias como quem olha o celular à noite os vive, no fuso do navegador — um
 * `toISOString()` devolveria o dia seguinte (ou anterior, a oeste de
 * Greenwich). Datas trafegam sempre como string 'AAAA-MM-DD', o mesmo
 * formato que a API já usa para `data_prevista` (`config/database.js` no
 * backend faz `DATE` chegar assim, nunca como `Date`).
 */

export const NOMES_MESES = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

export const NOMES_DIAS_CURTOS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** 'AAAA-MM-DD' de hoje, nos componentes LOCAIS do navegador. */
export function hojeLocal() {
  return paraISO(new Date());
}

/** `Date` → 'AAAA-MM-DD', pelos componentes LOCAIS (nunca `toISOString`). */
export function paraISO(d) {
  const ano = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

/** 'AAAA-MM-DD' → `Date` à meia-noite LOCAL (nunca `new Date(string)`, que lê UTC). */
export function deISO(iso) {
  const [ano, mes, dia] = iso.split('-').map(Number);
  return new Date(ano, mes - 1, dia);
}

export function somarDias(iso, quantidade) {
  const d = deISO(iso);
  d.setDate(d.getDate() + quantidade);
  return paraISO(d);
}

/** Soma meses no FOCO do calendário — navegar de mês não pode ser "somar 30 dias". */
export function somarMeses(iso, quantidade) {
  const d = deISO(iso);
  d.setMonth(d.getMonth() + quantidade);
  return paraISO(d);
}

export function inicioDoMes(iso) {
  const [ano, mes] = iso.split('-').map(Number);
  return paraISO(new Date(ano, mes - 1, 1));
}

export function fimDoMes(iso) {
  const [ano, mes] = iso.split('-').map(Number);
  return paraISO(new Date(ano, mes, 0));
}

/** Segunda-feira da semana que contém `iso` — semana começa na segunda. */
export function inicioDaSemana(iso) {
  const d = deISO(iso);
  const diaSemana = d.getDay(); // 0 = domingo
  const deslocamento = diaSemana === 0 ? -6 : 1 - diaSemana;
  d.setDate(d.getDate() + deslocamento);
  return paraISO(d);
}

export function fimDaSemana(iso) {
  return somarDias(inicioDaSemana(iso), 6);
}

/**
 * Intervalo `{ de, ate }` que uma visão do calendário precisa buscar.
 *
 * O mês busca a GRADE inteira (a segunda que antecede o dia 1 até o domingo
 * que sucede o último dia) — até 6 semanas, 42 dias, dentro da janela máxima
 * de 93 dias que o backend aceita (`validators/agenda.schema.js`) — para
 * nenhuma semana da grade ficar sem dado.
 */
export function intervaloDaVisao(visao, dataFoco) {
  // 'lista' busca o mesmo recorte de 'mes' — é a mesma janela mensal em forma
  // de tabela operacional, não um período à parte (evita uma consulta nova
  // e mantém "Hoje"/"←"/"→" navegando em meses nos dois casos).
  if (visao === 'mes' || visao === 'lista') {
    return { de: inicioDaSemana(inicioDoMes(dataFoco)), ate: fimDaSemana(fimDoMes(dataFoco)) };
  }
  if (visao === 'semana') {
    return { de: inicioDaSemana(dataFoco), ate: fimDaSemana(dataFoco) };
  }
  return { de: dataFoco, ate: dataFoco };
}

/** Rótulo do cabeçalho do calendário para a visão e o foco atuais. */
export function rotuloDoIntervalo(visao, dataFoco) {
  const [ano, mes, dia] = dataFoco.split('-').map(Number);
  if (visao === 'mes' || visao === 'lista') return `${NOMES_MESES[mes - 1]} de ${ano}`;
  if (visao === 'dia') return `${dia} de ${NOMES_MESES[mes - 1]} de ${ano}`;

  const { de, ate } = intervaloDaVisao('semana', dataFoco);
  const [, mesDe, diaDe] = de.split('-').map(Number);
  const [anoAte, mesAte, diaAte] = ate.split('-').map(Number);
  if (mesDe === mesAte) return `${diaDe}–${diaAte} de ${NOMES_MESES[mesAte - 1]} de ${anoAte}`;
  return `${diaDe} de ${NOMES_MESES[mesDe - 1]} – ${diaAte} de ${NOMES_MESES[mesAte - 1]} de ${anoAte}`;
}

/** Agrupa uma lista de eventos (cada um com `data_prevista`) por dia ISO. */
export function agruparPorDia(eventos) {
  const mapa = new Map();
  for (const evento of eventos) {
    const chave = evento.data_prevista;
    if (!mapa.has(chave)) mapa.set(chave, []);
    mapa.get(chave).push(evento);
  }
  return mapa;
}

export default {
  NOMES_MESES, NOMES_DIAS_CURTOS, hojeLocal, paraISO, deISO, somarDias, somarMeses,
  inicioDoMes, fimDoMes, inicioDaSemana, fimDaSemana, intervaloDaVisao, rotuloDoIntervalo, agruparPorDia,
};
