import { el } from '../../utils/dom.js';
import { icone } from './icones.js';

/**
 * Construtores de campo de formulário.
 *
 * Cada campo devolve `{ elemento, input, valor(), definirErro() }`, para que a
 * página monte o formulário sem repetir a estrutura de label + input + erro.
 */

/**
 * Campo de data/hora do navegador só abre o calendário no ícone; clicar nos números (dia, mês, ano)
 * apenas posiciona o cursor. Aqui o clique em QUALQUER ponto do campo abre o seletor. `showPicker`
 * exige gesto do usuário (o clique é um) e pode lançar em contexto sem suporte: nesse caso o campo
 * segue como estava, digitável.
 */
const TIPOS_COM_SELETOR = new Set(['date', 'datetime-local', 'month', 'week', 'time']);
export function abrirSeletorAoClicar(input) {
  if (!TIPOS_COM_SELETOR.has(input.type)) return input;
  input.addEventListener('click', () => {
    if (input.disabled || input.readOnly) return;
    try { input.showPicker?.(); } catch { /* sem suporte ou fora de gesto: segue digitável */ }
  });
  return input;
}

let contador = 0;
const proximoId = (prefixo) => `${prefixo}-${(contador += 1)}`;

/**
 * `envoltorio` entra no lugar do input quando ele precisa de estrutura em
 * volta (é o caso da senha, que carrega o botão de mostrar/ocultar).
 */
function montar({ id, rotulo, input, dica, obrigatorio, envoltorio }) {
  const erro = el('span', { class: 'campo-erro', id: `${id}-erro`, hidden: true, role: 'alert' });
  const textoDica = dica ? el('span', { class: 'campo-dica', id: `${id}-dica` }, dica) : null;

  // O leitor de tela lê a dica e o erro junto com o campo, não como texto solto.
  input.setAttribute('aria-describedby', [textoDica ? `${id}-dica` : null, `${id}-erro`].filter(Boolean).join(' '));
  if (obrigatorio) input.setAttribute('aria-required', 'true');

  const elemento = el('div', { class: 'campo-grupo' }, [
    el('label', { class: 'rotulo', for: id }, [
      rotulo,
      obrigatorio ? el('span', { class: 'rotulo__obrigatorio', 'aria-hidden': 'true' }, ' *') : null,
    ]),
    envoltorio ?? input,
    textoDica,
    erro,
  ]);

  return {
    elemento,
    input,
    valor: () => (input.type === 'checkbox' ? input.checked : input.value.trim()),
    definir: (v) => {
      if (input.type === 'checkbox') input.checked = Boolean(v);
      else input.value = v ?? '';
    },
    definirErro: (mensagem) => {
      erro.textContent = mensagem ?? '';
      erro.hidden = !mensagem;
      input.setAttribute('aria-invalid', mensagem ? 'true' : 'false');
    },
  };
}

export function campoTexto({ rotulo, nome, valor = '', tipo = 'text', obrigatorio, dica, ...resto }) {
  const id = proximoId(nome);
  const input = abrirSeletorAoClicar(
    el('input', { id, name: nome, type: tipo, class: 'campo', value: valor, required: obrigatorio, ...resto }),
  );
  return montar({ id, rotulo, input, dica, obrigatorio });
}

/**
 * Envolve um `<input type="password">` com o botão de mostrar/ocultar e
 * devolve o elemento que entra no formulário no lugar do input.
 *
 * Só mexe no `type` do input — o valor digitado, o envio e a validação
 * seguem exatamente como antes. Fica exportado (e não escondido dentro de
 * `campoSenha`) porque as telas de login montam o próprio label e precisam
 * do mesmo botão sem o resto da estrutura de campo.
 */
export function envolverSenha(input) {
  const botao = el('button', {
    type: 'button',
    class: 'campo-senha__olho',
    'aria-label': 'Mostrar senha',
    title: 'Mostrar senha',
    'aria-pressed': 'false',
    onclick: () => {
      const visivel = input.type === 'text';
      input.type = visivel ? 'password' : 'text';
      botao.replaceChildren(icone(visivel ? 'visualizar' : 'ocultar'));

      const rotulo = visivel ? 'Mostrar senha' : 'Ocultar senha';
      botao.setAttribute('aria-label', rotulo);
      botao.setAttribute('title', rotulo);
      botao.setAttribute('aria-pressed', String(!visivel));
    },
  }, icone('visualizar'));

  input.classList.add('campo--senha');
  return el('div', { class: 'campo-senha' }, [input, botao]);
}

/** Campo de senha com o botão de mostrar/ocultar já embutido. */
export function campoSenha({ rotulo, nome, valor = '', obrigatorio, dica, ...resto }) {
  const id = proximoId(nome);
  const input = el('input', {
    id, name: nome, type: 'password', class: 'campo', value: valor, required: obrigatorio, ...resto,
  });
  return montar({ id, rotulo, input, dica, obrigatorio, envoltorio: envolverSenha(input) });
}

export function campoArea({ rotulo, nome, valor = '', linhas = 3, obrigatorio, dica, ...resto }) {
  const id = proximoId(nome);
  const input = el('textarea', { id, name: nome, class: 'campo campo--area', rows: linhas, required: obrigatorio, ...resto });
  input.value = valor ?? '';
  return montar({ id, rotulo, input, dica, obrigatorio });
}

/** `opcoes`: [{ valor, rotulo }]. `vazio` adiciona a opção "não informado". */
export function campoSelecao({ rotulo, nome, opcoes = [], valor = '', vazio, obrigatorio, dica }) {
  const id = proximoId(nome);
  const input = el('select', { id, name: nome, class: 'campo', required: obrigatorio }, [
    vazio ? el('option', { value: '' }, vazio) : null,
    ...opcoes.map((o) => el('option', { value: o.valor }, o.rotulo)),
  ]);
  input.value = valor ?? '';
  return montar({ id, rotulo, input, dica, obrigatorio });
}

export function campoCheckbox({ rotulo, nome, valor = false, dica }) {
  const id = proximoId(nome);
  const input = el('input', { id, name: nome, type: 'checkbox', class: 'campo-check', checked: valor });

  const elemento = el('div', { class: 'campo-grupo campo-grupo--inline' }, [
    input,
    el('div', {}, [
      el('label', { class: 'rotulo rotulo--inline', for: id }, rotulo),
      dica ? el('span', { class: 'campo-dica' }, dica) : null,
    ]),
  ]);

  return {
    elemento,
    input,
    valor: () => input.checked,
    definir: (v) => { input.checked = Boolean(v); },
    definirErro: () => {},
  };
}

/**
 * Aplica os erros de validação vindos da API aos campos correspondentes.
 * A API devolve `detalhes: [{ campo, mensagem }]`.
 */
export function aplicarErrosDaApi(erro, campos) {
  for (const campo of Object.values(campos)) campo.definirErro?.(null);

  const detalhes = Array.isArray(erro?.detalhes) ? erro.detalhes : [];
  let aplicouAlgum = false;

  for (const detalhe of detalhes) {
    const campo = campos[detalhe.campo];
    if (campo) {
      campo.definirErro(detalhe.mensagem);
      aplicouAlgum = true;
    }
  }

  // Leva o foco ao primeiro campo com erro: quem usa teclado ou leitor de tela
  // não precisa procurar o que falhou, e no celular o campo entra na tela.
  if (aplicouAlgum) {
    const primeiro = Object.values(campos).find((c) => c.input?.getAttribute?.('aria-invalid') === 'true');
    primeiro?.input.focus?.({ preventScroll: false });
  }

  // Erro que não casa com nenhum campo precisa aparecer em algum lugar.
  return aplicouAlgum;
}

export default {
  campoTexto, campoArea, campoSelecao, campoSenha, campoCheckbox, envolverSenha, aplicarErrosDaApi, abrirSeletorAoClicar,
};
