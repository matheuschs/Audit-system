import { el } from '../../utils/dom.js';
import { abrirModal } from '../../components/ui/Modal.js';
import { icone } from '../../components/ui/icones.js';
import { mensagemDoErro } from '../../services/erros.js';
import { PERFIS_APROVACAO } from './rotulos.js';

const OPCOES_CONHECIDAS = {
  'aprovacao.etapas': PERFIS_APROVACAO,
  'evidencia.tipos_permitidos': [
    { valor: 'image/jpeg', rotulo: 'JPEG' },
    { valor: 'image/png', rotulo: 'PNG' },
    { valor: 'image/webp', rotulo: 'WEBP' },
    { valor: 'application/pdf', rotulo: 'PDF' },
  ],
};

/**
 * Editor de lista de valores (array de string) como chips removíveis, com um
 * select para adicionar a partir de um domínio fechado conhecido — evita
 * mostrar `["GESTOR"]` como JSON cru para o Administrador.
 */
export function abrirEditorLista({ chave, titulo, valorAtual, aoSalvar }) {
  const opcoes = OPCOES_CONHECIDAS[chave] ?? [];
  const rotuloDe = (valor) => opcoes.find((o) => o.valor === valor)?.rotulo ?? valor;

  let itens = [...(valorAtual ?? [])];
  const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });
  const chipsContainer = el('div', { class: 'chips' });

  const renderChips = () => {
    chipsContainer.replaceChildren(
      ...itens.map((valor, indice) =>
        el('span', { class: 'chip chip--destaque' }, [
          rotuloDe(valor),
          el('button', {
            type: 'button',
            class: 'chip__remover',
            'aria-label': `Remover ${rotuloDe(valor)}`,
            onclick: () => {
              itens = itens.filter((_, i) => i !== indice);
              renderChips();
            },
          }, icone('fechar', { tamanho: 12 })),
        ]),
      ),
    );
  };
  renderChips();

  const disponiveis = () => opcoes.filter((o) => !itens.includes(o.valor));
  const select = el('select', { class: 'campo' });
  const popularSelect = () => {
    select.replaceChildren(
      el('option', { value: '' }, 'Selecione…'),
      ...disponiveis().map((o) => el('option', { value: o.valor }, o.rotulo)),
    );
  };
  popularSelect();

  const botaoAdicionar = el('button', {
    type: 'button',
    class: 'btn btn--secundario',
    onclick: () => {
      if (!select.value) return;
      itens = [...itens, select.value];
      renderChips();
      popularSelect();
    },
  }, [icone('adicionar', { tamanho: 14 }), ' Adicionar']);

  abrirModal({
    titulo,
    largura: '28rem',
    conteudo: el('div', { class: 'formulario' }, [
      alerta,
      chipsContainer,
      opcoes.length ? el('div', { class: 'formulario__linha' }, [select, botaoAdicionar]) : null,
    ]),
    acoes: [
      { rotulo: 'Cancelar' },
      {
        rotulo: 'Salvar',
        classe: 'btn--primario',
        fechaAoConcluir: false,
        executar: async ({ fechar }) => {
          try {
            await aoSalvar(itens);
            fechar();
          } catch (erro) {
            alerta.textContent = mensagemDoErro(erro, 'Não foi possível salvar.');
            alerta.hidden = false;
          }
        },
      },
    ],
  });
}

export default abrirEditorLista;
