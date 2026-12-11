import { abrirModal } from '../ui/Modal.js';
import { el } from '../../utils/dom.js';
import { dataHora } from '../../utils/format.js';
import { ROTULO_ESTADO, estadoDaRecusada, rotuloSeloRecusadas } from '../../services/offline/politicaRecusadas.js';

/**
 * Selo discreto "N leituras recusadas" da tela do auditor. Só existe quando há
 * ao menos uma (quem chama decide se o monta); não resolve nada, só mostra.
 */
export function criarSeloRecusadas(aoClicar) {
  const selo = el('button', {
    type: 'button', class: 'sinc sinc--recusada', hidden: true, onclick: aoClicar,
    'aria-haspopup': 'dialog',
  }, [
    el('span', { class: 'sinc__ponto' }),
    el('span', { class: 'sinc__texto' }),
  ]);
  return {
    elemento: selo,
    atualizar(total) {
      selo.hidden = !total;
      selo.querySelector('.sinc__texto').textContent = rotuloSeloRecusadas(total);
    },
  };
}

/**
 * Lista, para o auditor, as leituras que o servidor recusou neste aparelho e em
 * que pé estão. Quem decide é o gestor; aqui só se vê (RN-70). Sem saldo nem custo.
 */
export function abrirRecusadasDoAparelho(recusadas) {
  const itens = recusadas.map((l) => {
    const estado = estadoDaRecusada(l);
    return el('li', { class: 'recusada-item' }, [
      el('div', { class: 'recusada-item__topo' }, [
        el('strong', { class: 'mono' }, l.codigo_lido),
        el('span', { class: `recusada-estado recusada-estado--${estado}` }, ROTULO_ESTADO[estado]),
      ]),
      el('span', { class: 'sub' }, [
        `Quantidade ${l.quantidade}`,
        l.area_nome ? ` · ${l.area_nome}` : '',
        ` · ${dataHora(l.lido_em)}`,
      ].join('')),
      l.ultimo_erro ? el('span', { class: 'sub' }, `Motivo: ${l.ultimo_erro}`) : null,
    ].filter(Boolean));
  });

  return abrirModal({
    titulo: rotuloSeloRecusadas(recusadas.length)[0].toUpperCase() + rotuloSeloRecusadas(recusadas.length).slice(1),
    descricao: 'O servidor não aceitou estas leituras. Elas ficam guardadas e o gestor decide: vincular a um setor ou descartar. Você não precisa fazer nada.',
    conteudo: el('ul', { class: 'lista-simples recusada-lista' }, itens),
    acoes: [{ rotulo: 'Entendi', classe: 'btn--primario' }],
  });
}

export default { criarSeloRecusadas, abrirRecusadasDoAparelho };
