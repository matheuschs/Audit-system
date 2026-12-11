import { el } from '../../utils/dom.js';
import { numero } from '../../utils/format.js';
import toast from '../../components/ui/Toast.js';
import { icone } from '../../components/ui/icones.js';
import { mensagemDoErro } from '../../services/erros.js';
import { quantidadeLida } from './editarQuantidade.js';
import { gravarQuantidade, lerQuantidade } from './editarQuantidadeTotal.js';

/**
 * Coluna "Lido" editável na própria linha (24/11/2026): clicar no número abre um campo, Enter
 * ou sair do campo grava, Esc cancela. Grava só o TOTAL do SKU: setor e caixa não entram aqui,
 * só no Mapeamento.
 */

const MOTIVO = 'Ajuste direto na coluna Lido';

/**
 * @param {object} opcoes
 * @param {object} opcoes.linha linha da lista de divergências
 * @param {string} opcoes.auditoriaId
 * @param {boolean} opcoes.editavel false = só mostra o número
 * @param {(item: object) => void|Promise<void>} opcoes.aoSalvar
 */
export function celulaLido({ linha, auditoriaId, editavel, aoSalvar }) {
  const atual = linha.contagens.final;
  const editado = linha.contagens.ajustada !== null && linha.contagens.ajustada !== undefined;

  const rotulo = el('div', { class: editado ? 'celula-editada' : null }, [
    el('span', { class: 'mono' }, numero(atual)),
    editado ? el('span', { class: 'sub' }, `editado · bipado ${numero(quantidadeLida(linha))}`) : null,
  ]);
  if (!editavel) return rotulo;

  const cabeAqui = el('div', { class: 'lido-editavel' });
  const parar = (e) => e.stopPropagation(); // o clique/Enter na linha abre o detalhe

  const mostrar = () => {
    cabeAqui.replaceChildren(el('button', {
      type: 'button',
      class: 'lido-editavel__botao',
      title: 'Clique para corrigir a quantidade',
      'aria-label': `Editar quantidade lida de ${linha.produto.codigo_produto}`,
      onclick: (e) => { parar(e); editar(); },
      onkeydown: parar,
    }, [rotulo, icone('editar', { tamanho: 18 })]));
  };

  function editar() {
    const campo = el('input', {
      type: 'number', class: 'campo lido-editavel__campo', min: '0', step: 'any',
      value: String(Number(atual)), inputmode: 'decimal', 'aria-label': 'Quantidade lida',
    });
    let encerrado = false;

    const cancelar = () => { if (!encerrado) { encerrado = true; mostrar(); } };
    const confirmar = async () => {
      if (encerrado) return;
      const novo = lerQuantidade(campo.value);
      if (novo === null) {
        toast.erro('Informe uma quantidade válida (zero ou mais).');
        campo.focus();
        return;
      }
      if (novo === Number(atual)) { cancelar(); return; }

      encerrado = true;
      campo.disabled = true;
      try {
        const item = await gravarQuantidade({ auditoriaId, linha, quantidade: novo, motivo: MOTIVO });
        await aoSalvar(item);
      } catch (erro) {
        toast.erro(mensagemDoErro(erro, 'Não foi possível salvar a quantidade.'));
        mostrar();
      }
    };

    campo.addEventListener('click', parar);
    campo.addEventListener('keydown', (e) => {
      parar(e);
      if (e.key === 'Enter') { e.preventDefault(); confirmar(); }
      if (e.key === 'Escape') { e.preventDefault(); cancelar(); }
    });
    campo.addEventListener('blur', confirmar);
    cabeAqui.replaceChildren(campo);
    campo.focus();
    campo.select();
  }

  mostrar();
  return cabeAqui;
}

export default { celulaLido };
