import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { el, anexar, limpar } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { mensagemDoErro } from '../../services/erros.js';
import notificacaoApi from '../../services/api/notificacaoApi.js';
import { ROTULO_CATEGORIA, ROTULO_PRIORIDADE, COR_PRIORIDADE } from '../../components/notificacoes/comuns.js';
import sessao from '../../services/sessao.js';

const ROTULO_CANAL = Object.freeze({ EMAIL: 'E-mail', WHATSAPP: 'WhatsApp', PUSH: 'Push' });

/**
 * "O que você recebe" — leitura, não configuração.
 *
 * Até uma entrega anterior, esta tela era onde CADA USUÁRIO escolhia os
 * próprios canais. Isso mudou por decisão do usuário (não reabrir): a regra
 * administrativa (aba "Regras de envio", `notificacao.regras_gerenciar`)
 * passou a ser ABSOLUTA — a preferência pessoal não controla mais nenhum
 * canal externo. Por isso a tela virou consulta: mostra o que cada evento
 * está configurado para entregar a você, sem controle nenhum aqui — mudar é
 * responsabilidade de quem administra as regras.
 *
 * Continua fora de `ConfiguracoesPage.js` e sem exigir permissão: é "o que é
 * meu" (o que EU recebo), do mesmo jeito que "Alterar senha" é sobre a
 * própria conta — só que agora sem escrita.
 */
export default class PreferenciasNotificacaoPage extends PaginaAutenticada {
  #corpo = null;
  #dados = null;

  get titulo() {
    return 'O que você recebe';
  }

  get subtitulo() {
    return 'Os canais de cada evento são definidos pela administração, em Notificações > Regras de envio.';
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha preferencias-pagina' }, this.#renderSkeleton());
    return this.#corpo;
  }

  #renderSkeleton() {
    return el('div', { class: 'pilha', 'aria-busy': 'true' }, [
      ...Array.from({ length: 3 }, () => el('section', { class: 'cartao' }, [
        blocoSkeleton({ altura: '1rem', largura: '25%' }),
        el('div', { style: { marginTop: 'var(--e-3)' } }, [
          blocoSkeleton({ altura: '2.5rem' }),
          el('div', { style: { marginTop: 'var(--e-2)' } }, blocoSkeleton({ altura: '2.5rem' })),
        ]),
      ])),
    ]);
  }

  async aoMontar() {
    await this.#carregar();
  }

  async #carregar() {
    try {
      this.#dados = await notificacaoApi.preferencias();
      this.#renderizar();
    } catch (erro) {
      this.#renderErro(erro);
    }
  }

  #renderErro(erro) {
    limpar(this.#corpo);
    anexar(this.#corpo, [
      el('section', { class: 'cartao central-erro' }, [
        icone('alerta', { tamanho: 32, classe: 'central-erro__icone' }),
        el('div', {}, [
          el('h2', { class: 'cartao__titulo' }, 'Não foi possível carregar suas preferências'),
          el('p', { class: 'texto-suave' },
            mensagemDoErro(erro, 'Tente novamente em alguns instantes.')),
        ]),
        el('button', {
          class: 'btn btn--primario', type: 'button', onclick: () => this.#carregar(),
        }, 'Tentar novamente'),
      ]),
    ]);
  }

  /** Selo somente leitura — verde quando o canal chega, cinza quando não. */
  #seloCanal(rotulo, habilitado) {
    return el('span', {
      class: `selo-canal ${habilitado ? 'selo-canal--ligado' : 'selo-canal--desligado'}`,
    }, [
      icone(habilitado ? 'confirmar' : 'fechar', { tamanho: 12 }),
      ` ${rotulo}`,
    ]);
  }

  #renderAvisoAdmin() {
    if (!sessao.pode('notificacao.regras_gerenciar')) return null;
    return el('p', { class: 'aviso' }, [
      'Você pode alterar quem recebe cada evento e por quais canais em ',
      el('a', { href: '/notificacoes/regras', 'data-rota': '' }, 'Regras de envio'),
      '.',
    ]);
  }

  #renderEvento(evento) {
    return el('div', { class: 'preferencia-evento' }, [
      el('div', { class: 'preferencia-evento__texto' }, [
        el('div', { class: 'preferencia-evento__topo' }, [
          el('strong', {}, evento.nome ?? evento.descricao),
          el('span', { class: `selo selo--${COR_PRIORIDADE[evento.prioridade]}` },
            ROTULO_PRIORIDADE[evento.prioridade]),
        ]),
        el('span', { class: 'campo-dica' }, evento.descricao),
        evento.obrigatorio
          ? el('span', { class: 'preferencia-evento__obrigatorio' }, [
              icone('senha', { tamanho: 12 }),
              ' Crítico — sempre entregue por todos os canais aplicáveis.',
            ])
          : null,
        evento.podeVariarPorAuditoria
          ? el('span', { class: 'campo-dica' },
              'Pode variar conforme seu papel em cada auditoria (participante ou responsável).')
          : null,
      ]),
      el('div', { class: 'preferencia-evento__canais' }, [
        this.#seloCanal('Central', true),
        ...evento.canais.map((c) => this.#seloCanal(ROTULO_CANAL[c.canal] ?? c.canal, c.habilitado)),
      ]),
    ]);
  }

  #renderCategoria(bloco) {
    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, ROTULO_CATEGORIA[bloco.categoria] ?? bloco.categoria),
      el('div', { class: 'preferencias-eventos' },
        bloco.eventos.map((evento) => this.#renderEvento(evento))),
    ]);
  }

  #renderizar() {
    limpar(this.#corpo);
    anexar(this.#corpo, [
      this.#renderAvisoAdmin(),
      ...this.#dados.categorias.map((bloco) => this.#renderCategoria(bloco)),
    ]);
  }
}
