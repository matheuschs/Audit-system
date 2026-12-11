import { el } from '../../utils/dom.js';
import { icone } from './icones.js';
import { inteiro } from '../../utils/format.js';
import { estadoVazio } from './Estados.js';
import { botaoAjuda } from './Ajuda.js';

/**
 * Peças de KPI/seção — promovidas de `pages/central/comuns.js` (que já
 * anunciava isso no próprio cabeçalho) quando a Agenda de Auditorias virou o
 * SEGUNDO consumidor. `pages/central/comuns.js` continua reexportando as
 * três a partir daqui, para não alterar nenhum import já existente na
 * Central.
 */

/**
 * Seção de página: `<section class="cartao">` com título, ação e âncora.
 *
 * `ajuda` (opcional): `{ corpo: string[], formula? }` — mesmo botão
 * "?" de `metrica()`, aqui ao lado do `<h2>`. Não compete com `acao` (que
 * fica no canto oposto do cabeçalho, ex. "Ver auditorias" ou o seletor de
 * janela do gráfico de Evolução).
 */
export function secao({ id, titulo, descricao, acao, corpo, classe, ajuda }) {
  return el('section', {
    class: ['cartao', 'central-secao', classe].filter(Boolean).join(' '),
    id,
    tabindex: '-1',
  }, [
    el('div', { class: 'central-secao__topo' }, [
      el('div', {}, [
        el('h2', { class: 'cartao__titulo' }, [
          titulo,
          ajuda ? botaoAjuda({ titulo, corpo: ajuda.corpo, formula: ajuda.formula }) : null,
        ]),
        descricao ? el('p', { class: 'central-secao__descricao' }, descricao) : null,
      ]),
      acao ?? null,
    ]),
    corpo,
  ]);
}

/**
 * Selo de tendência.
 *
 * A cor NUNCA sai do sinal do número: sai de `direcao`, que o servidor já
 * calculou sabendo se aquela métrica é "maior melhor" ou "menor melhor". É o
 * que impede a seta verde para cima em "auditorias atrasadas".
 *
 * Sem período anterior comparável, o selo diz isso em vez de inventar 0% —
 * "evite mostrar comparação quando não houver dados suficientes".
 */
export function selaTendencia(tendencia, { formato = (v) => inteiro(v) } = {}) {
  if (!tendencia || tendencia.direcao === null || tendencia.variacao === null) {
    return el('span', { class: 'tendencia tendencia--sem-base' }, 'sem período anterior');
  }

  const nomeIcone = { melhora: 'subindo', piora: 'descendo', estavel: 'estavel' }[tendencia.direcao];
  const sinal = tendencia.variacao > 0 ? '+' : tendencia.variacao < 0 ? '−' : '';

  return el('span', {
    class: `tendencia tendencia--${tendencia.direcao}`,
    title: `Período anterior: ${formato(tendencia.anterior)}`,
  }, [
    icone(nomeIcone, { tamanho: 14 }),
    el('span', {}, `${sinal}${formato(Math.abs(tendencia.variacao))}`),
  ]);
}

/**
 * Cartão de métrica.
 *
 * `href` transforma o cartão inteiro em atalho — a "navegação inteligente"
 * que a Central usava para nunca virar uma segunda tela de listagem: cada
 * número leva à lista que o explica, já filtrada. Sem ele, o cartão é só
 * leitura.
 *
 * `nomeIcone` é SEMÂNTICO (o que o número É: auditoria, loja, produto,
 * pessoa), nunca de ação — a seta de "abrir" já é acrescentada sozinha
 * quando há destino. Ver `components/ui/icones.js`.
 *
 * `ajuda` (opcional): `{ corpo: string[], formula? }` — mostra o
 * botão "?" no cabeçalho, explicando de onde o número vem (Central,
 * 17/10/2026). Quando presente, o cabeçalho sai do elemento clicável: um
 * `<details>` (o popover) dentro de um `<button>` é HTML inválido e o
 * navegador o achata de forma imprevisível, então o card vira um `<div>`
 * com o cabeçalho ao lado do corpo (que continua sendo o `<button>`/link) —
 * sem `ajuda`, a estrutura não muda em nada para os outros consumidores
 * (Agenda, Dashboard, Auditorias).
 */
export function metrica({
  rotulo, valor, tendencia, detalhe, modificador, formatoTendencia, href, aoNavegar, nomeIcone,
  tituloValor, ajuda,
}) {
  const cabecalho = el('span', { class: 'metrica__cabecalho' }, [
    el('span', { class: 'metrica__rotulo', title: rotulo }, rotulo),
    nomeIcone ? icone(nomeIcone, { tamanho: 16, classe: 'metrica__icone' }) : null,
    ajuda ? botaoAjuda({ titulo: rotulo, corpo: ajuda.corpo, formula: ajuda.formula }) : null,
  ]);

  const corpo = [
    // `title` opcional: quando `valor` é uma versão abreviada (ex.: "R$ 5,6
    // mil" no lugar de "R$ 5.616,80"), `tituloValor` carrega o número exato
    // como tooltip nativo — sem isso a abreviação perderia precisão sem
    // nenhum jeito de recuperá-la.
    el('strong', { class: 'metrica__valor', title: tituloValor }, valor),
    tendencia ? selaTendencia(tendencia, { formato: formatoTendencia }) : null,
    detalhe ? el('span', { class: 'sub' }, detalhe) : null,
  ];

  const classe = ['metrica', 'metrica--entra', modificador ? `metrica--${modificador}` : null]
    .filter(Boolean).join(' ');

  if (ajuda) {
    const miolo = href
      ? el('button', { class: 'metrica__corpo metrica__corpo--link', type: 'button', onclick: () => aoNavegar(href) },
        [...corpo, icone('avancar', { tamanho: 14, classe: 'metrica__seta' })])
      : el('div', { class: 'metrica__corpo' }, corpo);
    return el('div', { class: classe }, [cabecalho, miolo]);
  }

  if (!href) return el('div', { class: classe }, [cabecalho, ...corpo]);

  return el('button', {
    class: `${classe} metrica--link`,
    type: 'button',
    onclick: () => aoNavegar(href),
  }, [cabecalho, ...corpo, icone('avancar', { tamanho: 14, classe: 'metrica__seta' })]);
}

/**
 * Estado vazio dentro de um cartão — sempre com explicação, nunca em branco.
 * Delegado a `Estados.js`, a porta única de vazio/erro/sem permissão.
 */
export function vazio(mensagem) {
  return estadoVazio({ mensagem });
}

export default { secao, selaTendencia, metrica, vazio };
