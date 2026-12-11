import { el } from '../../utils/dom.js';
import { icone } from '../ui/icones.js';

/**
 * T30 — checklist de encerramento.
 *
 * Os únicos 3 códigos que o encerramento confere (`guards.podeFinalizarAuditoria`):
 * CONTAGEM_ABERTA, ITENS_SEM_CONSENSO, LEITURAS_NAO_RESOLVIDAS. Justificativa e
 * aprovação saíram do fluxo em 18/11/2026. Não há "parecer da
 * equipe" nem "documentação completa" — mostrar um requisito que o
 * servidor nunca checou ensinaria uma regra que não existe.
 *
 * Cada pendência é clicável e leva ao módulo que resolve: a contagem ou as
 * divergências.
 */

const ROTA_POR_CODIGO = {
  CONTAGEM_ABERTA: (auditoriaId) => `/auditorias/${auditoriaId}/contagem`,
  LEITURAS_NAO_RESOLVIDAS: (auditoriaId) => `/auditorias/${auditoriaId}/contagem/pendencias`,
  ITENS_SEM_CONSENSO: (auditoriaId) => `/auditorias/${auditoriaId}/divergencias`,
};

const TOTAL_ITENS_REAIS = 3;

export function checklistEncerramento({ auditoriaId, pendencias, aoNavegar }) {
  const lista = pendencias?.pendencias ?? [];
  // "6 de 6" do desenho não existe — os 5 códigos reais são o denominador,
  // e o numerador é quantos NÃO estão pendentes agora.
  const concluidos = TOTAL_ITENS_REAIS - lista.length;
  const percentual = Math.round((concluidos / TOTAL_ITENS_REAIS) * 100);

  const itens = [
    ['CONTAGEM_ABERTA', 'Nenhuma contagem em aberto'],
    ['ITENS_SEM_CONSENSO', 'Itens sem consenso validados manualmente'],
    ['LEITURAS_NAO_RESOLVIDAS', 'Leituras de código não reconhecido tratadas'],
  ].map(([codigo, rotuloOk]) => {
    const pendencia = lista.find((p) => p.codigo === codigo);
    const rota = ROTA_POR_CODIGO[codigo]?.(auditoriaId);

    const conteudo = [
      icone(pendencia ? 'alerta' : 'confirmar', {
        tamanho: 16, classe: 'enc-checklist__icone',
        rotulo: pendencia ? 'Pendente' : 'Concluído',
      }),
      el('span', {}, pendencia ? pendencia.mensagem : rotuloOk),
    ];

    if (pendencia && rota) {
      return el('li', { class: 'enc-checklist__item', dataset: { estado: 'pendente' } }, [
        el('button', {
          class: 'enc-checklist__link', type: 'button',
          onclick: () => aoNavegar(rota),
        }, [...conteudo, icone('avancar', { tamanho: 14, classe: 'enc-checklist__seta' })]),
      ]);
    }

    return el('li', {
      class: 'enc-checklist__item', dataset: { estado: pendencia ? 'pendente' : 'ok' },
    }, conteudo);
  });

  return el('section', { class: 'cartao' }, [
    el('div', { class: 'enc-checklist__cabecalho' }, [
      el('h2', { class: 'cartao__titulo' }, 'Checklist de encerramento'),
      el('span', { class: 'enc-checklist__progresso' },
        `${concluidos} de ${TOTAL_ITENS_REAIS} itens concluídos · ${percentual}%`),
    ]),
    el('ul', { class: 'enc-checklist' }, itens),
  ]);
}

export default { checklistEncerramento };
