import Component from '../../core/Component.js';
import { el } from '../../utils/dom.js';
import authApi from '../../services/api/authApi.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import Logo from '../../components/ui/Logo.js';
import { envolverSenha } from '../../components/ui/campos.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * Troca de senha obrigatória no primeiro acesso.
 *
 * Trocar a senha revoga todas as sessões no servidor — inclusive esta.
 * Por isso a tela leva de volta ao login em vez de tentar seguir navegando.
 */
export default class TrocarSenhaPage extends Component {
  render() {
    const atual = el('input', {
      type: 'password',
      id: 'atual',
      class: 'campo',
      required: true,
      autocomplete: 'current-password',
    });
    const nova = el('input', {
      type: 'password',
      id: 'nova',
      class: 'campo',
      required: true,
      autocomplete: 'new-password',
      minlength: 10,
    });
    const confirmacao = el('input', {
      type: 'password',
      id: 'confirmacao',
      class: 'campo',
      required: true,
      autocomplete: 'new-password',
    });

    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });
    const botao = el('button', { type: 'submit', class: 'btn btn--destaque btn--bloco' }, 'Salvar nova senha');

    const form = el(
      'form',
      {
        class: 'login__form',
        novalidate: true,
        onsubmit: (e) => this.#enviar(e, { atual, nova, confirmacao, alerta, botao }),
      },
      [
        alerta,
        el('div', { class: 'campo-grupo' }, [
          el('label', { class: 'rotulo', for: 'atual' }, 'Senha atual'),
          envolverSenha(atual),
        ]),
        el('div', { class: 'campo-grupo' }, [
          el('label', { class: 'rotulo', for: 'nova' }, 'Nova senha'),
          envolverSenha(nova),
          el('span', { class: 'campo-dica' }, 'Mínimo de 10 caracteres, com ao menos uma letra e um número.'),
        ]),
        el('div', { class: 'campo-grupo' }, [
          el('label', { class: 'rotulo', for: 'confirmacao' }, 'Confirme a nova senha'),
          envolverSenha(confirmacao),
        ]),
        botao,
      ],
    );

    return el('div', { class: 'login' }, [
      el('main', { class: 'login__cartao' }, [
        el('header', { class: 'login__marca' }, [
          Logo.montarSimbolo(el('span', { class: 'login__sigla', 'aria-hidden': 'true' })),
          el('div', {}, [
            el('h1', { class: 'login__titulo' }, 'Defina sua senha'),
            el('p', { class: 'login__sub' }, 'Necessário no primeiro acesso.'),
          ]),
        ]),
        form,
      ]),
    ]);
  }

  async #enviar(evento, { atual, nova, confirmacao, alerta, botao }) {
    evento.preventDefault();
    alerta.hidden = true;

    if (nova.value !== confirmacao.value) {
      alerta.textContent = 'A confirmação não confere com a nova senha.';
      alerta.hidden = false;
      confirmacao.focus();
      return;
    }

    botao.disabled = true;
    botao.textContent = 'Salvando…';

    try {
      await authApi.trocarSenha(atual.value, nova.value);
      sessao.encerrar('SENHA_ALTERADA');
      toast.sucesso('Senha alterada. Entre novamente com a nova senha.');
      this.props.router.navegar('/login', { substituir: true });
    } catch (erro) {
      alerta.textContent = mensagemDoErro(erro, 'Não foi possível alterar a senha.');
      alerta.hidden = false;
    } finally {
      botao.disabled = false;
      botao.textContent = 'Salvar nova senha';
    }
  }
}
