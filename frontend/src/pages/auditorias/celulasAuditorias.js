import { el } from '../../utils/dom.js';
import { menuBotao } from '../../components/ui/menuBotao.js';
import { data, inteiro, rotuloTipo } from '../../utils/format.js';

/**
 * Células de linha da T09 — mesma composição validada no mockup
 * (`pages/mockups/mockupAuditoriasTabela.js`), adaptadas para o `DataTable`
 * real (colunas via `render(linha)`, não uma `<table>` própria).
 */

/**
 * As 5 etapas do ciclo (Planejamento → Saldo → Contagem → Divergências →
 * Encerramento), derivadas dos 11 status reais de `statusMachine`.
 *
 * A coluna mostra ETAPA DO CICLO, não percentual de itens contados: o
 * progresso real de contagem só existe em `/auditorias/:id/contagem/progresso`
 * (uma requisição por auditoria, protegida por `auditoria.contar` — permissão
 * que a Diretoria não tem). Derivar da etapa custa zero requisição extra e
 * nunca mostra um número que a pessoa não pode ver.
 */
const ETAPAS = ['Planejamento', 'Saldo', 'Contagem', 'Divergências', 'Encerramento'];

const ETAPA_POR_STATUS = Object.freeze({
  RASCUNHO: 1,
  AGENDADA: 1,
  PREPARANDO: 2,
  EM_CONTAGEM: 3,
  EM_RECONTAGEM: 3,
  CONTAGEM_FINALIZADA: 4,
  EM_ANALISE: 4,
  AGUARDANDO_JUSTIFICATIVA: 4,
  AGUARDANDO_APROVACAO: 5,
  FINALIZADA: 5,
  CANCELADA: 0,
});

export function progressoDoCiclo(auditoria) {
  const etapa = ETAPA_POR_STATUS[auditoria.status] ?? 0;
  const concluida = auditoria.status === 'FINALIZADA';
  const cancelada = auditoria.status === 'CANCELADA';

  if (cancelada) {
    return { percentual: 0, rotulo: 'Interrompida', titulo: 'Auditoria cancelada', modificador: 'neutro' };
  }

  return {
    percentual: Math.round((etapa / ETAPAS.length) * 100),
    rotulo: concluida ? 'Ciclo concluído' : `${ETAPAS[etapa - 1]} ${etapa}/${ETAPAS.length}`,
    titulo: concluida
      ? 'Ciclo concluído: todas as cinco etapas'
      : `${ETAPAS[etapa - 1]} — etapa ${etapa} de ${ETAPAS.length}`,
    modificador: concluida ? 'ok' : 'andamento',
  };
}

export function celulaProgresso(auditoria) {
  const p = progressoDoCiclo(auditoria);
  return el('div', { class: 'aud-progresso' }, [
    el('div', { class: 'barra-progresso', role: 'presentation' }, [
      el('span', { class: 'barra-progresso__trilha' }, [
        el('span', {
          class: `barra-progresso__preenchimento aud-preenchimento--${p.modificador}`,
          style: { width: `${p.percentual}%` },
        }),
      ]),
      el('span', { class: 'barra-progresso__valor aud-progresso__valor' }, `${p.percentual}%`),
    ]),
    el('span', { class: 'sub aud-progresso__etapa', title: p.titulo }, p.rotulo),
  ]);
}

/**
 * Risco por linha — não é campo da API (`criticidade` só existe como filtro
 * no backend, nunca no payload da listagem, e não há score de risco por
 * auditoria). Derivado de `conformidade` (acuracidade de SKU), que a listagem
 * REALMENTE devolve, com a mesma régua 98/90 usada no resto do sistema
 * (`faixa()` em `pages/central/comuns.js`). Aproximação declarada: se a T09
 * precisar do risco de verdade, é uma decisão de backend à parte.
 */
export function riscoDerivado(auditoria) {
  const conformidade = auditoria.conformidade;
  if (conformidade === null || conformidade === undefined) return null;
  if (conformidade >= 98) return { rotulo: 'Baixa', grupo: 'baixa' };
  if (conformidade >= 90) return { rotulo: 'Média', grupo: 'media' };
  if (conformidade >= 85) return { rotulo: 'Alta', grupo: 'alta' };
  return { rotulo: 'Crítica', grupo: 'critica' };
}

export function celulaRisco(auditoria) {
  const risco = riscoDerivado(auditoria);
  if (!risco) {
    return el('span', { class: 'aud-vazio', title: 'Sem apuração de divergência ainda' }, '—');
  }
  return el('span', { class: `aud-risco aud-risco--${risco.grupo}` }, risco.rotulo);
}

export function celulaNumero(auditoria, aoNavegar) {
  return el('div', { class: 'aud-numero' }, [
    el('button', {
      class: 'aud-numero__link mono',
      type: 'button',
      onclick: (evento) => {
        evento.stopPropagation();
        aoNavegar(`/auditorias/${auditoria.id}`);
      },
    }, auditoria.numero),
    // RN-33: auditoria reaberta nunca volta a parecer uma finalização comum.
    auditoria.reaberta
      ? el('span', { class: 'aud-selo-reaberta', title: 'Auditoria reaberta após encerramento' }, 'Reaberta')
      : null,
  ]);
}

export function celulaLoja(auditoria) {
  const loja = auditoria.loja;
  return el('div', { class: 'aud-loja' }, [
    el('strong', { class: 'aud-loja__nome', title: loja.nome_loja }, loja.nome_loja),
    el('span', { class: 'sub aud-loja__meta' },
      [loja.codigo_loja, loja.regional?.nome].filter(Boolean).join(' · ')),
  ]);
}

export function celulaTipo(auditoria) {
  const categorias = auditoria.categorias?.length ? auditoria.categorias.join(', ') : null;
  return el('div', { class: 'aud-tipo' }, [
    el('span', {}, rotuloTipo(auditoria.tipo)),
    categorias ? el('span', { class: 'sub aud-tipo__categoria', title: categorias }, categorias) : null,
  ]);
}

/** Responsável = quem abriu a auditoria (gestor ou usuário); abaixo, o auditor da equipe. */
export function celulaResponsavel(auditoria) {
  if (!auditoria.criador) {
    return el('span', { class: 'aud-vazio', title: 'Quem abriu a auditoria não está registrado' }, '—');
  }
  const extras = auditoria.total_participantes - 1;
  return el('div', { class: 'aud-resp' }, [
    el('span', { class: 'aud-resp__nome', title: auditoria.criador.nome }, auditoria.criador.nome),
    auditoria.auditor
      ? el('span', { class: 'sub', title: 'Auditor da equipe' },
        `Auditor: ${auditoria.auditor.nome}${extras > 0 ? ` +${inteiro(extras)}` : ''}`)
      : null,
  ]);
}

export function celulaData(auditoria) {
  return el('span', { class: 'aud-data' }, data(auditoria.data_prevista));
}

/** Menu de ações `⋯` — nunca vários botões soltos na linha. `menuBotao` já
 * resolve teclado, clique fora e reposicionamento fora de `overflow:hidden`. */
export function celulaAcoes(auditoria, { aoNavegar, permissoes }) {
  const itens = [
    { rotulo: 'Ver detalhes', executar: () => aoNavegar(`/auditorias/${auditoria.id}`) },
  ];

  if (permissoes.podeEditar && ['RASCUNHO', 'AGENDADA'].includes(auditoria.status)) {
    itens.push({ rotulo: 'Editar', executar: () => aoNavegar(`/auditorias/${auditoria.id}`) });
  }
  if (permissoes.podeEquipe) {
    itens.push({ rotulo: 'Gerenciar equipe', executar: () => aoNavegar(`/auditorias/${auditoria.id}`) });
  }
  if (permissoes.podeVerResultado && auditoria.conformidade !== null) {
    itens.push({
      rotulo: 'Ver divergências',
      executar: () => aoNavegar(`/auditorias/${auditoria.id}/divergencias`),
    });
  }

  const { elemento } = menuBotao({ rotulo: 'Ações', nomeIcone: 'maisOpcoes', itens });
  elemento.classList.add('aud-acoes');
  // A linha do `DataTable` é clicável (navega ao detalhe); sem parar a
  // propagação, abrir o menu dispararia essa navegação antes de o menu
  // aparecer.
  elemento.addEventListener('click', (evento) => evento.stopPropagation());
  elemento.addEventListener('keydown', (evento) => {
    if (evento.key === 'Enter' || evento.key === ' ') evento.stopPropagation();
  });
  elemento.querySelector('summary')?.setAttribute(
    'aria-label', `Ações da auditoria ${auditoria.numero}`,
  );
  return elemento;
}

export default {
  celulaNumero, celulaLoja, celulaTipo, celulaData, celulaResponsavel,
  celulaProgresso, celulaRisco, celulaAcoes, progressoDoCiclo, riscoDerivado,
};
