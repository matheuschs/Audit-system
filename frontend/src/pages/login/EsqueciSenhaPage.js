import Component from '../../core/Component.js';
import { el } from '../../utils/dom.js';
import Logo from '../../components/ui/Logo.js';

/**
 * "Esqueci minha senha" — hoje não existe recuperação self-service (sem
 * endpoint de reset no backend, sem envio de e-mail configurado). Em vez de
 * um formulário que não leva a lugar nenhum, a tela é honesta sobre isso e
 * dá o caminho que funciona de verdade hoje: falar com quem administra o
 * sistema. Trocar isto por um fluxo de reset de verdade é trabalho de
 * backend (endpoint + e-mail transacional) antes de ser trabalho de tela.
 */
export default class EsqueciSenhaPage extends Component {
  render() {
    return el('div', { class: 'login' }, [
      el('div', { class: 'login__hero' }, [
        Logo.montarHorizontal(el('span', { class: 'login__logo-horizontal', 'aria-hidden': 'true' })),
        el('p', { class: 'login__slogan' }, 'Contagem de estoque com rastreabilidade de ponta a ponta.'),
      ]),
      el('main', { class: 'login__cartao' }, [
        el('header', { class: 'login__marca' }, [
          el('div', {}, [
            el('h1', { class: 'login__titulo' }, 'Esqueci minha senha'),
            el('p', { class: 'login__sub' }, 'Ainda não temos redefinição automática.'),
          ]),
        ]),
        el('p', { class: 'login__aviso' }, [
          'Por enquanto, a redefinição de senha é feita pelo administrador do sistema na sua loja ou regional. ',
          'Entre em contato informando seu e-mail cadastrado para receber uma senha provisória — você será obrigado a trocá-la no primeiro acesso.',
        ]),
        el(
          'a',
          { href: '/login', 'data-rota': '', class: 'btn btn--primario btn--bloco' },
          'Voltar para o login',
        ),
      ]),
    ]);
  }
}
