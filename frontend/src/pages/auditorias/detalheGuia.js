import { icone } from '../../components/ui/icones.js';
import { el } from '../../utils/dom.js';
import sessao from '../../services/sessao.js';

/**
 * Guia de próximos passos da auditoria (tela de detalhe): o caminho que o
 * Administrador / Gestor de Auditoria percorre do rascunho ao encerramento,
 * com o passo atual em destaque.
 *
 * "Feito" é sempre derivado do estado real da auditoria — exceto as áreas,
 * que não têm um "terminei" natural (dá para cadastrar quantas quiser): ali o
 * sinal é o botão "Áreas prontas", guardado neste navegador.
 */

const PREPARACAO = ['RASCUNHO', 'AGENDADA', 'PREPARANDO'];
const CONTAGEM = ['EM_CONTAGEM', 'EM_RECONTAGEM'];
const ANALISE = ['CONTAGEM_FINALIZADA'];
const ENCERRAMENTO = ['EM_ANALISE', 'AGUARDANDO_JUSTIFICATIVA', 'AGUARDANDO_APROVACAO'];
const ORDEM_FASE = [PREPARACAO, CONTAGEM, ANALISE, ENCERRAMENTO];

const faseDe = (status) => ORDEM_FASE.findIndex((f) => f.includes(status));

function lerChave(chave) {
  try { return JSON.parse(localStorage.getItem(chave) ?? 'null'); } catch { return null; }
}
function gravarChave(chave, valor) {
  try { localStorage.setItem(chave, JSON.stringify(valor)); } catch { /* sem storage: só não lembra */ }
}

const chaveAreas = (id) => `sl-guia-areas-${id}`;

export function marcarAreasProntas(auditoriaId) {
  gravarChave(chaveAreas(auditoriaId), true);
}

export function areasJaProntas(auditoriaId) {
  return Boolean(lerChave(chaveAreas(auditoriaId)));
}

/** Quem conduz a auditoria: o guia é para ele, não para o auditor em campo. */
export function conduzAuditoria() {
  return ['auditoria.editar', 'auditoria.equipe', 'auditoria.importar', 'auditoria.iniciar']
    .some((p) => sessao.pode(p));
}

/**
 * @param {object} a  auditoria (GET /auditorias/:id)
 * @param {Record<string, Function>} acoes  o que cada passo executa ao clicar
 * @returns {{ chave, titulo, explicacao, feito, rotuloAcao, executar }[]}
 */
export function passosDaAuditoria(a, acoes) {
  const fase = faseDe(a.status);
  const preparando = fase === 0;
  const temAuditor = a.participantes.some((p) => p.ativo && p.papel === 'AUDITOR');
  const areasCustom = a.areas.filter((x) => !x.padrao).length;
  const areasProntas = Boolean(lerChave(chaveAreas(a.id))) || !preparando;

  const passos = [
    {
      chave: 'areas',
      titulo: 'Definir as áreas de contagem',
      explicacao: a.usa_areas
        ? `Cadastre as áreas da loja que serão contadas (depósito, vitrine, erp…). `
          + `${areasCustom ? `Já há ${areasCustom} área(s). ` : ''}Quando terminar, clique em "Áreas prontas".`
        : 'Esta auditoria conta a loja inteira de uma vez. Se a contagem for por área '
          + '(depósito, vitrine, erp…), ative a divisão e cadastre as áreas; senão, siga sem áreas.',
      feito: areasProntas,
      permissao: 'auditoria.editar',
      rotuloAcao: a.usa_areas ? 'Adicionar área' : 'Dividir em áreas',
      executar: a.usa_areas ? acoes.adicionarArea : acoes.dividirEmAreas,
      acaoSecundaria: a.usa_areas
        ? (areasCustom ? { rotulo: 'Áreas prontas', executar: acoes.areasProntas } : null)
        : { rotulo: 'Contar a loja inteira', executar: acoes.areasProntas },
    },
    {
      chave: 'equipe',
      titulo: 'Montar a equipe',
      explicacao: 'Inclua quem vai contar a loja (pode ser você) e, se quiser, o responsável da loja. '
        + 'Sem ao menos uma pessoa que conte a auditoria não pode ser agendada nem iniciada.',
      feito: temAuditor || !preparando,
      permissao: 'auditoria.equipe',
      rotuloAcao: 'Gerenciar equipe',
      executar: acoes.gerenciarEquipe,
      acaoSecundaria: !temAuditor && preparando && sessao.pode('auditoria.contar') && acoes.incluirMeNaContagem
        ? { rotulo: 'Eu conto', executar: acoes.incluirMeNaContagem } : null,
    },
    {
      chave: 'agendar',
      titulo: 'Agendar a auditoria',
      explicacao: 'Confirme a data e o horário e agende: a auditoria passa a aparecer na Agenda '
        + 'e a equipe é avisada.',
      feito: a.status !== 'RASCUNHO',
      permissao: 'auditoria.editar',
      rotuloAcao: 'Agendar',
      executar: acoes.agendar,
    },
    {
      chave: 'saldo',
      titulo: 'Importar o saldo de estoque',
      explicacao: 'Importe a planilha com o saldo do sistema da loja, antes de iniciar. É contra esse saldo '
        + 'que a contagem física vai ser comparada.',
      feito: Boolean(a.snapshot) || !preparando,
      permissao: 'auditoria.importar',
      rotuloAcao: 'Importar saldo',
      executar: acoes.importarSaldo,
    },
    {
      chave: 'iniciar',
      titulo: 'Iniciar a contagem',
      explicacao: 'Com equipe e saldo prontos, inicie: o saldo é congelado e os auditores já podem bipar.',
      feito: !preparando,
      permissao: 'auditoria.iniciar',
      rotuloAcao: 'Iniciar contagem',
      executar: acoes.iniciar,
    },
    {
      chave: 'contagem',
      titulo: 'Acompanhar e finalizar a contagem',
      explicacao: 'Acompanhe o andamento da equipe. Quando todos terminarem, finalize a contagem '
        + 'para apurar as divergências.',
      feito: fase > 1,
      permissao: 'auditoria.finalizar_contagem',
      rotuloAcao: 'Finalizar contagem',
      executar: acoes.finalizarContagem,
    },
    {
      chave: 'divergencias',
      titulo: 'Analisar as divergências',
      explicacao: 'Confira o que não bateu com o saldo e reconte o que for preciso antes de finalizar.',
      feito: fase > 2,
      permissao: 'auditoria.analisar',
      rotuloAcao: 'Ver divergências',
      executar: acoes.verDivergencias,
    },
    {
      chave: 'encerramento',
      titulo: 'Finalizar a auditoria',
      explicacao: 'Com a contagem e a recontagem concluídas, finalize: o resultado fica congelado. '
        + 'Não há justificativa da loja nem aprovação (18/11/2026).',
      feito: a.status === 'FINALIZADA',
      permissao: 'auditoria.finalizar',
      rotuloAcao: 'Finalizar auditoria',
      executar: acoes.encerramento,
    },
  ];

  // Setores atribuídos: setores e auditores já nasceram no cadastro, então os
  // passos "áreas" e "equipe" não existem — ajustes ficam no cartão Setores.
  const visiveis = a.setores_atribuidos ? passos.filter((p) => !['areas', 'equipe'].includes(p.chave)) : passos;
  return visiveis.map((p) => ({ ...p, podeFazer: sessao.pode(p.permissao) && typeof p.executar === 'function' }));
}

export function passoAtual(passos) {
  return passos.find((p) => !p.feito) ?? null;
}

/** Card "Próximos passos": trilha vertical com o passo atual em destaque. */
export function renderGuia(passos) {
  const atual = passoAtual(passos);
  const total = passos.length;
  const feitos = passos.filter((p) => p.feito).length;

  return el('section', { class: 'cartao aud-det__card aud-guia' }, [
    el('div', { class: 'aud-det__card-topo' }, [
      el('h2', { class: 'cartao__titulo' }, 'Próximos passos'),
      el('span', { class: 'sub' }, `${feitos} de ${total} concluídos`),
    ]),
    atual ? el('div', { class: 'aud-guia__atual' }, [
      el('span', { class: 'aud-guia__rotulo' }, `Passo ${passos.indexOf(atual) + 1} · agora`),
      el('strong', { class: 'aud-guia__titulo' }, atual.titulo),
      el('p', { class: 'aud-guia__texto' }, atual.explicacao),
      atual.podeFazer || atual.acaoSecundaria ? el('div', { class: 'aud-guia__acoes' }, [
        atual.podeFazer ? el('button', {
          class: 'btn btn--destaque', type: 'button', onclick: () => atual.executar(),
        }, atual.rotuloAcao) : null,
        atual.acaoSecundaria && sessao.pode(atual.permissao) ? el('button', {
          class: 'btn btn--secundario', type: 'button', onclick: () => atual.acaoSecundaria.executar(),
        }, atual.acaoSecundaria.rotulo) : null,
      ]) : null,
    ]) : null,
    el('ol', { class: 'aud-guia__lista' }, passos.map((p, i) => {
      const estado = p.feito ? 'feito' : p === atual ? 'atual' : 'pendente';
      return el('li', { class: `aud-guia__item aud-guia__item--${estado}`, 'aria-current': estado === 'atual' ? 'step' : null }, [
        el('span', { class: 'aud-guia__marca', 'aria-hidden': 'true' },
          p.feito ? icone('confirmar', { tamanho: 14 }) : String(i + 1)),
        el('span', {}, p.titulo),
      ]);
    })),
  ]);
}

export default { passosDaAuditoria, passoAtual, renderGuia, marcarAreasProntas, conduzAuditoria };
