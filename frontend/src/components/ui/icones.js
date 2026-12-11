import { svgEl } from '../charts/svgUtil.js';
import { el } from '../../utils/dom.js';

/**
 * Vocabulário único de ícones do sistema.
 *
 * Duas regras governam este arquivo:
 *
 * 1. **Semântico ≠ ação.** Um ícone ou representa uma ENTIDADE/módulo
 *    (usuário, loja, produto, auditoria, relatório) ou representa uma AÇÃO
 *    que a pessoa executa (editar, excluir, enviar, fechar). Nunca os dois.
 *    Lápis não significa "usuário"; lixeira não significa "estoque". Os dois
 *    grupos estão separados abaixo justamente para essa escolha ficar
 *    consciente na hora de usar.
 *
 * 2. **Um estilo só.** Todos são SVG de traço, 24×24, `stroke-width: 2`,
 *    pontas arredondadas, cor herdada por `currentColor` — o mesmo desenho
 *    que o olho da senha e a câmera da contagem já usavam. Emoji colorido
 *    (📄 📎 ⚠) foi removido: quebrava o monocromático e mudava de desenho
 *    conforme o sistema operacional.
 *
 * Não há biblioteca de ícones no projeto (o frontend não tem dependência
 * nenhuma, de propósito). Os traçados abaixo seguem o desenho do Feather
 * (MIT), embutidos aqui para não introduzir um pacote inteiro por ~30 ícones.
 */

// --- traçados: SEMÂNTICOS (o que a coisa É) ---------------------------------
const SEMANTICOS = {
  // módulos / navegação
  painel: [['rect', { x: 3, y: 3, width: 7, height: 7 }], ['rect', { x: 14, y: 3, width: 7, height: 7 }],
    ['rect', { x: 14, y: 14, width: 7, height: 7 }], ['rect', { x: 3, y: 14, width: 7, height: 7 }]],
  indicadores: [['path', { d: 'M21.21 15.89A10 10 0 1 1 8 2.83' }], ['path', { d: 'M22 12A10 10 0 0 0 12 2v10z' }]],
  /**
   * Central de Auditoria — alvo com mira. Diz "o ponto para onde olhar
   * primeiro", que é o que a tela faz: prioriza.
   *
   * Deliberadamente distinto dos dois vizinhos: `painel` é a grade de quatro
   * (o Início genérico) e `indicadores` é o anel de participação (o painel
   * executivo). Três telas próximas, três desenhos que não se confundem —
   * mesma disciplina de `historico` vs. `desfazer`.
   */
  central: [['circle', { cx: 12, cy: 12, r: 9 }], ['circle', { cx: 12, cy: 12, r: 3.5 }],
    ['line', { x1: 12, y1: 1.5, x2: 12, y2: 5 }], ['line', { x1: 12, y1: 19, x2: 12, y2: 22.5 }],
    ['line', { x1: 1.5, y1: 12, x2: 5, y2: 12 }], ['line', { x1: 19, y1: 12, x2: 22.5, y2: 12 }]],
  auditoria: [['path', { d: 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2' }],
    ['rect', { x: 8, y: 2, width: 8, height: 4, rx: 1 }], ['polyline', { points: '9 14 11 16 15 12' }]],
  /**
   * "Prioridades de hoje" — bandeira fincada. Diz "o ponto onde é preciso
   * agir", que é o que a tela É: uma fila de trabalho.
   *
   * Deliberadamente distinto dos três vizinhos com que poderia se confundir:
   * `central` é o alvo com mira (o painel para onde olhar), `alerta` é o
   * triângulo (o achado, a não conformidade) e `notificacao` é o sino (o
   * aviso que chega). Bandeira não é nem painel, nem achado, nem aviso — é
   * tarefa assumida. Mesma disciplina de `historico` vs. `desfazer`.
   */
  prioridades: [['line', { x1: 5, y1: 22, x2: 5, y2: 2 }],
    ['path', { d: 'M5 3h11l-2.5 4L16 11H5z' }]],
  loja: [['path', { d: 'M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z' }],
    ['line', { x1: 3, y1: 6, x2: 21, y2: 6 }], ['path', { d: 'M16 10a4 4 0 0 1-8 0' }]],
  produto: [['line', { x1: 16.5, y1: 9.4, x2: 7.5, y2: 4.21 }],
    ['path', { d: 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z' }],
    ['polyline', { points: '3.27 6.96 12 12.01 20.73 6.96' }], ['line', { x1: 12, y1: 22.08, x2: 12, y2: 12 }]],
  usuarios: [['path', { d: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2' }], ['circle', { cx: 9, cy: 7, r: 4 }],
    ['path', { d: 'M23 21v-2a4 4 0 0 0-3-3.87' }], ['path', { d: 'M16 3.13a4 4 0 0 1 0 7.75' }]],
  usuario: [['path', { d: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2' }], ['circle', { cx: 12, cy: 7, r: 4 }]],
  configuracoes: [['circle', { cx: 12, cy: 12, r: 3 }],
    ['path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z' }]],

  // conteúdo / campos
  relatorio: [['path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' }],
    ['polyline', { points: '14 2 14 8 20 8' }], ['line', { x1: 16, y1: 13, x2: 8, y2: 13 }],
    ['line', { x1: 16, y1: 17, x2: 8, y2: 17 }], ['polyline', { points: '10 9 9 9 8 9' }]],
  arquivo: [['path', { d: 'M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z' }],
    ['polyline', { points: '13 2 13 9 20 9' }]],
  anexo: [['path', { d: 'M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48' }]],
  email: [['path', { d: 'M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z' }],
    ['polyline', { points: '22,6 12,13 2,6' }]],
  senha: [['rect', { x: 3, y: 11, width: 18, height: 11, rx: 2 }], ['path', { d: 'M7 11V7a5 5 0 0 1 10 0v4' }]],
  data: [['rect', { x: 3, y: 4, width: 18, height: 18, rx: 2 }], ['line', { x1: 16, y1: 2, x2: 16, y2: 6 }],
    ['line', { x1: 8, y1: 2, x2: 8, y2: 6 }], ['line', { x1: 3, y1: 10, x2: 21, y2: 10 }]],
  categoria: [['path', { d: 'M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z' }],
    ['line', { x1: 7, y1: 7, x2: 7.01, y2: 7 }]],
  notificacao: [['path', { d: 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9' }],
    ['path', { d: 'M13.73 21a2 2 0 0 1-3.46 0' }]],
  /**
   * Trilha de auditoria do sistema. Relógio com a seta de voltar no tempo:
   * é HISTÓRICO — o que já aconteceu — não uma coisa que se faz.
   *
   * Cuidado deliberado com dois vizinhos: `desfazer` (ACOES) usa a mesma
   * seta anti-horária SEM relógio, e significa reverter; `data` é o
   * calendário, e significa quando algo vai acontecer. Aqui os ponteiros
   * dentro do círculo são o que separa "histórico" de "reverter".
   */
  historico: [['path', { d: 'M3 3v5h5' }],
    ['path', { d: 'M3.05 13A9 9 0 1 0 6 5.3L3 8' }],
    ['polyline', { points: '12 7 12 12 15 14' }]],

  // estados
  vazio: [['polyline', { points: '22 12 16 12 14 15 10 15 8 12 2 12' }],
    ['path', { d: 'M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z' }]],
  alerta: [['path', { d: 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z' }],
    ['line', { x1: 12, y1: 9, x2: 12, y2: 13 }], ['line', { x1: 12, y1: 17, x2: 12.01, y2: 17 }]],
  subindo: [['polyline', { points: '23 6 13.5 15.5 8.5 10.5 1 18' }], ['polyline', { points: '17 6 23 6 23 12' }]],
  descendo: [['polyline', { points: '23 18 13.5 8.5 8.5 13.5 1 6' }], ['polyline', { points: '17 18 23 18 23 12' }]],
  estavel: [['line', { x1: 5, y1: 12, x2: 19, y2: 12 }]],
  // Velocímetro — desempenho/jornada do auditor. Deliberadamente diferente
  // do anel de `indicadores` (que é o painel executivo de rede): aqui o que
  // o ícone precisa dizer é "o seu ritmo de trabalho", não "o painel da
  // empresa". Mesma lógica de `historico` vs. `desfazer`: dois conceitos
  // próximos, dois traçados que não se confundem.
  desempenho: [['path', { d: 'M4 16a8 8 0 0 1 16 0' }],
    ['line', { x1: 12, y1: 16, x2: 16, y2: 11 }], ['circle', { cx: 12, cy: 16, r: 1 }]],
};

// --- traçados: AÇÕES (o que a pessoa FAZ) -----------------------------------
const ACOES = {
  adicionar: [['line', { x1: 12, y1: 5, x2: 12, y2: 19 }], ['line', { x1: 5, y1: 12, x2: 19, y2: 12 }]],
  editar: [['path', { d: 'M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z' }]],
  excluir: [['polyline', { points: '3 6 5 6 21 6' }],
    ['path', { d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' }],
    ['line', { x1: 10, y1: 11, x2: 10, y2: 17 }], ['line', { x1: 14, y1: 11, x2: 14, y2: 17 }]],
  visualizar: [['path', { d: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z' }], ['circle', { cx: 12, cy: 12, r: 3 }]],
  ocultar: [['path', { d: 'M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a20.3 20.3 0 0 1 5.06-6.06M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 11 8 11 8a20.3 20.3 0 0 1-2.16 3.19M14.12 14.12a3 3 0 1 1-4.24-4.24' }],
    ['line', { x1: 1, y1: 1, x2: 23, y2: 23 }]],
  buscar: [['circle', { cx: 11, cy: 11, r: 8 }], ['line', { x1: 21, y1: 21, x2: 16.65, y2: 16.65 }]],
  filtrar: [['polygon', { points: '22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3' }]],
  enviar: [['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }], ['polyline', { points: '17 8 12 3 7 8' }],
    ['line', { x1: 12, y1: 3, x2: 12, y2: 15 }]],
  baixar: [['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }], ['polyline', { points: '7 10 12 15 17 10' }],
    ['line', { x1: 12, y1: 15, x2: 12, y2: 3 }]],
  voltar: [['line', { x1: 19, y1: 12, x2: 5, y2: 12 }], ['polyline', { points: '12 19 5 12 12 5' }]],
  avancar: [['line', { x1: 5, y1: 12, x2: 19, y2: 12 }], ['polyline', { points: '12 5 19 12 12 19' }]],
  fechar: [['line', { x1: 18, y1: 6, x2: 6, y2: 18 }], ['line', { x1: 6, y1: 6, x2: 18, y2: 18 }]],
  // Mais ações de uma linha (menu de três pontos).
  opcoes: [['circle', { cx: 12, cy: 5, r: 1.5 }], ['circle', { cx: 12, cy: 12, r: 1.5 }],
    ['circle', { cx: 12, cy: 19, r: 1.5 }]],
  // Abrir o menu lateral (drawer) em tela estreita.
  menu: [['line', { x1: 3, y1: 6, x2: 21, y2: 6 }], ['line', { x1: 3, y1: 12, x2: 21, y2: 12 }],
    ['line', { x1: 3, y1: 18, x2: 21, y2: 18 }]],
  // "Entrar" num grupo do menu / próximo nível — chevron, não a seta cheia
  // de `avancar` (que é passo de fluxo).
  entrar: [['polyline', { points: '9 18 15 12 9 6' }]],
  confirmar: [['polyline', { points: '20 6 9 17 4 12' }]],
  atualizar: [['polyline', { points: '23 4 23 10 17 10' }], ['polyline', { points: '1 20 1 14 7 14' }],
    ['path', { d: 'M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15' }]],
  desfazer: [['polyline', { points: '1 4 1 10 7 10' }], ['path', { d: 'M3.51 15a9 9 0 1 0 2.13-9.36L1 10' }]],
  imprimir: [['polyline', { points: '6 9 6 2 18 2 18 9' }],
    ['path', { d: 'M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2' }],
    ['rect', { x: 6, y: 14, width: 12, height: 8 }]],
  copiar: [['rect', { x: 9, y: 9, width: 13, height: 13, rx: 2 }],
    ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }]],
  maisOpcoes: [['circle', { cx: 12, cy: 5, r: 1 }], ['circle', { cx: 12, cy: 12, r: 1 }], ['circle', { cx: 12, cy: 19, r: 1 }]],
  sair: [['path', { d: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4' }], ['polyline', { points: '16 17 21 12 16 7' }],
    ['line', { x1: 21, y1: 12, x2: 9, y2: 12 }]],
  camera: [['path', { d: 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z' }],
    ['circle', { cx: 12, cy: 13, r: 4 }]],
  lanterna: [['polygon', { points: '13 2 3 14 12 14 11 22 21 10 12 10 13 2' }]],
  // Som da contagem (liga/desliga todos os bipes) — `services/som.js`.
  som: [['polygon', { points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5' }],
    ['path', { d: 'M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07' }]],
  mudo: [['polygon', { points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5' }],
    ['line', { x1: 23, y1: 9, x2: 17, y2: 15 }], ['line', { x1: 17, y1: 9, x2: 23, y2: 15 }]],
  teclado: [['rect', { x: 2, y: 6, width: 20, height: 12, rx: 2 }], ['line', { x1: 6, y1: 10, x2: 6.01, y2: 10 }],
    ['line', { x1: 10, y1: 10, x2: 10.01, y2: 10 }], ['line', { x1: 14, y1: 10, x2: 14.01, y2: 10 }],
    ['line', { x1: 18, y1: 10, x2: 18.01, y2: 10 }], ['line', { x1: 8, y1: 14, x2: 16, y2: 14 }]],
};

const TRACADOS = { ...SEMANTICOS, ...ACOES };

export const NOMES_SEMANTICOS = Object.keys(SEMANTICOS);
export const NOMES_ACOES = Object.keys(ACOES);

/**
 * Devolve o SVG do ícone.
 *
 * Decorativo por padrão (`aria-hidden`): quem descreve o elemento é o texto
 * ao lado ou o `aria-label` do botão que o contém — nunca o ícone. Só passa
 * `rotulo` quando o ícone é a ÚNICA coisa que carrega o significado e não há
 * botão em volta para nomear.
 */
export function icone(nome, { tamanho = 20, rotulo = null, classe = null } = {}) {
  const partes = TRACADOS[nome];
  if (!partes) throw new Error(`Ícone desconhecido: ${nome}`);

  const svg = svgEl('svg', {
    viewBox: '0 0 24 24',
    width: tamanho,
    height: tamanho,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 2,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    class: ['icone', classe].filter(Boolean).join(' '),
    // Sem rótulo o ícone é decoração: o leitor de tela pula e lê o texto real.
    ...(rotulo ? { role: 'img', 'aria-label': rotulo } : { 'aria-hidden': 'true', focusable: 'false' }),
  });

  for (const [tag, atributos] of partes) svg.append(svgEl(tag, atributos));
  return svg;
}

/**
 * Botão que mostra só o ícone.
 *
 * Existe para que "botão sem texto" nunca saia sem nome acessível: `rotulo`
 * é obrigatório e vira `aria-label` (leitor de tela) e `title` (tooltip do
 * mouse) de uma vez. O alvo de clique sai em `--toque-min` pela classe
 * `.btn-icone`, não do tamanho do desenho.
 *
 * O rótulo deve dizer o objeto, não só o verbo: "Excluir usuário", não
 * "Excluir" — é o que o leitor de tela anuncia fora de contexto.
 */
export function botaoIcone({
  nome, rotulo, onclick, classe = null, variante = null, pressionado = null, tipo = 'button', ...resto
}) {
  if (!rotulo) throw new Error(`botaoIcone("${nome}") exige rotulo — botão sem texto precisa de nome acessível.`);

  return el('button', {
    type: tipo,
    class: ['btn-icone', variante ? `btn-icone--${variante}` : null, classe].filter(Boolean).join(' '),
    'aria-label': rotulo,
    title: rotulo,
    ...(pressionado === null ? {} : { 'aria-pressed': String(pressionado) }),
    ...(onclick ? { onclick } : {}),
    ...resto,
  }, icone(nome));
}

export default { icone, botaoIcone, NOMES_SEMANTICOS, NOMES_ACOES };
