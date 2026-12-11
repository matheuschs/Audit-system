import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { el, anexar, limpar } from '../../utils/dom.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { campoTexto, campoSelecao } from '../../components/ui/campos.js';
import toast from '../../components/ui/Toast.js';
import { mensagemDoErro } from '../../services/erros.js';
import notificacaoApi from '../../services/api/notificacaoApi.js';

const ROTULO_CANAL = Object.freeze({ PUSH: 'Push', EMAIL: 'E-mail', WHATSAPP: 'WhatsApp' });
const ROTULO_STATUS = Object.freeze({
  PENDENTE: 'Na fila', ENVIANDO: 'Enviando', ENVIADA: 'Enviada',
  FALHOU: 'Falhou', DESCARTADA: 'Sem contato',
});
const COR_STATUS = Object.freeze({
  ENVIADA: 'ok', FALHOU: 'critico', DESCARTADA: 'neutro', PENDENTE: 'medio', ENVIANDO: 'medio',
});
const TAMANHO = 50;

const opcoes = (mapa) => Object.entries(mapa).map(([valor, rotulo]) => ({ valor, rotulo }));
const dataLocal = (d) => new Date(d).toLocaleString('pt-BR');

/**
 * Histórico administrativo de envios — responde "o que saiu, para quem e o que
 * falhou", com filtros e um resumo que mostra quem mais recebe e-mail. Destinos
 * vêm mascarados do servidor. Só `notificacao.regras_gerenciar`.
 */
export default class EnviosNotificacaoPage extends PaginaAutenticada {
  #corpo = null;
  #filtros = { canal: 'EMAIL', status: '', busca: '', de: '', ate: '' };
  #pagina = 0;
  #resumo = null;
  #lista = null; // { data, total }
  #areaResumo = null;
  #areaLista = null;

  get titulo() { return 'Envios de notificação'; }

  get subtitulo() {
    return 'O que o sistema enviou, para quem, e o que falhou. Destinos aparecem mascarados.';
  }

  renderConteudo() {
    this.#areaResumo = el('div', {}, blocoSkeleton({ altura: '5rem' }));
    this.#areaLista = el('div', {}, blocoSkeleton({ altura: '12rem' }));
    this.#corpo = el('div', { class: 'pilha' }, [
      this.#renderFiltros(), this.#areaResumo, this.#areaLista,
    ]);
    return this.#corpo;
  }

  async aoMontar() { await this.#carregar(); }

  #renderFiltros() {
    const canal = campoSelecao({
      rotulo: 'Canal', nome: 'canal', vazio: 'Todos', opcoes: opcoes(ROTULO_CANAL), valor: this.#filtros.canal,
    });
    const status = campoSelecao({
      rotulo: 'Situação', nome: 'status', vazio: 'Todas', opcoes: opcoes(ROTULO_STATUS), valor: this.#filtros.status,
    });
    const busca = campoTexto({ rotulo: 'Destinatário', nome: 'busca', placeholder: 'Nome da pessoa' });
    const de = campoTexto({ rotulo: 'De', nome: 'de', tipo: 'date' });
    const ate = campoTexto({ rotulo: 'Até', nome: 'ate', tipo: 'date' });

    const aplicar = () => {
      this.#filtros = {
        canal: canal.input.value, status: status.input.value, busca: busca.input.value.trim(),
        de: de.input.value, ate: ate.input.value,
      };
      this.#pagina = 0;
      this.#carregar();
    };
    [canal, status, de, ate].forEach((c) => { c.input.onchange = aplicar; });
    busca.input.onkeydown = (e) => { if (e.key === 'Enter') aplicar(); };
    busca.input.onblur = aplicar;

    return el('div', { class: 'cartao' }, el('div', {
      style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(11rem,1fr));gap:.75rem',
    }, [canal.elemento, status.elemento, busca.elemento, de.elemento, ate.elemento]));
  }

  #params() {
    const f = {};
    Object.entries(this.#filtros).forEach(([k, v]) => { if (v) f[k] = v; });
    return f;
  }

  async #carregar() {
    const f = this.#params();
    try {
      const [resumo, lista] = await Promise.all([
        notificacaoApi.resumoEnvios({ de: f.de, ate: f.ate }),
        notificacaoApi.listarEnvios({ ...f, limite: TAMANHO, offset: this.#pagina * TAMANHO }),
      ]);
      this.#resumo = resumo;
      this.#lista = lista;
      this.#renderResumo();
      this.#renderLista();
    } catch (erro) {
      limpar(this.#areaLista);
      anexar(this.#areaLista, el('p', { class: 'campo-dica' },
        mensagemDoErro(erro, 'Não foi possível carregar os envios.')));
    }
  }

  #renderResumo() {
    const soma = (fn) => this.#resumo.porStatus.filter(fn).reduce((t, l) => t + l.total, 0);
    const kpi = (rotulo, valor, cor) => el('div', { class: 'cartao' }, [
      el('div', { class: 'campo-dica' }, rotulo),
      el('div', { class: cor ? `selo selo--${cor}` : '', style: 'font-size:1.6rem;font-weight:700' }, String(valor)),
    ]);
    const lista = (titulo, linhas) => el('div', { class: 'cartao' }, [
      el('div', { class: 'campo-dica' }, titulo),
      linhas.length
        ? el('ol', { style: 'margin:.25rem 0 0;padding-left:1.1rem' }, linhas.map((l) => el('li', { style: 'overflow-wrap:anywhere' }, l)))
        : el('p', { class: 'campo-dica' }, 'Sem e-mails no período.'),
    ]);

    limpar(this.#areaResumo);
    anexar(this.#areaResumo, el('div', {
      style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(13rem,1fr));gap:.75rem',
    }, [
      kpi('E-mails enviados', soma((l) => l.canal === 'EMAIL' && l.status === 'ENVIADA'), 'ok'),
      kpi('Falharam', soma((l) => l.status === 'FALHOU'), 'critico'),
      kpi('Na fila', soma((l) => ['PENDENTE', 'ENVIANDO'].includes(l.status)), 'medio'),
      kpi('Sem contato', soma((l) => l.status === 'DESCARTADA'), 'neutro'),
      lista('Quem mais recebe e-mail', this.#resumo.topDestinatarios.map((d) => `${d.nome} — ${d.total}`)),
      lista('Eventos que mais enviam e-mail', this.#resumo.topEventos.map((e) => `${e.tipo} — ${e.total}`)),
    ]));
  }

  #renderLista() {
    const { data, total } = this.#lista;
    limpar(this.#areaLista);
    if (!data.length) {
      anexar(this.#areaLista, el('div', { class: 'cartao' },
        el('p', { class: 'campo-dica' }, 'Nenhum envio encontrado com esses filtros.')));
      return;
    }

    const linhas = data.map((l) => el('tr', {}, [
      el('td', { class: 'campo-dica' }, dataLocal(l.createdAt)),
      el('td', {}, l.destinatarioNome),
      el('td', {}, ROTULO_CANAL[l.canal] ?? '—'),
      el('td', {}, [
        el('div', {}, l.assunto ?? l.titulo),
        el('div', { class: 'campo-dica' }, l.tipo),
      ]),
      el('td', {}, [
        el('span', { class: `selo selo--${COR_STATUS[l.status] ?? 'medio'}` }, ROTULO_STATUS[l.status] ?? '—'),
        l.mensagemErro ? el('div', { class: 'campo-dica' }, l.mensagemErro) : null,
      ]),
      el('td', { class: 'campo-dica' }, l.destinoMascarado ?? '—'),
      el('td', {}, l.status === 'FALHOU' && l.envioId
        ? el('button', {
            class: 'btn btn--secundario', type: 'button',
            onclick: (e) => this.#reenviar(l.envioId, e.currentTarget),
          }, 'Reenviar')
        : null),
    ]));

    const paginas = Math.ceil(total / TAMANHO);
    anexar(this.#areaLista, el('div', { class: 'cartao' }, [
      el('div', { style: 'overflow-x:auto' }, el('table', { class: 'regras-tabela-alvos' }, [
        el('thead', {}, el('tr', {}, ['Quando', 'Destinatário', 'Canal', 'Mensagem', 'Situação', 'Destino', '']
          .map((t) => el('th', {}, t)))),
        el('tbody', {}, linhas),
      ])),
      el('div', { style: 'display:flex;gap:.75rem;align-items:center;margin-top:.75rem' }, [
        el('button', {
          class: 'btn btn--secundario', type: 'button', disabled: this.#pagina === 0,
          onclick: () => { this.#pagina -= 1; this.#carregar(); },
        }, 'Anterior'),
        el('span', { class: 'campo-dica' }, `Página ${this.#pagina + 1} de ${paginas} · ${total} envios`),
        el('button', {
          class: 'btn btn--secundario', type: 'button', disabled: this.#pagina + 1 >= paginas,
          onclick: () => { this.#pagina += 1; this.#carregar(); },
        }, 'Próxima'),
      ]),
    ]));
  }

  async #reenviar(id, botao) {
    botao.disabled = true;
    try {
      await notificacaoApi.reenviarEnvio(id);
      toast.sucesso('Envio devolvido à fila.');
      await this.#carregar();
    } catch (erro) {
      botao.disabled = false;
      toast.erro(mensagemDoErro(erro, 'Não foi possível reenviar.'));
    }
  }
}
