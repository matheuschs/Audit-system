import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { el, limpar } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import sessao from '../../services/sessao.js';
import { saudacaoDeFim } from './minhasAuditorias.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import contagemApi from '../../services/api/contagemApi.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * S07 — Todos os setores concluídos.
 *
 * Estado derivado: nenhuma rota nova. Reaproveita `GET /auditorias/:id`,
 * `GET /auditorias/:id/contagem/areas` (mesmas duas respostas da S01) e
 * `GET /auditorias/:id/contagem/progresso` (para saber se ainda há
 * `pendencias` — códigos não identificados — antes de declarar "tudo
 * pronto"). Resumo agregado sem valores/divergência: a contagem cega (RN-07)
 * vale até aqui, o Auditor nunca vê o resultado da apuração.
 *
 * O Auditor não tem `auditoria.finalizar_contagem` — quem encerra a
 * contagem inteira é o gestor. Esta tela só sinaliza que o trabalho do
 * Auditor terminou, sem oferecer uma ação que ele não pode executar.
 */
export default class SetoresConcluidosPage extends PaginaAutenticada {
  #auditoria = null;
  #progresso = null;
  #totais = { total: 0, skus_esperados: 0, skus_contados: 0 };
  #corpo = null;

  get titulo() { return this.#auditoria?.setores_atribuidos ? 'Sua parte terminou' : 'Setores concluídos'; }

  get subtitulo() {
    if (!this.#auditoria) return null;
    return `${this.#auditoria.numero} — ${this.#auditoria.loja.nome_loja}`;
  }

  get acoes() {
    return [
      el('a', {
        class: 'btn btn--primario',
        href: `/auditorias/${this.props.params.id}`, 'data-rota': '',
      }, 'Voltar à auditoria'),
    ];
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha setores-pagina' }, el('p', { class: 'sub' }, 'Carregando…'));
    return this.#corpo;
  }

  async aoMontar() {
    await this.#carregar();
  }

  async #carregar() {
    try {
      const id = this.props.params.id;
      const [auditoria, progressoPorArea, progresso] = await Promise.all([
        auditorias.obter(id),
        contagemApi.progressoPorArea(id),
        contagemApi.progresso(id).catch(() => null),
      ]);

      this.#auditoria = auditoria;
      this.#progresso = progresso;

      const setores = this.#combinar(auditoria.areas ?? [], progressoPorArea.areas ?? []);
      const algumNaoConcluido = setores.some((s) => s.status !== 'CONCLUIDA');

      if (algumNaoConcluido) {
        this.props.router.navegar(`/auditorias/${id}/setores`, { substituir: true });
        return;
      }

      this.#totais = this.#combinarTotais(setores);
      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(
        el('p', { class: 'login__erro' }, mensagemDoErro(erro, 'Não foi possível carregar os setores.')),
      );
    }
  }

  #combinar(areas, progresso) {
    const progressoPorId = new Map(progresso.map((p) => [p.id, p]));
    return [...areas]
      .sort((a, b) => a.ordem - b.ordem || Number(a.id) - Number(b.id))
      .map((area) => {
        const p = progressoPorId.get(area.id);
        return {
          id: area.id,
          nome: area.nome,
          // Setores atribuídos: terminou o que é DELE, mesmo que um colega ainda
          // conte o mesmo setor.
          status: this.#auditoria.setores_atribuidos ? (area.minha_parte ?? area.status) : area.status,
          skus_esperados: p?.total_previsto ?? 0,
          skus_contados: p?.total_contado ?? 0,
        };
      });
  }

  #combinarTotais(setores) {
    return {
      total: setores.length,
      skus_esperados: setores.reduce((soma, s) => soma + s.skus_esperados, 0),
      skus_contados: setores.reduce((soma, s) => soma + s.skus_contados, 0),
    };
  }

  #renderizar() {
    const sub = this.elemento?.querySelector('.pagina-sub');
    if (sub) { sub.textContent = this.subtitulo ?? ''; sub.hidden = !this.subtitulo; }

    const titulo = this.elemento?.querySelector('.pagina-titulo');
    if (titulo) titulo.textContent = this.titulo;

    limpar(this.#corpo);
    this.#corpo.append(
      ...[this.#renderConfirmacao(), this.#renderResumo(), this.#renderPendencias()].filter(Boolean),
    );
  }

  #renderConfirmacao() {
    if (this.#auditoria.setores_atribuidos) {
      const ehAuditor = (sessao.temPerfil('AUDITOR') || sessao.temPerfil('AJUDANTE')) && !sessao.pode('auditoria.finalizar_contagem');
      return el('section', { class: 'cartao setor-concluido__confirmacao' }, [
        icone('confirmar', { tamanho: 40, classe: 'setor-concluido__icone' }),
        el('h2', { class: 'cartao__titulo' }, 'Obrigado! Tudo o que você contou foi enviado.'),
        el('p', { class: 'sub' }, saudacaoDeFim()),
        el('a', {
          class: 'btn btn--primario', 'data-rota': '',
          href: ehAuditor ? '/minhas-auditorias' : `/auditorias/${this.#auditoria.id}`,
        }, ehAuditor ? 'Voltar para Minhas auditorias' : 'Voltar à auditoria'),
      ]);
    }

    return el('section', { class: 'cartao setor-concluido__confirmacao' }, [
      icone('confirmar', { tamanho: 40, classe: 'setor-concluido__icone' }),
      el('h2', { class: 'cartao__titulo' }, 'Todos os setores foram concluídos!'),
      el('p', { class: 'sub' },
        'Sua contagem terminou. O gestor vai revisar e encerrar a auditoria.'),
    ]);
  }

  #renderResumo() {
    if (this.#auditoria.setores_atribuidos) {
      // Contagem cega (RN-07): só quantos setores e quantos produtos — nada de
      // total esperado nem de resultado.
      return el('section', { class: 'cartao' }, [
        el('h2', { class: 'cartao__titulo' }, 'O que você contou'),
        el('div', { class: 'metricas' }, [
          el('div', { class: 'metrica' }, [
            el('span', { class: 'metrica__rotulo' }, this.#totais.total > 1 ? 'Setores' : 'Setor'),
            el('strong', { class: 'metrica__valor' }, String(this.#totais.total)),
          ]),
          el('div', { class: 'metrica' }, [
            el('span', { class: 'metrica__rotulo' }, 'Produtos nos seus setores'),
            el('strong', { class: 'metrica__valor' }, String(this.#totais.skus_contados)),
          ]),
        ]),
      ]);
    }

    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Resumo da contagem'),
      el('div', { class: 'metricas' }, [
        el('div', { class: 'metrica' }, [
          el('span', { class: 'metrica__rotulo' }, 'Setores concluídos'),
          el('strong', { class: 'metrica__valor' }, String(this.#totais.total)),
        ]),
        el('div', { class: 'metrica' }, [
          el('span', { class: 'metrica__rotulo' }, 'SKUs contadas'),
          el('strong', { class: 'metrica__valor' },
            `${this.#totais.skus_contados} de ${this.#totais.skus_esperados}`),
        ]),
      ]),
    ]);
  }

  #renderPendencias() {
    const pendencias = Number(this.#progresso?.pendencias ?? 0);
    if (pendencias === 0) return null;

    return el('section', { class: 'cartao' }, [
      el('p', { class: 'aviso aviso--atencao' }, [
        `Existem ${pendencias} leitura(s) com código não reconhecido nesta auditoria. `,
        sessao.pode('auditoria.finalizar_contagem')
          ? el('a', {
              href: `/auditorias/${this.#auditoria.id}/contagem/pendencias`, 'data-rota': '',
            }, 'Resolver antes de encerrar')
          : 'O gestor precisa resolvê-las antes de encerrar a contagem.',
      ]),
    ]);
  }
}
