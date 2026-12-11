import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { el, limpar } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import { estadoVazio, estadoErro, estadoCarregando } from '../../components/ui/Estados.js';
import appStore from '../../core/store.js';
import sessao from '../../services/sessao.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import { data as formatarData, rotuloTipo } from '../../utils/format.js';
import { rotuloSetor } from '../../utils/setores.js';
import { acaoDaAuditoria, agrupar, saudacao, terminouTudo } from './minhasAuditorias.js';

/**
 * Minhas auditorias — a tela inicial do Auditor (`services/inicio.js`).
 *
 * Responde uma pergunta só: "o que eu vou contar agora?". A auditoria de hoje
 * vem em destaque, com UM botão; as atrasadas que ainda estão abertas e as
 * próximas vêm abaixo. Antes ele caía em "Meu Desempenho": oito indicadores
 * antes de achar a auditoria, que nem era clicável, e a atrasada que ainda
 * estava em contagem simplesmente sumia.
 *
 * Contagem cega (RN-07): nada de saldo, custo ou divergência aqui — só loja,
 * horário, os setores dele e a situação de cada um. As regras de botão e de
 * agrupamento ficam em `minhasAuditorias.js` (testadas sem DOM).
 */

const ROTULO_PARTE = {
  PENDENTE: ['Não começou', 'selo--neutro'],
  EM_CONTAGEM: ['Contando', 'selo--info'],
  CONCLUIDA: ['Terminado', 'selo--ok'],
};

export default class MinhasAuditoriasPage extends PaginaAutenticada {
  #corpo = null;

  get titulo() {
    const nome = (appStore.get('usuario')?.nome ?? '').split(' ')[0];
    return nome ? `${saudacao()}, ${nome}` : saudacao();
  }

  get subtitulo() {
    return new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
      .format(new Date())
      .replace(/^./, (c) => c.toUpperCase());
  }

  /** "Nova auditoria" no cabeçalho, como na lista geral, para quem pode criar (18/11/2026). */
  get acoes() {
    if (!sessao.pode('auditoria.criar')) return [];
    return [el('a', { class: 'btn btn--destaque', href: '/auditorias/nova', 'data-rota': '' }, [
      icone('adicionar', { tamanho: 16 }), 'Nova auditoria',
    ])];
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'ma' }, estadoCarregando({ linhas: 4, altura: '3rem' }));
    return this.#corpo;
  }

  async aoMontar() {
    await this.#carregar();
  }

  async #carregar() {
    try {
      const { data } = await auditorias.minhas();
      this.#desenhar(data ?? []);
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(estadoErro({
        mensagem: mensagemDoErro(erro, 'Não foi possível carregar suas auditorias.'),
        aoTentarDeNovo: () => this.#carregar(),
      }));
    }
  }

  #desenhar(lista) {
    limpar(this.#corpo);

    if (!lista.length) {
      this.#corpo.append(estadoVazio({
        titulo: 'Nenhuma auditoria para você agora',
        mensagem: 'Quando o gestor escalar você em uma auditoria, ela aparece aqui.',
      }));
      return;
    }

    const { hoje, atrasadas, proximas } = agrupar(lista);
    // `append()` nativo transforma `null` no TEXTO "null" — seção vazia
    // devolve `null`, então o filtro é obrigatório (ver `anexar` em dom.js).
    this.#corpo.append(...[
      ...hoje.map((a) => this.#destaque(a)),
      this.#secao('Atrasadas, ainda abertas', atrasadas),
      this.#secao('Próximas', proximas),
    ].filter(Boolean));
  }

  /** A auditoria de hoje: cartão grande, um botão. */
  #destaque(a) {
    const acao = acaoDaAuditoria(a);
    return el('section', { class: 'ma-hoje', 'aria-label': `Hoje: ${a.loja}` }, [
      el('div', { class: 'ma-hoje__topo' }, [
        el('span', { class: 'ma-hoje__rotulo' }, 'Hoje'),
        this.#selo(a),
      ]),
      el('h2', { class: 'ma-hoje__loja' }, a.loja),
      el('p', { class: 'ma-hoje__info' }, [
        icone('data', { tamanho: 16 }),
        `${formatarData(a.data_prevista)} · ${rotuloTipo(a.tipo)} · ${a.numero}`,
      ]),
      this.#setores(a),
      acao.href && !terminouTudo(a)
        ? el('a', { class: 'btn btn--destaque btn--bloco ma-botao', href: acao.href, 'data-rota': '' }, [
            acao.rotulo, icone('avancar', { tamanho: 18 }),
          ])
        : el('p', { class: 'ma-hoje__espera' }, terminouTudo(a)
            ? 'Todos os setores terminaram. Quando o gestor encerrar a contagem, as divergências aparecem aqui.'
            : acao.espera),
      // Quem conduz a auditoria (equipe, saldo, recontagem, finalizar) vai direto à tela de gestão,
      // com o "Próximos passos" — o mesmo que o Gestor de Auditoria vê.
      sessao.pode('auditoria.equipe')
        ? el('a', { class: 'btn btn--secundario btn--bloco', href: `/auditorias/${a.id}`, 'data-rota': '' }, [
            icone('auditoria', { tamanho: 16 }), 'Gerenciar a auditoria',
          ])
        : null,
    ].filter(Boolean));
  }

  #secao(titulo, itens) {
    if (!itens.length) return null;
    return el('section', { class: 'ma-secao' }, [
      el('h2', { class: 'ma-secao__titulo' }, titulo),
      el('ul', { class: 'ma-lista' }, itens.map((a) => el('li', {}, this.#item(a)))),
    ]);
  }

  #item(a) {
    const acao = acaoDaAuditoria(a);
    const conteudo = [
      el('div', { class: 'ma-item__texto' }, [
        el('span', { class: 'sub' }, formatarData(a.data_prevista)),
        el('strong', {}, a.loja),
        a.meus_setores.length
          ? el('span', { class: 'sub' }, `Setores: ${a.meus_setores.map((s) => rotuloSetor(s)).join(', ')}`)
          : null,
        this.#selo(a),
      ]),
      acao.href
        ? el('span', { class: 'ma-item__acao' }, [acao.rotulo, icone('avancar', { tamanho: 16 })])
        : null,
    ];
    return acao.href
      ? el('a', { class: 'ma-item ma-item--clicavel', href: acao.href, 'data-rota': '' }, conteudo)
      : el('div', { class: 'ma-item' }, conteudo);
  }

  /** O que acontece com esta auditoria, em uma palavra. */
  #selo(a) {
    const acao = acaoDaAuditoria(a);
    if (acao.espera) {
      const iniciada = a.status === 'PREPARANDO' || a.grupo !== 'PROXIMA';
      return el('span', { class: 'selo selo--neutro' }, iniciada ? 'Aguardando o gestor' : 'Agendada');
    }
    if (['CONTAGEM_FINALIZADA', 'EM_ANALISE'].includes(a.status)) {
      return el('span', { class: 'selo selo--atencao' }, 'Divergências');
    }
    return el('span', { class: `selo ${a.status === 'EM_RECONTAGEM' ? 'selo--atencao' : 'selo--info'}` },
      a.status === 'EM_RECONTAGEM' ? 'Recontagem' : 'Em contagem');
  }

  /**
   * Os setores da auditoria e como está cada um. Setores livres (03/11/2026):
   * todos, não só os dele — o estado é o do setor; quem já bipou num setor
   * vê a própria parte.
   */
  #setores(a) {
    if (!a.meus_setores.length) return null;
    return el('div', { class: 'ma-hoje__setores' }, [
      el('span', { class: 'ma-hoje__legenda' }, a.meus_setores.length > 1 ? 'Setores' : 'Setor'),
      el('ul', { class: 'ma-chips' }, a.meus_setores.map((s) => {
        const estado = s.setor_status === 'CONCLUIDA' ? 'CONCLUIDA' : (s.minha_parte ?? s.setor_status ?? 'PENDENTE');
        const [rotulo] = ROTULO_PARTE[estado] ?? ROTULO_PARTE.PENDENTE;
        return el('li', { class: `ma-chip ma-chip--${estado.toLowerCase()}` }, [
          el('strong', {}, rotuloSetor(s)), el('span', {}, rotulo),
        ]);
      })),
    ]);
  }
}
