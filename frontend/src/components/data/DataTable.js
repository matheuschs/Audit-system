import Component from '../../core/Component.js';
import { el, limpar } from '../../utils/dom.js';
import { linhaSkeleton } from '../ui/Skeleton.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * Tabela de dados com paginação por cursor.
 *
 * No celular cada linha vira um cartão — não uma tabela com scroll lateral.
 * O auditor consulta essas telas em pé, no estoque, e tabela rolando de lado
 * é inutilizável nessa situação. O CSS faz a troca via `data-label`.
 *
 * `colunas`: [{ chave, rotulo, alinhamento?, render?(linha), classe? }]
 */
export default class DataTable extends Component {
  #corpo = null;
  #rodape = null;
  #estado = { linhas: [], cursor: null, temMais: false, carregando: false };

  constructor(props) {
    super(props);
    this.colunas = props.colunas;
    this.carregar = props.carregar; // (cursor) => Promise<{data, meta}>
    this.aoClicarLinha = props.aoClicarLinha ?? null;
    this.vazio = props.vazio ?? 'Nenhum registro encontrado.';
  }

  render() {
    this.#corpo = el('tbody', { class: 'tabela__corpo' });
    this.#rodape = el('div', { class: 'tabela__rodape' });

    const tabela = el('table', { class: 'tabela' }, [
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          this.colunas.map((c) =>
            // `classe` já era documentada no JSDoc do componente e aplicada
            // ao `<td>` (linha ~124), mas nunca ao `<th>` — para uma coluna
            // com largura fixa (ex. `width` por classe), o cabeçalho ficava
            // sem a mesma largura da célula e o alinhamento desmontava.
            el('th', {
              class: [c.classe, c.alinhamento === 'direita' ? 'ta-direita' : null]
                .filter(Boolean).join(' ') || null,
            }, c.rotulo),
          ),
        ),
      ),
      this.#corpo,
    ]);

    return el('div', { class: 'tabela-wrapper' }, [
      el('div', { class: 'tabela__scroll' }, tabela),
      this.#rodape,
    ]);
  }

  async aoMontar() {
    await this.recarregar();
  }

  /** As linhas já carregadas, na ordem da tela (cópia: quem navega item a item não altera a tabela). */
  get linhas() {
    return [...this.#estado.linhas];
  }

  /** Há mais páginas para carregar. */
  get temMais() {
    return this.#estado.temMais;
  }

  /** Carrega a próxima página (o mesmo que o botão "Carregar mais"). */
  async carregarMais() {
    if (this.#estado.temMais) await this.#buscar();
  }

  /** Recomeça da primeira página — usado ao trocar filtros. */
  async recarregar() {
    this.#estado = { linhas: [], cursor: null, temMais: false, carregando: false };
    limpar(this.#corpo);
    await this.#buscar();
  }

  /**
   * Refaz a lista com os mesmos filtros, sem piscar: as linhas antigas ficam
   * na tela até as novas chegarem, a quantidade já carregada é mantida (se o
   * usuário tinha aberto 3 páginas, continua com 3) e a rolagem não volta ao
   * topo. Usado quando algo mudou por trás da tabela — ex.: o item acabou de
   * ser justificado e some do filtro "faltam justificar". Se a busca falhar,
   * a lista continua como estava.
   */
  async atualizar() {
    if (this.#estado.carregando) return;
    const quantas = Math.max(this.#estado.linhas.length, 1);
    this.#estado.carregando = true;
    try {
      const linhas = [];
      let cursor = null;
      let temMais = false;
      do {
        // eslint-disable-next-line no-await-in-loop -- cada página depende do cursor da anterior.
        const resposta = await this.carregar(cursor);
        linhas.push(...(resposta?.data ?? []));
        cursor = resposta?.meta?.cursor ?? null;
        temMais = Boolean(resposta?.meta?.tem_mais);
      } while (temMais && linhas.length < quantas);

      const rolagem = window.scrollY;
      limpar(this.#corpo);
      for (const linha of linhas) this.#corpo.append(this.#renderLinha(linha));
      this.#estado = { linhas, cursor, temMais, carregando: true };
      window.scrollTo(0, rolagem);
    } catch {
      // mantém a lista que já estava na tela
    } finally {
      this.#estado.carregando = false;
      this.#renderRodape();
    }
  }

  async #buscar() {
    if (this.#estado.carregando) return;
    this.#estado.carregando = true;
    // Só a primeira página (não "carregar mais") mostra skeleton — nesse
    // caso o corpo está vazio e a espera é mais perceptível; "carregar mais"
    // já tem linhas na tela, o rodapé ("Carregando…") já avisa o suficiente.
    const primeiraPagina = this.#estado.linhas.length === 0;
    if (primeiraPagina) this.#mostrarSkeleton();
    this.#renderRodape();

    try {
      const resposta = await this.carregar(this.#estado.cursor);
      const linhas = resposta?.data ?? [];

      if (primeiraPagina) limpar(this.#corpo);
      this.#estado.linhas.push(...linhas);
      this.#estado.cursor = resposta?.meta?.cursor ?? null;
      this.#estado.temMais = Boolean(resposta?.meta?.tem_mais);

      for (const linha of linhas) this.#corpo.append(this.#renderLinha(linha));
    } catch (erro) {
      if (primeiraPagina) limpar(this.#corpo);
      this.#corpo.append(
        el('tr', {}, el('td', { colspan: this.colunas.length, class: 'tabela__erro' },
          mensagemDoErro(erro, 'Não foi possível carregar os dados.'))),
      );
      this.#estado.temMais = false;
    } finally {
      this.#estado.carregando = false;
      this.#renderRodape();
    }
  }

  #mostrarSkeleton() {
    for (let i = 0; i < 5; i += 1) this.#corpo.append(linhaSkeleton(this.colunas.length));
  }

  #renderLinha(linha) {
    const tr = el('tr', {
      class: this.aoClicarLinha ? 'tabela__linha--clicavel' : null,
      tabindex: this.aoClicarLinha ? 0 : null,
      onclick: this.aoClicarLinha ? () => this.aoClicarLinha(linha) : null,
      onkeydown: this.aoClicarLinha
        ? (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              this.aoClicarLinha(linha);
            }
          }
        : null,
    });

    for (const coluna of this.colunas) {
      const conteudo = coluna.render ? coluna.render(linha) : linha[coluna.chave] ?? '—';
      tr.append(
        el(
          'td',
          {
            // Alimenta o rótulo do modo cartão no celular.
            dataset: { label: coluna.rotulo },
            class: [coluna.classe, coluna.alinhamento === 'direita' ? 'ta-direita' : null]
              .filter(Boolean)
              .join(' ') || null,
          },
          conteudo,
        ),
      );
    }
    return tr;
  }

  #renderRodape() {
    limpar(this.#rodape);

    if (this.#estado.carregando) {
      this.#rodape.append(el('span', { class: 'tabela__status' }, 'Carregando…'));
      return;
    }

    if (!this.#estado.linhas.length) {
      this.#rodape.append(el('p', { class: 'estado-vazio-inline' }, this.vazio));
      return;
    }

    this.#rodape.append(
      el('span', { class: 'tabela__status' },
        `${this.#estado.linhas.length} registro${this.#estado.linhas.length === 1 ? '' : 's'}`),
    );

    if (this.#estado.temMais) {
      this.#rodape.append(
        el('button', {
          class: 'btn btn--secundario btn--pequeno',
          type: 'button',
          onclick: () => this.#buscar(),
        }, 'Carregar mais'),
      );
    }
  }
}
