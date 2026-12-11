import Component from '../../core/Component.js';
import { el } from '../../utils/dom.js';

const TITULOS = {
  403: 'Acesso negado',
  404: 'Página não encontrada',
  500: 'Erro inesperado',
};

export default class ErroPage extends Component {
  render() {
    const { status = 404, mensagem } = this.props;

    return el('div', { class: 'estado-vazio' }, [
      el('p', { class: 'estado-vazio__codigo' }, String(status)),
      el('h1', { class: 'estado-vazio__titulo' }, TITULOS[status] ?? 'Algo deu errado'),
      el('p', { class: 'estado-vazio__msg' }, mensagem ?? 'Verifique o endereço e tente novamente.'),
      el(
        'a',
        { href: '/dashboard', 'data-rota': '', class: 'btn btn--primario' },
        'Voltar ao início',
      ),
    ]);
  }
}
