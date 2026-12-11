import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { el, limpar } from '../../utils/dom.js';
import { data as formatarData, numero } from '../../utils/format.js';
import { icone } from '../../components/ui/icones.js';
import { abas } from '../../components/ui/Abas.js';
import { metrica } from '../../components/ui/Metricas.js';
import { barraFiltros } from '../../components/ui/filtros.js';
import { estadoErro, estadoVazio } from '../../components/ui/Estados.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import toast from '../../components/ui/Toast.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import { resultado as resultadoApi } from '../../services/api/resultadoApi.js';
import sessao from '../../services/sessao.js';
import { abrirEdicaoDeQuantidade, STATUS_AJUSTE } from '../divergencias/editarQuantidade.js';
import { mensagemDoErro } from '../../services/erros.js';
import {
  auditoresDosItens, colunasDosItens, comSinal, filtrarItens, iniciais, rotuloDoSetor,
  visaoPorAuditor, visaoPorSetor,
} from './mapeamentoVisoes.js';

/**
 * Mapeamento da auditoria (`/auditorias/:id/mapeamento`): por SKU, o saldo
 * importado, quanto foi bipado, a divergência e quem bipou em que setor — o
 * mesmo que a planilha de gerenciamento (botão "Exportar"), na tela.
 *
 * Três visões sobre os mesmos dados: por SKU, por setor e por auditor. Existe do
 * fim da contagem em diante (RN-49); antes disso o servidor recusa e a tela
 * mostra o motivo. Enquanto a auditoria não é FINALIZADA o mapeamento é parcial e
 * a tela o relê sozinha, para a equipe ver onde estão as divergências e como elas
 * mudam a cada edição da recontagem. A divergência é a do resultado apurado, a
 * mesma da tela de divergências — não é recalculada aqui.
 */

const ATUALIZAR_A_CADA_MS = 15_000;

function pessoa(nome, extra) {
  return el('span', { class: 'mp-pessoa' }, [
    el('span', { class: 'mp-avatar', 'aria-hidden': 'true' }, iniciais(nome)),
    nome,
    extra ? el('span', { class: 'mp-pessoa__qtd' }, extra) : null,
  ]);
}

function chipOnde(setor, unidades, livres) {
  return el('span', { class: 'mp-onde', title: rotuloDoSetor(setor, livres) }, [
    el('span', { class: 'mp-onde__setor' }, rotuloDoSetor(setor, livres, { curto: true })),
    el('span', { class: 'mp-onde__qtd' }, `${numero(unidades)} un`),
  ]);
}

/**
 * No celular o sistema vira cada linha em cartão e usa `data-label` como
 * rótulo do campo (styles/dados.css); sem ele o campo aparece sem nome.
 */
function rotular(celulas, colunas) {
  celulas.forEach((td, i) => td.setAttribute('data-label', colunas[i].rotulo));
  return celulas;
}

/**
 * Tabela com linhas que abrem um detalhe logo abaixo. Com `aoClicarLinha`, clicar na linha
 * (fora da seta de detalhes) abre a recontagem daquele produto.
 */
function tabelaExpansivel({ colunas, linhas, rotuloLinha, aoClicarLinha }) {
  const corpo = el('tbody');

  for (const linha of linhas) {
    rotular(linha.celulas, colunas);
    const detalhe = el('tr', { class: 'mp-detalhe', hidden: true }, [
      el('td', { colspan: String(colunas.length + 1) }, linha.detalhe()),
    ]);
    const botao = el('button', {
      class: 'mp-toggle', type: 'button', 'aria-expanded': 'false',
      'aria-label': `Ver detalhes de ${rotuloLinha(linha)}`,
      onclick: () => {
        const aberto = botao.getAttribute('aria-expanded') === 'true';
        botao.setAttribute('aria-expanded', String(!aberto));
        detalhe.hidden = aberto;
      },
    }, icone('entrar', { tamanho: 16 }));

    const clicavel = aoClicarLinha && linha.produto_id;
    const principal = el('tr', clicavel ? {
      class: 'mp-linha-clicavel', tabindex: '0', role: 'button',
      'aria-label': `Recontar ${rotuloLinha(linha)}`,
      title: 'Clique para recontar este produto',
      onclick: (e) => {
        if (e.target.closest('button, a, input, select')) return;
        aoClicarLinha(linha);
      },
      onkeydown: (e) => {
        if (e.target !== e.currentTarget || !['Enter', ' '].includes(e.key)) return;
        e.preventDefault();
        aoClicarLinha(linha);
      },
    } : {}, [el('td', { class: 'mp-col-toggle' }, botao), ...linha.celulas]);
    corpo.append(principal, detalhe);
  }

  return el('div', { class: 'tabela-wrapper' }, el('div', { class: 'tabela__scroll' }, el('table', { class: 'tabela' }, [
    el('thead', {}, el('tr', {}, [
      el('th', { 'aria-label': 'Detalhes' }),
      ...colunas.map((c) => el('th', { class: c.direita ? 'ta-direita' : '' }, c.rotulo)),
    ])),
    corpo,
  ])));
}

function tabelaSimples(colunas, linhas) {
  return el('div', { class: 'tabela-wrapper' }, el('div', { class: 'tabela__scroll' }, el('table', { class: 'tabela' }, [
    el('thead', {}, el('tr', {}, colunas.map((c) => el('th', { class: c.direita ? 'ta-direita' : '' }, c.rotulo)))),
    el('tbody', {}, linhas.map((cels) => el('tr', {}, rotular(cels, colunas)))),
  ])));
}

/** Falta em vermelho, sobra em âmbar, conforme sem destaque: cor e sinal juntos. */
function seloDivergencia(div) {
  if (div === 0) return el('span', { class: 'mp-qtd' }, '0');
  return el('span', {
    class: `selo ${div < 0 ? 'selo--erro' : 'selo--atencao'}`, title: div < 0 ? 'Falta' : 'Sobra',
  }, comSinal(div));
}

const celulaQtd = (n) => el('td', { class: 'ta-direita' }, el('span', { class: 'mp-qtd' }, numero(n)));

export default class MapeamentoPage extends PaginaAutenticada {
  #dados = null;
  #filtros = { q: '', usuarioId: '', coluna: '', divergentes: false };
  #temporizadorAtualizacao = null;
  #atualizadoEm = null;
  #aviso = null;
  #aba = 'sku';
  #barra = null;
  #painel = null;
  #corpo = null;
  #botaoExportar = null;

  get #auditoriaId() {
    return this.props.params.id;
  }

  get #livres() {
    return this.#dados.auditoria.setores_livres;
  }

  get titulo() {
    return 'Mapeamento da auditoria';
  }

  get subtitulo() {
    if (!this.#dados) return 'Carregando…';
    const { numero: numeroAuditoria, loja, parcial, finalizada_em: finalizadaEm } = this.#dados.auditoria;
    const situacao = parcial ? 'em andamento' : `finalizada em ${formatarData(finalizadaEm)}`;
    return `${numeroAuditoria} — ${loja.nome_loja} (${loja.codigo_loja}) · ${situacao}`;
  }

  get acoes() {
    // O botão só vale depois que os dados chegam: é deles que sai o número da
    // auditoria no nome do arquivo. `acoes` é lido UMA VEZ pelo AppShell, antes
    // do carregamento, então a referência fica guardada para ser liberada.
    this.#botaoExportar = el('button', {
      class: 'btn btn--destaque btn--exportar', type: 'button', disabled: true,
      onclick: () => this.#exportar(),
    }, [icone('baixar', { tamanho: 18 }), 'Exportar']);

    return [
      this.#botaoExportar,
      el('a', {
        class: 'btn btn--primario', href: `/auditorias/${this.#auditoriaId}`, 'data-rota': '',
      }, [icone('voltar'), 'Voltar à auditoria']),
    ];
  }

  renderConteudo() {
    this.#aviso = el('p', { class: 'aviso aviso--atencao', role: 'status', hidden: true });
    this.#corpo = el('div', { class: 'mp-corpo' }, blocoSkeleton({ altura: '12rem' }));
    return el('div', { class: 'pilha fa-pagina' }, [this.#aviso, this.#corpo]);
  }

  async aoMontar() {
    this.aoDestruir(() => clearInterval(this.#temporizadorAtualizacao));
    await this.#carregar();
    this.#temporizadorAtualizacao = setInterval(() => this.#atualizar(), ATUALIZAR_A_CADA_MS);
  }

  /**
   * Relê o mapeamento enquanto a auditoria não é finalizada e redesenha só se algo mudou:
   * redesenhar à toa fecharia as linhas que a pessoa abriu. Falha de rede passageira é
   * ignorada; o próximo ciclo tenta de novo.
   */
  async #atualizar() {
    if (!this.#dados?.auditoria.parcial || document.hidden) return;
    try {
      const novos = await auditorias.mapeamento(this.#auditoriaId);
      const mudou = JSON.stringify([novos.itens, novos.totais, novos.auditoria.status])
        !== JSON.stringify([this.#dados.itens, this.#dados.totais, this.#dados.auditoria.status]);
      this.#dados = novos;
      this.#atualizadoEm = new Date();
      if (mudou) this.#renderizar();
      this.#desenharAviso();
    } catch { /* tenta no próximo ciclo */ }
  }

  #desenharAviso() {
    const parcial = this.#dados.auditoria.parcial;
    this.#aviso.hidden = !parcial;
    if (!parcial) return;
    const hora = (this.#atualizadoEm ?? new Date()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    this.#aviso.textContent = 'Mapeamento parcial: a auditoria ainda está em andamento e os números mudam a cada '
      + `edição da recontagem. Esta tela se atualiza sozinha (última leitura às ${hora}).`;
  }

  async #carregar() {
    try {
      this.#dados = await auditorias.mapeamento(this.#auditoriaId);
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(estadoErro({
        mensagem: mensagemDoErro(erro, 'Não foi possível carregar o mapeamento desta auditoria.'),
        aoTentarDeNovo: () => {
          limpar(this.#corpo);
          this.#corpo.append(blocoSkeleton({ altura: '12rem' }));
          this.#carregar();
        },
      }));
      return;
    }

    // O nome da loja só chega agora; o `AppShell` deixa o nó `.pagina-sub` no
    // DOM justamente para este caso (ver AppShell.render).
    const sub = this.elemento?.querySelector('.pagina-sub');
    if (sub) { sub.textContent = this.subtitulo; sub.hidden = false; }
    if (this.#botaoExportar) this.#botaoExportar.disabled = false;

    this.#atualizadoEm = new Date();
    this.#desenharAviso();
    this.#renderizar();
  }

  async #exportar() {
    this.#botaoExportar.disabled = true;
    try {
      const { numero: numeroAuditoria, parcial } = this.#dados.auditoria;
      await auditorias.baixarMapeamento(this.#auditoriaId, `${numeroAuditoria}${parcial ? '-parcial' : ''}`);
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível gerar a planilha.'));
    } finally {
      this.#botaoExportar.disabled = false;
    }
  }

  #renderizar() {
    limpar(this.#corpo);

    if (!this.#dados.itens.length) {
      this.#corpo.append(estadoVazio({
        titulo: 'Sem itens apurados',
        mensagem: 'Esta auditoria não tem itens apurados para mapear.',
      }));
      return;
    }

    this.#painel = el('div', { class: 'mp-painel', id: 'painel-mapeamento', role: 'tabpanel' });
    this.#corpo.append(
      this.#renderKpis(),
      this.#renderFiltros(),
      el('div', { class: 'mp-aba' }),
      this.#painel,
    );
    this.#desenhar();
  }

  #renderKpis() {
    const t = this.#dados.totais;
    return el('div', { class: 'metricas' }, [
      metrica({
        rotulo: 'Saldo importado', valor: numero(t.saldo_importado), nomeIcone: 'produto',
        detalhe: `${numero(t.skus_no_saldo)} SKUs no saldo`,
      }),
      metrica({
        rotulo: 'Total bipado', valor: numero(t.total_bipado), nomeIcone: 'auditoria',
        detalhe: `${numero(t.skus_bipados)} SKUs bipados · líquido de estorno`,
      }),
      metrica({
        rotulo: 'Faltas', valor: comSinal(t.faltas), modificador: 'erro', detalhe: `em ${t.skus_com_falta} SKUs`,
      }),
      metrica({
        rotulo: 'Sobras', valor: comSinal(t.sobras), modificador: 'atencao', detalhe: `em ${t.skus_com_sobra} SKUs`,
      }),
    ]);
  }

  #renderFiltros() {
    const itens = this.#dados.itens;
    const busca = el('input', {
      type: 'search', class: 'campo', placeholder: 'Buscar por SKU ou descrição…', 'aria-label': 'Buscar SKU',
    });
    const quem = el('select', { class: 'campo', 'aria-label': 'Filtrar por quem bipou' }, [
      el('option', { value: '' }, 'Todos os auditores'),
      ...auditoresDosItens(itens).map((a) => el('option', { value: a.usuario_id }, a.auditor)),
    ]);
    const onde = el('select', { class: 'campo', 'aria-label': 'Filtrar por setor' }, [
      el('option', { value: '' }, 'Todos os setores'),
      ...colunasDosItens(itens).map((c) => el('option', { value: c.chave }, rotuloDoSetor(c, this.#livres))),
    ]);

    const divergentes = el('select', { class: 'campo', 'aria-label': 'Filtrar por divergência' }, [
      el('option', { value: '' }, 'Todos os SKUs'),
      el('option', { value: 'sim' }, 'Só com divergência'),
    ]);

    // O redesenho (a tela se atualiza sozinha) recria os campos: devolve o que a pessoa tinha escolhido.
    busca.value = this.#filtros.q;
    quem.value = this.#filtros.usuarioId;
    onde.value = this.#filtros.coluna;
    divergentes.value = this.#filtros.divergentes ? 'sim' : '';
    this.#filtros.usuarioId = quem.value;
    this.#filtros.coluna = onde.value;

    const mudou = () => {
      Object.assign(this.#filtros, {
        q: busca.value.trim(), usuarioId: quem.value, coluna: onde.value, divergentes: divergentes.value === 'sim',
      });
      this.#barra.atualizar();
      this.#desenhar();
    };
    let temporizador;
    busca.addEventListener('input', () => {
      clearTimeout(temporizador);
      temporizador = setTimeout(mudou, 250);
    });
    this.aoDestruir(() => clearTimeout(temporizador));
    quem.addEventListener('change', mudou);
    onde.addEventListener('change', mudou);
    divergentes.addEventListener('change', mudou);

    this.#barra = barraFiltros({
      campos: [busca, quem, onde, divergentes],
      estado: this.#filtros,
      aoLimpar: () => {
        busca.value = ''; quem.value = ''; onde.value = ''; divergentes.value = '';
        mudou();
      },
    });
    return this.#barra.elemento;
  }

  #desenhar() {
    const { itens, parcial } = filtrarItens(this.#dados.itens, this.#filtros);
    const porSetor = visaoPorSetor(itens);
    const porAuditor = visaoPorAuditor(itens);

    this.#corpo.querySelector('.mp-aba').replaceChildren(abas({
      rotulo: 'Visões do mapeamento',
      idPainel: 'painel-mapeamento',
      ativa: this.#aba,
      aoTrocar: (chave) => { this.#aba = chave; this.#desenhar(); },
      itens: [
        { chave: 'sku', rotulo: 'Por SKU', contador: itens.length },
        { chave: 'setor', rotulo: 'Por setor', contador: porSetor.length },
        { chave: 'auditor', rotulo: 'Por auditor', contador: porAuditor.length },
      ],
    }));

    let conteudo;
    if (this.#aba === 'sku' ? !itens.length : !porSetor.length) {
      conteudo = el('p', { class: 'mp-vazio' }, 'Nada encontrado com esses filtros.');
    } else if (this.#aba === 'sku') {
      conteudo = this.#visaoSku(itens, parcial);
    } else if (this.#aba === 'setor') {
      conteudo = this.#visaoSetor(porSetor);
    } else {
      conteudo = this.#visaoAuditor(porAuditor);
    }

    this.#painel.replaceChildren(
      conteudo,
      el('p', { class: 'mp-nota' }, [
        'Unidades líquidas de estorno: o que foi estornado sai de quem bipou a leitura original. Divergência é a do resultado apurado (negativo é falta, positivo é sobra).',
        parcial && this.#aba === 'sku'
          ? ' Com filtro de auditor ou coluna o bipado é só do recorte, então saldo e divergência (do SKU inteiro) ficam ocultos.'
          : '',
      ].join('')),
    );
  }

  /**
   * Quem pode editar a quantidade (recontagem) agora: as mesmas regras da tela de Divergências
   * (setores livres, permissão e status da auditoria). O Auditor também (RN-58).
   */
  get #podeRecontar() {
    const a = this.#dados?.auditoria;
    return Boolean(a?.setores_livres)
      && (sessao.pode('auditoria.ajustar_quantidade') || sessao.pode('auditoria.analisar'))
      && STATUS_AJUSTE.includes(a?.status);
  }

  /** Abre o pop-up de recontagem do produto; ao salvar, o mapeamento é relido. */
  async #recontar(produtoId) {
    let item;
    try {
      ({ item } = await resultadoApi.item(this.#auditoriaId, produtoId));
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível abrir o produto para recontagem.'));
      return;
    }
    await abrirEdicaoDeQuantidade({
      auditoriaId: this.#auditoriaId,
      linha: item,
      aoSalvar: async () => {
        this.#dados = await auditorias.mapeamento(this.#auditoriaId);
        this.#atualizadoEm = new Date();
        this.#renderizar();
        this.#desenharAviso();
      },
    });
  }

  /** SKU → saldo, quanto foi bipado, divergência, onde foi achado e quem o bipou. */
  #visaoSku(itens, parcial) {
    const livres = this.#livres;
    const linhas = itens.map((item) => ({
      sku: item.sku,
      produto_id: item.produto_id,
      celulas: [
        el('td', {}, el('div', { class: 'mp-nome' }, [
          el('strong', {}, item.descricao),
          el('span', { class: 'mp-codigo' }, [
            el('span', { class: 'sub mono' }, item.sku),
            item.saldo_importado === 0 ? el('span', { class: 'selo selo--neutro' }, 'Fora do saldo') : null,
          ]),
          item.observacao && !parcial ? el('span', { class: 'sub mp-obs' }, item.observacao) : null,
        ])),
        el('td', { class: 'ta-direita' }, parcial ? '—' : numero(item.saldo_importado)),
        celulaQtd(item.total_bipado),
        el('td', { class: 'ta-direita' }, parcial ? '—' : seloDivergencia(item.divergencia)),
        el('td', {}, item.leituras.length
          ? el('div', { class: 'mp-chips' }, item.leituras.map((l) => chipOnde(l, l.unidades, livres)))
          : el('span', { class: 'sub' }, 'Ninguém bipou')),
        el('td', {}, item.leituras.length
          ? el('div', { class: 'mp-pessoas' }, visaoPorAuditor([item]).map((p) => pessoa(p.auditor, `${numero(p.unidades)} un`)))
          : el('span', { class: 'sub' }, '—')),
      ],
      detalhe: () => (!item.leituras.length
        ? el('p', { class: 'mp-vazio' }, 'Nenhum bipe neste SKU.')
        : tabelaSimples(
          [{ rotulo: 'Setor' }, { rotulo: 'Quem bipou' }, { rotulo: 'Unidades', direita: true }],
          item.leituras.map((l) => [
            el('td', {}, rotuloDoSetor(l, livres)),
            el('td', {}, pessoa(l.auditor)),
            celulaQtd(l.unidades),
          ]),
        )),
    }));

    return tabelaExpansivel({
      rotuloLinha: (l) => `SKU ${l.sku}`,
      colunas: [
        { rotulo: 'Produto' }, { rotulo: 'Saldo', direita: true }, { rotulo: 'Bipado', direita: true },
        { rotulo: 'Divergência', direita: true }, { rotulo: 'Onde foi bipado' }, { rotulo: 'Quem bipou' },
      ],
      linhas,
      // Recontagem direto do mapeamento: só visão por SKU e só enquanto a quantidade pode ser editada.
      aoClicarLinha: this.#podeRecontar ? (l) => this.#recontar(l.produto_id) : null,
    });
  }

  /** Setor → o que tem nele e quem o contou. */
  #visaoSetor(setores) {
    const livres = this.#livres;
    const linhas = setores.map((s) => ({
      setor: s,
      celulas: [
        el('td', {}, el('strong', {}, rotuloDoSetor(s, livres))),
        el('td', { class: 'ta-direita' }, numero(s.skus)),
        celulaQtd(s.unidades),
        el('td', {}, el('div', { class: 'mp-pessoas' },
          s.pessoas.map((p) => pessoa(p.auditor, `${numero(p.unidades)} un`)))),
      ],
      detalhe: () => tabelaSimples(
        [{ rotulo: 'SKU' }, { rotulo: 'Produto' }, { rotulo: 'Quem bipou' }, { rotulo: 'Unidades', direita: true }],
        s.leituras.map((l) => [
          el('td', { class: 'mono' }, l.sku),
          el('td', {}, l.descricao),
          el('td', {}, pessoa(l.auditor)),
          celulaQtd(l.unidades),
        ]),
      ),
    }));

    return tabelaExpansivel({
      rotuloLinha: (l) => rotuloDoSetor(l.setor, livres),
      colunas: [
        { rotulo: 'Setor' }, { rotulo: 'SKUs', direita: true }, { rotulo: 'Unidades', direita: true },
        { rotulo: 'Quem bipou' },
      ],
      linhas,
    });
  }

  /** Auditor → por onde passou e o que bipou. */
  #visaoAuditor(pessoas) {
    const livres = this.#livres;
    const linhas = pessoas.map((p) => ({
      pessoa: p,
      celulas: [
        el('td', {}, pessoa(p.auditor)),
        el('td', {}, el('div', { class: 'mp-chips' }, p.setores.map((s) => chipOnde(s, s.unidades, livres)))),
        el('td', { class: 'ta-direita' }, numero(p.skus)),
        celulaQtd(p.unidades),
      ],
      detalhe: () => tabelaSimples(
        [{ rotulo: 'SKU' }, { rotulo: 'Produto' }, { rotulo: 'Setor' }, { rotulo: 'Unidades', direita: true }],
        p.leituras.map((l) => [
          el('td', { class: 'mono' }, l.sku),
          el('td', {}, l.descricao),
          el('td', {}, rotuloDoSetor(l, livres)),
          celulaQtd(l.unidades),
        ]),
      ),
    }));

    return tabelaExpansivel({
      rotuloLinha: (l) => l.pessoa.auditor,
      colunas: [
        { rotulo: 'Quem' }, { rotulo: 'Onde bipou' }, { rotulo: 'SKUs', direita: true },
        { rotulo: 'Unidades', direita: true },
      ],
      linhas,
    });
  }
}
