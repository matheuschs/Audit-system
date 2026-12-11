import { el } from '../../utils/dom.js';
import { icone } from './icones.js';
import toast from './Toast.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * Botão de estado ligado/desligado — o único widget de toggle do projeto.
 *
 * Extraído de `PreferenciasNotificacaoPage.js` (onde nasceu) para
 * `RegrasNotificacaoPage.js` poder reaproveitar exatamente o mesmo widget —
 * mesma aparência, mesmo comportamento de "salva, e se falhar volta atrás
 * mostrando o erro", em vez de reinventar um segundo toggle.
 *
 * `aoSalvar(novoValor)` faz a chamada de rede; se ela falhar, o botão volta
 * ao estado anterior e mostra o erro — a interface nunca afirma um estado que
 * o servidor não confirmou.
 */
export function interruptor({ rotulo, ligado, bloqueado = false, titulo = null, aoSalvar }) {
  let estado = ligado;

  const botao = el('button', {
    class: 'interruptor',
    type: 'button',
    'aria-pressed': String(estado),
    disabled: bloqueado,
    title: bloqueado ? (titulo ?? 'Obrigatório — não pode ser desativado.') : titulo,
  }, [
    el('span', { class: 'interruptor__trilho' }, el('span', { class: 'interruptor__bolinha' })),
    rotulo ? el('span', { class: 'interruptor__rotulo' }, rotulo) : null,
    bloqueado
      ? icone('senha', { tamanho: 12, classe: 'interruptor__cadeado', rotulo: 'Obrigatório' })
      : null,
  ]);

  botao.onclick = async () => {
    const novoValor = !estado;
    botao.disabled = true;
    botao.setAttribute('aria-pressed', String(novoValor));
    try {
      await aoSalvar(novoValor);
      estado = novoValor;
    } catch (erro) {
      botao.setAttribute('aria-pressed', String(estado));
      toast.erro(mensagemDoErro(erro, 'Não foi possível salvar esta alteração.'));
    } finally {
      botao.disabled = bloqueado;
    }
  };

  return botao;
}

export default interruptor;
