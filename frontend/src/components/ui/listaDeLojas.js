import { el } from '../../utils/dom.js';
import { icone } from './icones.js';
import { lojas as lojasApi } from '../../services/api/cadastroApi.js';
import { listarTudo } from '../../services/api/listagemCompleta.js';
import { siglaDoCanal } from '../../pages/produtos/canalLoja.js';

/**
 * Lista de lojas ao clicar num campo de BUSCA de loja.
 *
 * Os campos de busca de loja (Lojas, Conformidade, Auditorias) são campos de
 * texto que filtram a tela. Isto acrescenta a eles uma lista flutuante com as
 * lojas: abre ao clicar ou focar, filtra enquanto se digita (código, nome,
 * CNPJ, cidade — sem diferenciar maiúsculas nem acentos) e, ao escolher uma
 * loja, coloca o CÓDIGO dela no campo e dispara `input`, de modo que o filtro
 * que a tela já tinha continua sendo o único responsável por filtrar.
 *
 * Não substitui o campo: se a lista não carregar (sem permissão, sem rede),
 * o campo segue como busca de texto. Tem teclado completo (↑ ↓ Enter Esc) e
 * ARIA de combobox. A lista é um popover do topo da página: nenhum contêiner
 * com `overflow` (cartão, gaveta, tabela) a recorta.
 *
 * (Para escolher UMA loja num formulário — com `loja_id` — existe
 * `pages/dashboard/campoLojaBusca.js`; aqui o campo continua sendo busca.)
 */

const VALIDADE_MS = 5 * 60 * 1000;
const LIMITE_VISIVEIS = 40;

let cache = null; // { quando, promessa }

/** Todas as lojas que a pessoa pode ver. Uma só ida ao servidor a cada 5 min, compartilhada entre telas. */
export function carregarLojas() {
  if (cache && Date.now() - cache.quando < VALIDADE_MS) return cache.promessa;
  const promessa = listarTudo(lojasApi.listar)
    // Sem `loja.listar` (ex.: Auditor): as lojas do próprio vínculo.
    .catch(() => listarTudo(lojasApi.minhas))
    .then((lista) => lista.map((l) => ({
      loja: l,
      busca: normalizar(`${l.codigo_loja} ${l.nome_loja} ${l.nome_fantasia ?? ''} ${l.cnpj ?? ''} ${l.cidade ?? ''}`),
    })))
    .catch((erro) => { cache = null; throw erro; });
  cache = { quando: Date.now(), promessa };
  return promessa;
}

/** Esquece as lojas guardadas (depois de criar/editar loja). */
export function esquecerLojas() { cache = null; }

const normalizar = (texto) => String(texto ?? '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/\p{Diacritic}/gu, '');

let contador = 0;

/**
 * @param {HTMLInputElement} input o campo de busca de loja
 * @param {object} [opcoes]
 * @param {string} [opcoes.mensagemVazio] texto quando nada casa; `null` = fecha a lista em silêncio
 *        (para campos que também buscam por outra coisa, como o número da auditoria)
 * @param {(loja: object) => void} [opcoes.aoEscolher] depois de preencher o campo
 * @returns {{ destruir: () => void }}
 */
export function anexarListaDeLojas(input, { mensagemVazio = 'Nenhuma loja encontrada.', aoEscolher } = {}) {
  const id = `lista-lojas-${(contador += 1)}`;
  // O histórico do navegador ("claude code", "postgres"…) abriria por cima desta lista.
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', id);

  // Listas de telas que já saíram da página (o campo foi removido) não ficam penduradas no <body>.
  for (const velha of document.querySelectorAll('.lista-lojas')) {
    if (velha._dono && !velha._dono.isConnected) velha.remove();
  }
  const lista = el('div', { class: 'lista-lojas', id, role: 'listbox', popover: 'manual' });
  lista._dono = input;
  document.body.append(lista);

  let todas = null; // null = ainda carregando; [] = falhou
  let visiveis = [];
  let ativo = -1;
  let aberta = false;
  let escolhendo = false; // o `input` disparado ao escolher não deve reabrir a lista

  const usaPopover = typeof lista.showPopover === 'function';
  if (!usaPopover) lista.hidden = true; // sem popover nativo: fica escondida até abrir

  function posicionar() {
    const r = input.getBoundingClientRect();
    const abaixo = window.innerHeight - r.bottom;
    const cabeAbaixo = abaixo >= 220 || abaixo >= r.top;
    lista.style.left = `${Math.max(8, r.left)}px`;
    lista.style.width = `${Math.min(Math.max(r.width, 320), window.innerWidth - 16)}px`;
    if (cabeAbaixo) {
      lista.style.top = `${r.bottom + 6}px`;
      lista.style.bottom = 'auto';
      lista.style.maxHeight = `${Math.min(360, abaixo - 14)}px`;
    } else {
      lista.style.top = 'auto';
      lista.style.bottom = `${window.innerHeight - r.top + 6}px`;
      lista.style.maxHeight = `${Math.min(360, r.top - 14)}px`;
    }
  }

  function fechar() {
    if (!aberta) return;
    aberta = false;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    ativo = -1;
    if (usaPopover) { try { lista.hidePopover(); } catch { /* já fechada */ } } else lista.hidden = true;
  }

  function marcarAtivo(indice) {
    ativo = indice;
    [...lista.querySelectorAll('.lista-lojas__item')].forEach((li, i) => {
      li.classList.toggle('lista-lojas__item--ativo', i === ativo);
      li.setAttribute('aria-selected', String(i === ativo));
      if (i === ativo) { li.scrollIntoView({ block: 'nearest' }); input.setAttribute('aria-activedescendant', li.id); }
    });
  }

  function escolher(item) {
    input.value = String(item.loja.codigo_loja);
    fechar();
    escolhendo = true;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    escolhendo = false;
    aoEscolher?.(item.loja);
  }

  function realce(texto, termo) {
    if (!termo) return texto;
    const i = normalizar(texto).indexOf(termo);
    if (i < 0) return texto;
    return [texto.slice(0, i), el('mark', {}, texto.slice(i, i + termo.length)), texto.slice(i + termo.length)];
  }

  function linha(item, indice, termo) {
    const { loja } = item;
    const canal = siglaDoCanal(loja.canal);
    const onde = [loja.regional?.nome, [loja.cidade, loja.uf].filter(Boolean).join(' - ')].filter(Boolean).join(' · ');
    return el('div', {
      class: 'lista-lojas__item', id: `${id}-${indice}`, role: 'option', 'aria-selected': 'false',
      // mousedown, não click: o campo perde o foco antes do click e a lista fecharia antes de escolher.
      onmousedown: (e) => { e.preventDefault(); escolher(item); },
      onmousemove: () => { if (ativo !== indice) marcarAtivo(indice); },
    }, [
      el('span', { class: 'lista-lojas__icone', 'aria-hidden': 'true' }, icone('loja', { tamanho: 18 })),
      el('span', { class: 'lista-lojas__texto' }, [
        el('span', { class: 'lista-lojas__nome' }, [
          el('strong', {}, [realce(String(loja.codigo_loja), termo)].flat()),
          ' · ',
          ...[realce(String(loja.nome_loja), termo)].flat(),
        ]),
        onde ? el('span', { class: 'lista-lojas__sub' }, onde) : null,
      ].filter(Boolean)),
      canal ? el('span', { class: 'lista-lojas__canal', title: canal.nome }, canal.sigla) : null,
      loja.status && loja.status !== 'ATIVA'
        ? el('span', { class: 'lista-lojas__inativa' }, 'Inativa') : null,
    ].filter(Boolean));
  }

  function desenhar() {
    const termo = normalizar(input.value.trim());
    if (todas === null) {
      lista.replaceChildren(el('div', { class: 'lista-lojas__aviso', role: 'status' }, 'Carregando lojas…'));
      visiveis = [];
      return true;
    }
    // Campo com uma loja já escolhida (só o código): mostra a lista inteira, para trocar sem apagar.
    const exata = todas.find((i) => normalizar(i.loja.codigo_loja) === termo);
    const base = !termo || exata ? todas : todas.filter((i) => i.busca.includes(termo));
    visiveis = base.slice(0, LIMITE_VISIVEIS);

    if (!base.length) {
      if (mensagemVazio === null) return false;
      lista.replaceChildren(el('div', { class: 'lista-lojas__aviso', role: 'status' }, mensagemVazio));
      return true;
    }
    const realcar = exata ? '' : termo;
    lista.replaceChildren(
      ...visiveis.map((item, i) => linha(item, i, realcar)),
      base.length > visiveis.length
        ? el('div', { class: 'lista-lojas__aviso lista-lojas__aviso--rodape', role: 'status' },
          `Mostrando ${visiveis.length} de ${base.length} lojas — continue digitando para refinar.`)
        : null,
    );
    ativo = -1;
    return true;
  }

  function abrir() {
    if (input.disabled || input.readOnly || !input.isConnected) return;
    if (!desenhar()) { fechar(); return; }
    posicionar();
    if (!aberta) {
      aberta = true;
      input.setAttribute('aria-expanded', 'true');
      if (usaPopover) { try { lista.showPopover(); } catch { /* sem suporte */ } } else lista.hidden = false;
    }
  }

  carregarLojas()
    .then((lista_) => { todas = lista_; if (aberta) abrir(); })
    .catch(() => { todas = []; fechar(); }); // sem lista: o campo segue como busca de texto

  input.addEventListener('focus', abrir);
  input.addEventListener('click', abrir);
  input.addEventListener('input', () => { if (!escolhendo) abrir(); });
  input.addEventListener('blur', fechar);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (aberta) { e.preventDefault(); e.stopPropagation(); fechar(); } return; }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
    if (!aberta) { if (e.key !== 'Enter') { e.preventDefault(); abrir(); } return; }
    if (e.key === 'Enter') {
      if (ativo >= 0 && visiveis[ativo]) { e.preventDefault(); escolher(visiveis[ativo]); }
      return;
    }
    e.preventDefault();
    if (!visiveis.length) return;
    marcarAtivo(e.key === 'ArrowDown' ? Math.min(ativo + 1, visiveis.length - 1) : Math.max(ativo - 1, 0));
  });

  const reposicionar = () => { if (aberta) posicionar(); };
  window.addEventListener('resize', reposicionar);
  window.addEventListener('scroll', reposicionar, true);

  return {
    destruir() {
      window.removeEventListener('resize', reposicionar);
      window.removeEventListener('scroll', reposicionar, true);
      fechar();
      lista.remove();
    },
  };
}

export default { anexarListaDeLojas, carregarLojas, esquecerLojas };
