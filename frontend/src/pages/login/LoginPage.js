import Component from '../../core/Component.js';
import { el } from '../../utils/dom.js';
import authApi from '../../services/api/authApi.js';
import Logo from '../../components/ui/Logo.js';
import { envolverSenha } from '../../components/ui/campos.js';
import { mensagemDoErro, ehErroDeValidacao, ehContaBloqueada } from '../../services/erros.js';
import { rotaInicial } from '../../services/inicio.js';

export default class LoginPage extends Component {
  #enviando = false;
  #foco = null;
  #campos = {};

  render() {
    const email = el('input', {
      type: 'email',
      id: 'email',
      name: 'email',
      class: 'campo',
      required: true,
      autocomplete: 'username',
      autocapitalize: 'off',
      spellcheck: false,
      placeholder: 'seu.email@example.com',
    });

    const senha = el('input', {
      type: 'password',
      id: 'senha',
      name: 'senha',
      class: 'campo',
      required: true,
      autocomplete: 'current-password',
    });

    // Mensagem por campo, no mesmo `.campo-erro` que o resto do sistema usa —
    // o alerta do topo fica só para o que não pertence a um campo específico.
    const erroEmail = el('span', { class: 'campo-erro', role: 'alert', hidden: true });
    const erroSenha = el('span', { class: 'campo-erro', role: 'alert', hidden: true });
    this.#campos = { email: { input: email, erro: erroEmail }, senha: { input: senha, erro: erroSenha } };

    // "Lembrar de mim" decide o storage do refresh token neste aparelho
    // (ver services/sessao.js) — marcado por padrão, porque era o único
    // comportamento até esta tela existir e desmarcar é a exceção (terminal
    // compartilhado de loja), não a regra.
    const lembrar = el('input', { type: 'checkbox', id: 'lembrar', class: 'campo-check', checked: true });

    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });
    const botao = el('button', { type: 'submit', class: 'btn btn--destaque btn--bloco' }, 'Entrar');

    const formulario = el(
      'form',
      {
        class: 'login__form',
        novalidate: true,
        onsubmit: (e) => this.#enviar(e, { email, senha, lembrar, alerta, botao }),
      },
      [
        alerta,
        el('div', { class: 'campo-grupo' }, [
          el('label', { class: 'rotulo', for: 'email' }, 'E-mail'),
          email,
          erroEmail,
        ]),
        el('div', { class: 'campo-grupo' }, [
          el('label', { class: 'rotulo', for: 'senha' }, 'Senha'),
          envolverSenha(senha),
          erroSenha,
        ]),
        el('div', { class: 'login__opcoes' }, [
          el('label', { class: 'login__lembrar', for: 'lembrar' }, [lembrar, 'Lembrar de mim']),
          el('a', {
            href: '/esqueci-senha',
            'data-rota': '',
            class: 'login__link',
          }, 'Esqueci minha senha'),
        ]),
        botao,
      ],
    );

    this.#foco = () => email.focus();

    return el('div', { class: 'login' }, [
      el('div', { class: 'login__hero' }, [
        Logo.montarHorizontal(el('span', { class: 'login__logo-horizontal', 'aria-hidden': 'true' })),
        el('p', { class: 'login__slogan' }, 'Contagem de estoque com rastreabilidade de ponta a ponta.'),
      ]),
      el('main', { class: 'login__cartao' }, [
        el('header', { class: 'login__marca' }, [
          el('div', {}, [
            el('h1', { class: 'login__titulo' }, 'StockLens'),
            el('p', { class: 'login__sub' }, 'Auditoria física de estoque'),
          ]),
        ]),
        formulario,
      ]),
      el('p', { class: 'login__rodape' }, 'Acesso restrito a colaboradores autorizados.'),
    ]);
  }

  aoMontar() {
    this.#foco?.();
  }

  async #enviar(evento, { email, senha, lembrar, alerta, botao }) {
    evento.preventDefault();
    if (this.#enviando) return;

    const valores = { email: email.value.trim(), senha: senha.value };

    this.#limparErros(alerta);
    if (!this.#validar(valores)) return undefined;

    this.#definirEnviando(true, botao);

    try {
      const sessaoCriada = await authApi.login(valores.email, valores.senha, {
        lembrar: lembrar.checked,
      });

      if (sessaoCriada.deve_trocar_senha) {
        return this.props.router.navegar('/trocar-senha', { substituir: true });
      }

      // Sem destino explícito, cada perfil cai na própria "casa" — o Gestor
      // de Auditoria entra direto na Central (ver `services/inicio.js`).
      const destino = this.props.query?.destino
        ? decodeURIComponent(this.props.query.destino)
        : rotaInicial();
      return this.props.router.navegar(destino, { substituir: true });
    } catch (erro) {
      // Erro de validação do e-mail/senha aparece no próprio campo; o resto
      // (credenciais incorretas, conta bloqueada, sem conexão) no alerta.
      if (!this.#mostrarErrosDeCampo(erro)) {
        this.#mostrarErro(alerta, mensagemDoErro(erro, 'Não foi possível entrar. Tente novamente.'));
      }
      // Só limpa e foca a senha quando o problema é a credencial em si. Numa
      // conta bloqueada o problema não é o que está no campo agora — apagar
      // a senha obrigaria a redigitar à toa antes que o bloqueio acabe. Numa
      // queda de rede, o mesmo vale.
      if (erro?.status === 401 && !ehContaBloqueada(erro)) {
        senha.value = '';
        senha.focus();
      }
      return undefined;
    } finally {
      this.#definirEnviando(false, botao);
    }
  }

  #mostrarErro(alerta, mensagem) {
    alerta.textContent = mensagem;
    alerta.hidden = false;
  }

  /** Validação local: mensagem específica, junto do campo que falhou. */
  #validar({ email, senha }) {
    let valido = true;

    if (!email) {
      this.#definirErroDeCampo('email', 'Informe seu e-mail.');
      valido = false;
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      this.#definirErroDeCampo('email', 'Informe um e-mail válido.');
      valido = false;
    }

    if (!senha) {
      this.#definirErroDeCampo('senha', 'Informe sua senha.');
      valido = false;
    }

    // Foca o primeiro campo com problema, para quem usa teclado ou leitor.
    for (const nome of ['email', 'senha']) {
      if (!this.#campos[nome].erro.hidden) {
        this.#campos[nome].input.focus();
        break;
      }
    }

    return valido;
  }

  #definirErroDeCampo(nome, mensagem) {
    const campo = this.#campos[nome];
    if (!campo) return false;
    campo.erro.textContent = mensagem;
    campo.erro.hidden = false;
    campo.input.setAttribute('aria-invalid', 'true');
    return true;
  }

  /**
   * Distribui o `detalhes` do 400/VALIDACAO nos campos correspondentes.
   * Devolve `true` se algum campo recebeu mensagem — aí o alerta do topo
   * não precisa repetir a mesma informação.
   */
  #mostrarErrosDeCampo(erro) {
    if (!ehErroDeValidacao(erro)) return false;

    let aplicou = false;
    for (const detalhe of erro.detalhes) {
      if (this.#definirErroDeCampo(detalhe.campo, detalhe.mensagem)) aplicou = true;
    }
    return aplicou;
  }

  #limparErros(alerta) {
    alerta.hidden = true;
    for (const campo of Object.values(this.#campos)) {
      campo.erro.textContent = '';
      campo.erro.hidden = true;
      campo.input.setAttribute('aria-invalid', 'false');
    }
  }

  #definirEnviando(valor, botao) {
    this.#enviando = valor;
    botao.disabled = valor;
    botao.textContent = valor ? 'Entrando…' : 'Entrar';
  }
}
