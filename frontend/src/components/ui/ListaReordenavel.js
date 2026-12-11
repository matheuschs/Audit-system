import { el, limpar } from '../../utils/dom.js';
import { icone } from './icones.js';

/**
 * Lista reordenável por arraste (mouse/touch) com fallback de teclado.
 *
 * Drag-and-drop sozinho exclui quem usa teclado ou leitor de tela — os
 * botões "mover para cima/baixo" não são um extra, são o caminho principal
 * para esse público, e o único caminho em qualquer tela sem ponteiro fino
 * (mobile é onde a Contagem por Setores é mais usada). As setas reaproveitam
 * os traçados de ação `voltar`/`avancar` (navegação), rotacionados por CSS —
 * não os semânticos `subindo`/`descendo` de tendência, que dizem outra coisa.
 *
 * `itens`: array de `{ id, rotulo }` na ordem atual. `aoReordenar(novaOrdem)`
 * recebe o array de `id`s na nova ordem a cada mudança (arraste solto ou
 * clique numa seta) — quem chama decide quando persistir.
 *
 * `aoRenomear(id, novoRotulo)`, se informado, habilita o lápis ao lado das
 * setas: clicar troca o nome por um campo de texto editável na própria
 * linha (Salvar/Cancelar), sem sair da lista. Sem esse callback, o lápis
 * não aparece — renomear é opcional para quem usa o componente.
 */
export function listaReordenavel({ itens, aoReordenar, aoRenomear }) {
  let ordem = [...itens];
  let indiceArrastado = null;
  let indiceEditando = null;

  const lista = el('ol', { class: 'lista-reordenavel', 'aria-label': 'Lista reordenável' });

  function mover(de, para) {
    if (para < 0 || para >= ordem.length || de === para) return;
    const [item] = ordem.splice(de, 1);
    ordem.splice(para, 0, item);
    desenhar();
    aoReordenar(ordem.map((i) => i.id));
  }

  function iniciarEdicao(indice) {
    indiceEditando = indice;
    desenhar();
  }

  function confirmarEdicao(indice, valor) {
    const novoRotulo = valor.trim();
    indiceEditando = null;
    if (!novoRotulo || novoRotulo === ordem[indice].rotulo) {
      desenhar();
      return;
    }
    ordem[indice] = { ...ordem[indice], rotulo: novoRotulo };
    desenhar();
    aoRenomear(ordem[indice].id, novoRotulo);
  }

  function cancelarEdicao() {
    indiceEditando = null;
    desenhar();
  }

  function renderRotulo(item, indice) {
    if (indice === indiceEditando) {
      const campo = el('input', {
        type: 'text',
        class: 'campo lista-reordenavel__campo',
        value: item.rotulo,
        'aria-label': `Nome do setor ${item.rotulo}`,
        onkeydown: (e) => {
          if (e.key === 'Enter') confirmarEdicao(indice, e.target.value);
          if (e.key === 'Escape') cancelarEdicao();
        },
      });
      return el('span', { class: 'lista-reordenavel__rotulo lista-reordenavel__rotulo--editando' }, [
        el('span', { class: 'lista-reordenavel__ordem' }, String(indice + 1)),
        campo,
        el('button', {
          type: 'button',
          class: 'btn btn--primario btn--pequeno',
          'aria-label': 'Salvar nome',
          onclick: () => confirmarEdicao(indice, campo.value),
        }, icone('confirmar', { tamanho: 14 })),
        el('button', {
          type: 'button',
          class: 'btn btn--secundario btn--pequeno',
          'aria-label': 'Cancelar edição',
          onclick: () => cancelarEdicao(),
        }, icone('fechar', { tamanho: 14 })),
      ]);
    }

    return el('span', { class: 'lista-reordenavel__rotulo' }, [
      el('span', { class: 'lista-reordenavel__ordem' }, String(indice + 1)),
      item.rotulo,
    ]);
  }

  function desenhar() {
    limpar(lista);
    ordem.forEach((item, indice) => {
      const emEdicao = indice === indiceEditando;
      const linha = el(
        'li',
        {
          class: 'lista-reordenavel__item',
          draggable: !emEdicao,
          dataset: { indice },
          ondragstart: (e) => {
            indiceArrastado = indice;
            e.dataTransfer.effectAllowed = 'move';
          },
          ondragover: (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          },
          ondrop: (e) => {
            e.preventDefault();
            if (indiceArrastado === null) return;
            mover(indiceArrastado, indice);
            indiceArrastado = null;
          },
          ondragend: () => { indiceArrastado = null; },
        },
        [
          el('span', { class: 'lista-reordenavel__alca', 'aria-hidden': 'true' }, [
            icone('maisOpcoes', { tamanho: 16 }),
          ]),
          renderRotulo(item, indice),
          el('span', { class: 'lista-reordenavel__acoes' }, [
            aoRenomear && !emEdicao
              ? el('button', {
                  type: 'button',
                  class: 'lista-reordenavel__botao',
                  'aria-label': `Renomear ${item.rotulo}`,
                  onclick: () => iniciarEdicao(indice),
                }, icone('editar', { tamanho: 16 }))
              : null,
            el('button', {
              type: 'button',
              class: 'lista-reordenavel__botao',
              'aria-label': `Mover ${item.rotulo} para cima`,
              disabled: indice === 0 || emEdicao,
              onclick: () => mover(indice, indice - 1),
            }, icone('voltar', { tamanho: 16, classe: 'lista-reordenavel__seta--cima' })),
            el('button', {
              type: 'button',
              class: 'lista-reordenavel__botao',
              'aria-label': `Mover ${item.rotulo} para baixo`,
              disabled: indice === ordem.length - 1 || emEdicao,
              onclick: () => mover(indice, indice + 1),
            }, icone('voltar', { tamanho: 16, classe: 'lista-reordenavel__seta--baixo' })),
          ]),
        ],
      );
      lista.append(linha);
      if (emEdicao) linha.querySelector('.lista-reordenavel__campo')?.focus();
    });
  }

  desenhar();
  return lista;
}

export default listaReordenavel;
