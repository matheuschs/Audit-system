import { el } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import { grupoStatus, rotuloStatus } from '../../utils/format.js';

/**
 * Trilha de 5 etapas do ciclo da auditoria — reaproveita `.passos`/
 * `.passos__item` de `dados.css` (mesmo stepper que `ImportacaoPage.js` e o
 * wizard da T10 usam), com uma fonte de "passo atual" diferente: aqui não é
 * um índice controlado pela própria página, é DERIVADO do `status` real
 * (mesmo mapeamento client-side de `celulasAuditorias.js#progressoDoCiclo`).
 */

export const ETAPAS = ['Planejamento', 'Saldo', 'Contagem', 'Divergências', 'Encerramento'];

const ETAPA_POR_STATUS = Object.freeze({
  RASCUNHO: 1, AGENDADA: 1,
  PREPARANDO: 2,
  EM_CONTAGEM: 3, EM_RECONTAGEM: 3,
  CONTAGEM_FINALIZADA: 4, EM_ANALISE: 4, AGUARDANDO_JUSTIFICATIVA: 4,
  AGUARDANDO_APROVACAO: 5, FINALIZADA: 5,
  CANCELADA: 0,
});

export function etapaAtual(status) {
  return ETAPA_POR_STATUS[status] ?? 0;
}

export function detalheTrilha(status) {
  const atual = etapaAtual(status);
  const cancelada = status === 'CANCELADA';

  return el('ol', { class: 'passos aud-det__trilha', 'aria-label': 'Etapas do ciclo da auditoria' },
    ETAPAS.map((rotulo, indice) => {
      const n = indice + 1;
      const estado = cancelada ? 'futuro' : n < atual ? 'concluido' : n === atual ? 'atual' : 'futuro';
      return el('li', {
        class: 'passos__item',
        'aria-current': estado === 'atual' ? 'step' : null,
        dataset: { estado },
      }, [
        el('span', { class: 'passos__numero' }, estado === 'concluido' ? '✓' : String(n)),
        rotulo,
      ]);
    }));
}

/**
 * Cabeçalho de status: selo de status + selo "Reaberta" (RN-33). O número e
 * a loja já são exibidos pelo `PaginaAutenticada` via `titulo`/`subtitulo` —
 * isto complementa com o que aquele cabeçalho genérico não mostra.
 */
export function detalheSelosStatus(auditoria) {
  return el('div', { class: 'aud-det__titulo-linha' }, [
    el('span', { class: `selo selo--${grupoStatus(auditoria.status)}` }, rotuloStatus(auditoria.status)),
    auditoria.reaberta
      ? el('span', { class: 'aud-det__selo-reaberta', title: 'Auditoria reaberta após encerramento (RN-33)' },
          [icone('historico', { tamanho: 13 }), ' Reaberta'])
      : null,
  ]);
}

export default { detalheTrilha, detalheSelosStatus, etapaAtual, ETAPAS };
