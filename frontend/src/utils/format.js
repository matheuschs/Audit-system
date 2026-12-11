/**
 * Formatação para exibição.
 *
 * Valores monetários chegam da API como STRING (o driver preserva NUMERIC
 * assim, e converter para float reintroduziria erro de arredondamento).
 * A conversão para Number acontece só aqui, na borda de apresentação,
 * depois de o cálculo já ter sido feito no banco.
 */

const MOEDA = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const NUMERO = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
const INTEIRO = new Intl.NumberFormat('pt-BR');
const DATA = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' });
const DATA_HORA = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function moeda(valor, { vazio = '—' } = {}) {
  if (valor === null || valor === undefined || valor === '') return vazio;
  const numero = Number(valor);
  return Number.isFinite(numero) ? MOEDA.format(numero) : vazio;
}

/**
 * Moeda abreviada para cartão de KPI: "R$ 386", "R$ 5,6 mil", "R$ 1,2 mi".
 *
 * Abaixo de R$ 1.000 o valor por extenso já é curto o bastante ("R$ 386,40"
 * cabe tranquilo). A partir daí ele PARECE curto em magnitude mas não é
 * curto em CARACTERES: "R$ 5.616,80" (11 caracteres, com separador de
 * milhar e centavos) é mais largo que "R$ 5,6 mil" (10) — o piso de R$ 10
 * mil usado numa primeira versão deixava exatamente essa faixa (R$ 1 mil a
 * R$ 10 mil) sem abreviar, e foi o que quebrou o KPI de Faltas em 1366px
 * (achado real: "R$ 5.616,80" quebrando em 2 linhas e estourando a altura
 * da linha de KPIs, que empurrou as 3 linhas de gráfico pra ~34px cada).
 * O valor completo nunca é jogado fora: quem chama (`renderKpis.js`) põe
 * `moeda(valor)` no `title` do elemento — o número exato continua a um
 * hover/toque de distância.
 */
export function moedaCompacta(valor, { vazio = '—' } = {}) {
  if (valor === null || valor === undefined || valor === '') return vazio;
  const n = Number(valor);
  if (!Number.isFinite(n)) return vazio;

  const abs = Math.abs(n);
  if (abs < 1_000) return moeda(n);

  const sinal = n < 0 ? '-' : '';
  if (abs < 1_000_000) {
    return `${sinal}R$ ${(abs / 1_000).toFixed(1).replace('.', ',').replace(',0', '')} mil`;
  }
  return `${sinal}R$ ${(abs / 1_000_000).toFixed(1).replace('.', ',').replace(',0', '')} mi`;
}

export function numero(valor, { vazio = '—' } = {}) {
  if (valor === null || valor === undefined || valor === '') return vazio;
  const n = Number(valor);
  return Number.isFinite(n) ? NUMERO.format(n) : vazio;
}

export function inteiro(valor, { vazio = '—' } = {}) {
  if (valor === null || valor === undefined || valor === '') return vazio;
  const n = Number(valor);
  return Number.isFinite(n) ? INTEIRO.format(Math.round(n)) : vazio;
}

export function percentual(valor, { casas = 2, vazio = '—' } = {}) {
  if (valor === null || valor === undefined || valor === '') return vazio;
  const n = Number(valor);
  if (!Number.isFinite(n)) return vazio;
  return `${n.toFixed(casas).replace('.', ',')}%`;
}

/**
 * Segundos para "3h36min" (ou "8min", ou "42s" quando menor que um minuto).
 *
 * Usado pela jornada do auditor (Fase 9) — os exemplos do briefing são
 * exatamente neste formato. Sem casas decimais: um card de dashboard não
 * precisa de segundos quando o total já passa de uma hora, e mostrar "3h36m0s"
 * seria precisão que ninguém lê.
 */
export function duracaoHumana(segundos, { vazio = '—' } = {}) {
  if (segundos === null || segundos === undefined || segundos === '') return vazio;
  const total = Math.round(Number(segundos));
  if (!Number.isFinite(total) || total < 0) return vazio;

  const horas = Math.floor(total / 3600);
  const minutos = Math.floor((total % 3600) / 60);

  if (horas > 0) return minutos > 0 ? `${horas}h${minutos}min` : `${horas}h`;
  if (minutos > 0) return `${minutos}min`;
  return `${total}s`;
}

/** Data em formato ISO 'AAAA-MM-DD' — sem fuso, para não "voltar um dia". */
export function data(valor, { vazio = '—' } = {}) {
  if (!valor) return vazio;
  if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    const [ano, mes, dia] = valor.split('-');
    return `${dia}/${mes}/${ano}`;
  }
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) ? vazio : DATA.format(d);
}

export function dataHora(valor, { vazio = '—' } = {}) {
  if (!valor) return vazio;
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) ? vazio : DATA_HORA.format(d);
}

/**
 * "há 3 min", "há 2h", "ontem", "12/09" — o que a central de notificações e o
 * sino usam para não obrigar quem lê a fazer conta de fuso horário. Vira data
 * completa a partir de uma semana, porque "há 9 dias" já é menos claro que a
 * data em si.
 */
export function relativo(valor, { vazio = '—' } = {}) {
  if (!valor) return vazio;
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return vazio;

  const diffMs = Date.now() - d.getTime();
  const diffSeg = Math.round(diffMs / 1000);
  if (diffSeg < 45) return 'agora';

  const diffMin = Math.round(diffSeg / 60);
  if (diffMin < 60) return `há ${diffMin} min`;

  const diffHoras = Math.round(diffMin / 60);
  if (diffHoras < 24) return `há ${diffHoras}h`;

  const diffDias = Math.round(diffHoras / 24);
  if (diffDias === 1) return 'ontem';
  if (diffDias < 7) return `há ${diffDias} dias`;

  return DATA.format(d);
}

const ROTULOS_STATUS = {
  RASCUNHO: 'Rascunho',
  AGENDADA: 'Agendada',
  PREPARANDO: 'Preparando',
  EM_CONTAGEM: 'Em contagem',
  CONTAGEM_FINALIZADA: 'Contagem finalizada',
  EM_RECONTAGEM: 'Em recontagem',
  EM_ANALISE: 'Em análise',
  AGUARDANDO_JUSTIFICATIVA: 'Aguardando justificativa',
  AGUARDANDO_APROVACAO: 'Aguardando aprovação',
  FINALIZADA: 'Finalizada',
  CANCELADA: 'Cancelada',
};

export function rotuloStatus(status) {
  return ROTULOS_STATUS[status] ?? status;
}

/**
 * Grupo visual do status, para escolher a cor do selo.
 *
 * A distinção que importa pra quem varre a lista de auditorias não é só
 * "em que etapa está", é "isto está esperando uma decisão minha ou de um
 * gestor?". CONTAGEM_FINALIZADA (decidir aceitar apuração ou recontar) e
 * EM_ANALISE (tratar divergências) são tão "aguardando alguém" quanto
 * AGUARDANDO_JUSTIFICATIVA/AGUARDANDO_APROVACAO — agrupar as quatro em
 * 'atencao' faz a cor do selo já dizer "isto precisa de você", em vez de se
 * confundir com RASCUNHO/AGENDADA/PREPARANDO, que ainda não têm nada a
 * revisar.
 */
export function grupoStatus(status) {
  if (status === 'FINALIZADA') return 'ok';
  if (status === 'CANCELADA') return 'neutro';
  if (['EM_CONTAGEM', 'EM_RECONTAGEM'].includes(status)) return 'ativo';
  if ([
    'CONTAGEM_FINALIZADA', 'EM_ANALISE', 'AGUARDANDO_JUSTIFICATIVA', 'AGUARDANDO_APROVACAO',
  ].includes(status)) return 'atencao';
  return 'info';
}

export function cnpj(valor, { vazio = '—' } = {}) {
  if (!valor) return vazio;
  const digitos = String(valor).replace(/\D/g, '');
  if (digitos.length !== 14) return valor;
  return digitos.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

const ROTULOS_TIPO = {
  GERAL: 'Geral',
  PARCIAL: 'Parcial',
  CICLICA: 'Cíclica',
  DIRIGIDA: 'Dirigida',
};

export function rotuloTipo(tipo) {
  return ROTULOS_TIPO[tipo] ?? tipo;
}

const ROTULOS_SITUACAO = {
  AGENDADA: 'Agendada',
  EM_ANDAMENTO: 'Em andamento',
  ATRASADA: 'Atrasada',
  CONCLUIDA: 'Concluída',
  CANCELADA: 'Cancelada',
};

/** Situação da Agenda de Auditorias (RN-42) — leitura derivada, não `status`. */
export function rotuloSituacao(situacao) {
  return ROTULOS_SITUACAO[situacao] ?? situacao;
}

/**
 * Grupo visual da situação da Agenda — mesmo vocabulário de selo que
 * `grupoStatus` já usa (`.selo--ok/erro/atencao/info/ativo/neutro`), aplicado
 * à leitura derivada da Agenda em vez do `status` bruto da auditoria.
 */
export function grupoSituacao(situacao) {
  if (situacao === 'CONCLUIDA') return 'ok';
  if (situacao === 'CANCELADA') return 'neutro';
  if (situacao === 'EM_ANDAMENTO') return 'ativo';
  if (situacao === 'ATRASADA') return 'erro';
  return 'info'; // AGENDADA
}

/** 'HH:MM:SS' ou 'HH:MM' vindos da API → 'HH:MM'. */
export function hora(valor, { vazio = '—' } = {}) {
  if (!valor) return vazio;
  return String(valor).slice(0, 5);
}

/**
 * Faixa de horário de uma auditoria agendada — os três formatos que a Agenda
 * e o detalhe da auditoria precisam mostrar, sem o chamador ter de decidir
 * qual dos dois campos existe.
 */
export function faixaHorario(inicio, fim) {
  if (inicio && fim) return `${hora(inicio)}–${hora(fim)}`;
  if (inicio) return hora(inicio);
  if (fim) return hora(fim);
  return 'Sem horário';
}

export default {
  moeda, moedaCompacta, numero, inteiro, percentual, data, dataHora, relativo,
  rotuloStatus, grupoStatus, rotuloTipo, rotuloSituacao, grupoSituacao, hora, faixaHorario, cnpj,
};

/** "1,5 MB" — tamanho de arquivo legível (fotos das pendências de contagem). */
export function tamanhoLegivel(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const unidades = ['KB', 'MB', 'GB'];
  let valor = bytes / 1024;
  let indice = 0;
  while (valor >= 1024 && indice < unidades.length - 1) {
    valor /= 1024;
    indice += 1;
  }
  return `${valor.toFixed(1).replace('.', ',')} ${unidades[indice]}`;
}
