import { el } from '../../utils/dom.js';
import { campoTexto } from '../../components/ui/campos.js';
import { siglaDoCanal } from '../produtos/canalLoja.js';

/**
 * Campo de Loja pesquisável: um campo de texto com a lista de lojas logo
 * ABAIXO dele (não o pop-up nativo do navegador), que filtra enquanto se digita.
 *
 * Pesquisa pelo código ou por qualquer parte do nome (sem diferenciar maiúsculas
 * nem acentos), e cada loja traz o canal (LJ, VD…) ao lado. Escolher uma loja
 * dispara `change` no campo e `valor()` devolve o `loja_id`; texto que não
 * corresponde a nenhuma loja devolve '' — nunca mantém um `loja_id` "fantasma".
 * Digitar só o código exato e sair do campo também escolhe a loja.
 */

/** "5243 — QUIXADÁ (LJ)"; canal desconhecido sai sem a sigla. */
export function rotuloDeLoja(loja) {
  const canal = siglaDoCanal(loja.canal);
  return `${loja.codigo_loja} — ${loja.nome_loja}${canal ? ` (${canal.sigla})` : ''}`;
}

const normalizar = (texto) => String(texto ?? '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/\p{Diacritic}/gu, '');

export function campoLojaBusca({
  valor, lojas = [], rotulo = 'Loja', obrigatorio = false,
}) {
  const itens = lojas.map((l) => ({ loja: l, rotulo: rotuloDeLoja(l), busca: normalizar(rotuloDeLoja(l)) }));
  const porId = new Map(itens.map((i) => [String(i.loja.id), i]));
  const porRotulo = new Map(itens.map((i) => [i.rotulo, i]));
  const porCodigo = new Map(itens.map((i) => [String(i.loja.codigo_loja).trim().toLowerCase(), i]));

  const atual = valor ? porId.get(String(valor)) : null;

  const campo = campoTexto({
    rotulo,
    nome: 'loja_busca',
    valor: atual ? atual.rotulo : '',
    placeholder: 'Buscar pelo código ou nome da loja…',
    autocomplete: 'off',
    obrigatorio,
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
  });
  const input = campo.input;

  const lista = el('ul', { class: 'busca-loja__lista', role: 'listbox', hidden: true });
  const elemento = el('div', { class: 'busca-loja' }, [campo.elemento, lista]);

  let aberta = false;
  let ativo = -1;
  let visiveis = [];

  function posicionar() {
    lista.style.top = `${input.offsetTop + input.offsetHeight + 4}px`;
    lista.style.left = `${input.offsetLeft}px`;
    lista.style.width = `${input.offsetWidth}px`;
  }

  function fechar() {
    aberta = false;
    lista.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    ativo = -1;
  }

  function marcarAtivo(indice) {
    ativo = indice;
    [...lista.children].forEach((li, i) => {
      li.classList.toggle('busca-loja__item--ativo', i === ativo);
      if (i === ativo) li.scrollIntoView({ block: 'nearest' });
    });
  }

  function escolher(item) {
    input.value = item.rotulo;
    fechar();
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function desenhar() {
    const termo = normalizar(input.value.trim());
    const escolhida = porRotulo.get(input.value);
    // Com uma loja já escolhida o campo mostra a lista inteira, para trocar sem apagar o texto.
    visiveis = !termo || escolhida ? itens : itens.filter((i) => i.busca.includes(termo));
    lista.replaceChildren(...(visiveis.length
      ? visiveis.map((i) => el('li', {
        class: 'busca-loja__item', role: 'option', 'aria-selected': String(i === escolhida),
        // mousedown, não click: o campo perde o foco antes do click e a lista fecharia.
        onmousedown: (e) => { e.preventDefault(); escolher(i); },
      }, i.rotulo))
      : [el('li', { class: 'busca-loja__vazio' }, 'Nenhuma loja encontrada.')]));
    ativo = -1;
  }

  function abrir() {
    desenhar();
    posicionar();
    aberta = true;
    lista.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  input.addEventListener('focus', abrir);
  input.addEventListener('click', () => { if (!aberta) abrir(); });
  input.addEventListener('input', abrir);
  input.addEventListener('blur', () => {
    fechar();
    // Código digitado por inteiro (sem escolher na lista): resolve para a loja.
    const porCodigoExato = porCodigo.get(input.value.trim().toLowerCase());
    if (!porRotulo.has(input.value) && porCodigoExato) escolher(porCodigoExato);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { fechar(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
    if (!aberta) { if (e.key !== 'Enter') { abrir(); e.preventDefault(); } return; }
    if (e.key === 'Enter') {
      if (ativo >= 0 && visiveis[ativo]) { e.preventDefault(); escolher(visiveis[ativo]); }
      return;
    }
    e.preventDefault();
    if (!visiveis.length) return;
    marcarAtivo(e.key === 'ArrowDown' ? Math.min(ativo + 1, visiveis.length - 1) : Math.max(ativo - 1, 0));
  });

  return {
    elemento,
    input,
    definirErro: (mensagem) => campo.definirErro?.(mensagem),
    valor: () => {
      const digitado = input.value.trim();
      const encontrada = porRotulo.get(digitado) ?? porCodigo.get(digitado.toLowerCase());
      return encontrada ? String(encontrada.loja.id) : '';
    },
  };
}

export default { campoLojaBusca };
