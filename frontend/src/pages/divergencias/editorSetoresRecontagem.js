import { el } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import { numero } from '../../utils/format.js';
import { rotuloSetor } from '../../utils/setores.js';

/**
 * Editor da recontagem por SETOR: uma linha por setor onde o produto foi encontrado,
 * cada uma com a quantidade achada ali. A quantidade final do SKU é a soma.
 *
 * O ponto de partida é o que já existe: se o produto já foi recontado, as linhas da
 * última edição; senão, o que cada setor bipou na contagem normal. Um setor que a pessoa
 * tira da lista conta como zero (o produto não está mais lá); lista vazia = não encontrado.
 *
 * @param {object}   opcoes
 * @param {{id: string, nome: string, linha?: string|null, rack?: string|null, tipo?: string,
 *          bipado: string, recontado: string|null}[]} opcoes.setores  setores contados (com o
 *          que ESTE produto teve em cada um)
 * @param {Function} [opcoes.aoMudar]  chamado quando as linhas ou quantidades mudam
 */
export function editorSetoresRecontagem({ setores, aoMudar }) {
  const jaRecontado = setores.some((s) => s.recontado !== null && s.recontado !== undefined);
  const inicial = setores
    .map((s) => ({ area_id: s.id, quantidade: Number(jaRecontado ? s.recontado : s.bipado) }))
    .filter((l) => Number.isFinite(l.quantidade) && l.quantidade > 0);

  // O estado vive nas linhas (objetos), e o DOM é redesenhado a partir delas.
  const linhas = inicial.map((l) => ({ ...l, quantidade: String(l.quantidade) }));

  const alerta = el('p', { class: 'campo-erro', role: 'alert', hidden: true });
  const lista = el('div', { class: 'recontagem-setores__lista' });
  const total = el('strong', { class: 'mono' });
  const vazio = el('p', { class: 'sub' },
    'Nenhum setor: o produto será considerado não encontrado (quantidade 0).');
  const botaoAdicionar = el('button', {
    type: 'button', class: 'btn btn--secundario btn--pequeno',
    onclick: () => {
      const livre = setores.find((s) => !linhas.some((l) => l.area_id === s.id));
      if (!livre) return;
      linhas.push({ area_id: livre.id, quantidade: '' });
      desenhar();
      lista.querySelector('.recontagem-setores__linha:last-child input')?.focus();
      aoMudar?.();
    },
  }, '+ Adicionar setor');

  const numeroDe = (texto) => Number(String(texto).replace(',', '.'));
  const somar = () => Math.round(linhas.reduce((t, l) => t + (numeroDe(l.quantidade) || 0), 0) * 10_000) / 10_000;

  function rotuloOpcao(s) {
    const bipado = Number(s.bipado);
    return `${rotuloSetor(s)}${bipado > 0 ? ` (contagem: ${numero(bipado)})` : ''}`;
  }

  function atualizarResumo() {
    total.textContent = `${numero(somar())} un.`;
    vazio.hidden = linhas.length > 0;
    botaoAdicionar.disabled = linhas.length >= setores.length;
  }

  function desenhar() {
    lista.replaceChildren(...linhas.map((linha, indice) => {
      const select = el('select', {
        class: 'campo', 'aria-label': 'Setor onde foi encontrado', required: true,
        onchange: (e) => { linha.area_id = e.target.value; desenhar(); aoMudar?.(); },
      }, [
        linha.area_id ? null : el('option', { value: '' }, 'Selecione o setor'),
        // Só os setores que ainda não estão em outra linha (mais o desta).
        ...setores
          .filter((s) => s.id === linha.area_id || !linhas.some((o) => o !== linha && o.area_id === s.id))
          .map((s) => el('option', { value: s.id }, rotuloOpcao(s))),
      ].filter(Boolean));
      select.value = linha.area_id ?? '';

      const entrada = el('input', {
        class: 'campo recontagem-setores__quantidade', type: 'number', min: '0', step: 'any', inputmode: 'decimal',
        'aria-label': 'Quantidade encontrada neste setor', placeholder: 'Qtd.', value: linha.quantidade,
        oninput: (e) => { linha.quantidade = e.target.value; atualizarResumo(); aoMudar?.(); },
      });

      return el('div', { class: 'recontagem-setores__linha' }, [
        select,
        entrada,
        el('button', {
          type: 'button', class: 'btn btn--secundario btn--pequeno', 'aria-label': `Remover a linha ${indice + 1}`,
          title: 'Remover este setor (conta como zero)',
          onclick: () => { linhas.splice(indice, 1); desenhar(); aoMudar?.(); },
        }, icone('fechar', { tamanho: 16 })),
      ]);
    }));
    atualizarResumo();
  }

  desenhar();

  const elemento = el('div', { class: 'campo-grupo recontagem-setores' }, [
    el('span', { class: 'rotulo' }, 'Onde o produto foi encontrado'),
    el('span', { class: 'campo-dica' },
      'Um dos setores contados na contagem normal. Se achou em mais de um, adicione uma linha para cada setor.'),
    lista,
    vazio,
    el('div', { class: 'recontagem-setores__rodape' }, [
      botaoAdicionar,
      el('span', {}, ['Total encontrado: ', total]),
    ]),
    alerta,
  ]);

  return {
    elemento,
    /** O que vai para a API: [{ area_id, quantidade }]. */
    valor: () => linhas.map((l) => ({ area_id: l.area_id, quantidade: numeroDe(l.quantidade) })),
    total: somar,
    /** Mensagem do primeiro problema, ou null se está tudo certo. Também a mostra no campo. */
    validar: () => {
      let erro = null;
      const usados = new Set();
      for (const l of linhas) {
        const q = numeroDe(l.quantidade);
        if (!l.area_id) erro = 'Selecione o setor em todas as linhas.';
        else if (l.quantidade === '' || !Number.isFinite(q) || q <= 0) erro = 'Informe a quantidade encontrada (maior que zero) em cada setor, ou remova a linha.';
        else if (usados.has(l.area_id)) erro = 'Cada setor aparece uma vez só.';
        if (erro) break;
        usados.add(l.area_id);
      }
      alerta.textContent = erro ?? '';
      alerta.hidden = !erro;
      return erro;
    },
    definirErro: (mensagem) => { alerta.textContent = mensagem ?? ''; alerta.hidden = !mensagem; },
  };
}

export default { editorSetoresRecontagem };
