import { el, anexar, limpar } from '../../utils/dom.js';
import { botaoIcone, icone } from '../ui/icones.js';
import { relativo } from '../../utils/format.js';
import notificacaoApi from '../../services/api/notificacaoApi.js';
import { aoMudar, notificarMudanca } from '../../services/notificacoesBus.js';
import { ICONE_CATEGORIA } from './comuns.js';

/**
 * O sino da topbar: contador de não lidas + painel com as mais recentes.
 *
 * Construído como função, não como classe `Component`, pelo mesmo motivo de
 * `Logo.js` e do `#menuUsuario()` que este componente fica ao lado de: quem
 * chama (`AppShell`) já é um `Component` com `ouvir`/`aoDestruir` prontos, e
 * este elemento vive DENTRO do array de filhos de `el('header', …)` — não é
 * montado em separado, então não precisa do próprio ciclo de vida `mount`.
 *
 * A mecânica do painel (abre/fecha, clique fora, Esc, seta) é a mesma de
 * `#menuUsuario()`, de propósito: é o único padrão de dropdown que já existe
 * no projeto, e duplicar a lógica com pequenas diferenças seria pior que
 * repetir a mesma.
 *
 * @param {object} pagina  a instância de `PaginaAutenticada` (dá `ouvir`,
 *   `aoDestruir`, `props.router`) — não uma referência ao DOM.
 */
export function montarSinoNotificacoes(pagina) {
  const badge = el('span', { class: 'sino-badge', hidden: true });
  const corpo = el('div', { class: 'sino-painel__corpo' });

  const painel = el('div', { class: 'sino-painel', hidden: true, role: 'menu' }, [
    el('div', { class: 'sino-painel__cabecalho' }, [
      el('strong', {}, 'Notificações'),
      el('button', {
        class: 'sino-painel__marcar-todas',
        type: 'button',
        role: 'menuitem',
        onclick: () => marcarTodasLidas(),
      }, 'Marcar todas como lidas'),
    ]),
    corpo,
    el('a', {
      class: 'sino-painel__rodape', href: '/notificacoes', 'data-rota': '', role: 'menuitem',
    }, 'Ver todas'),
  ]);

  const botao = botaoIcone({
    nome: 'notificacao',
    rotulo: 'Notificações',
    classe: 'btn-icone--claro sino-botao',
    'aria-haspopup': 'true',
    'aria-expanded': 'false',
    onclick: (e) => {
      e.stopPropagation();
      const abrindo = painel.hidden;
      painel.hidden = !abrindo;
      botao.setAttribute('aria-expanded', String(abrindo));
      if (abrindo) carregarPainel();
    },
  });

  const wrapper = el('div', { class: 'sino', onclick: (e) => e.stopPropagation() }, [
    botao, badge, painel,
  ]);

  function fechar() {
    painel.hidden = true;
    botao.setAttribute('aria-expanded', 'false');
  }

  pagina.ouvir(document, 'click', fechar);
  pagina.ouvir(document, 'keydown', (e) => {
    if (e.key === 'Escape') fechar();
  });
  pagina.ouvir(painel, 'keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const itens = [...painel.querySelectorAll('[role="menuitem"]')];
    const atual = itens.indexOf(document.activeElement);
    const proximo = e.key === 'ArrowDown'
      ? itens[(atual + 1) % itens.length]
      : itens[(atual - 1 + itens.length) % itens.length];
    proximo?.focus();
  });

  async function atualizarBadge() {
    try {
      const dados = await notificacaoApi.contador();
      const total = dados.nao_lidas ?? 0;
      badge.hidden = total === 0;
      badge.textContent = total > 99 ? '99+' : String(total);
      badge.title = total === 0 ? 'Nenhuma nova notificação' : `${total} não lida(s)`;
    } catch {
      // Falha de rede não derruba a topbar — o sino só não atualiza desta vez.
      // A próxima varredura (ou a próxima navegação, que remonta o shell)
      // tenta de novo.
    }
  }

  async function carregarPainel() {
    limpar(corpo);
    corpo.append(el('p', { class: 'sino-painel__estado' }, 'Carregando…'));

    try {
      const resposta = await notificacaoApi.listar({ aba: 'TODAS', limite: 6 });
      limpar(corpo);

      if (!resposta.data.length) {
        corpo.append(el('p', { class: 'sino-painel__estado' }, 'Nenhuma nova notificação'));
        return;
      }
      anexar(corpo, resposta.data.map((n) => renderItem(n)));
    } catch {
      limpar(corpo);
      corpo.append(el('p', { class: 'sino-painel__estado' }, 'Não foi possível carregar agora.'));
    }
  }

  function renderItem(n) {
    return el('button', {
      class: ['sino-item', n.lida ? null : 'sino-item--nao-lida'].filter(Boolean).join(' '),
      type: 'button',
      role: 'menuitem',
      onclick: () => abrirNotificacao(n),
    }, [
      icone(ICONE_CATEGORIA[n.categoria] ?? 'notificacao', { tamanho: 18, classe: 'sino-item__icone' }),
      el('span', { class: 'sino-item__texto' }, [
        el('strong', {}, n.titulo),
        el('span', { class: 'sino-item__resumo' }, n.resumo),
        el('span', { class: 'sino-item__quando' }, relativo(n.created_at)),
      ]),
      n.lida ? null : el('span', { class: 'sino-item__ponto', 'aria-hidden': 'true' }),
    ]);
  }

  async function abrirNotificacao(n) {
    fechar();
    if (!n.lida) {
      atualizarBadge();
      notificacaoApi.marcarLida(n.id).then(notificarMudanca).catch(() => {});
    }
    if (n.url) pagina.props.router.navegar(n.url);
  }

  async function marcarTodasLidas() {
    try {
      await notificacaoApi.marcarTodasLidas();
      notificarMudanca();
      await Promise.all([atualizarBadge(), carregarPainel()]);
    } catch {
      // silencioso: o botão continua disponível para nova tentativa.
    }
  }

  atualizarBadge();
  // Chega perto do intervalo de drenagem do worker (30s) sem martelar o
  // servidor a cada foco de aba — o suficiente para o número não ficar
  // visivelmente desatualizado numa sessão longa.
  const intervalo = setInterval(atualizarBadge, 45_000);
  pagina.aoDestruir(() => clearInterval(intervalo));
  // Reage na hora a uma leitura feita em OUTRO lugar (a central completa,
  // `/notificacoes`) — sem isso o contador só se corrigiria no próximo ciclo
  // do intervalo acima.
  pagina.aoDestruir(aoMudar(document, atualizarBadge));

  return wrapper;
}

export default montarSinoNotificacoes;
