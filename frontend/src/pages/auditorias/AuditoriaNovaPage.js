import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { aplicarErrosDaApi } from '../../components/ui/campos.js';
import { el, limpar } from '../../utils/dom.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import { lojas as lojasApi, produtos as produtosApi } from '../../services/api/cadastroApi.js';
import { listarTudo } from '../../services/api/listagemCompleta.js';
import toast from '../../components/ui/Toast.js';
import { ErroHttp } from '../../services/http.js';
import { usuarios as usuariosApi } from '../../services/api/usuariosApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import appStore from '../../core/store.js';
import sessao from '../../services/sessao.js';
import {
  PASSOS, conduzirSozinhoPorPadrao, passoConfirmacao, passoDadosGerais, passoEquipe, passoEscopo,
} from './novaAuditoriaPassos.js';
import { novaAuditoriaResumo } from './novaAuditoriaResumo.js';
import { pendenciaDeSetores } from './novaAuditoriaSetores.js';
import { ehLojaVD } from '../../utils/setores.js';

/**
 * T10 — Nova Auditoria.
 *
 * Validada como mockup em `/mockups/auditorias/nova` (aprovado) antes de
 * substituir esta tela. Composição nova (wizard de 3 passos + painel
 * "Resumo da auditoria"), dados e integração 100% reais — nenhum dado
 * mockado sobrevive aqui.
 *
 * Preservado da tela anterior (formulário único — não regride nada que já
 * funcionava):
 *  - `POST /auditorias` com o mesmo payload (mesmos 9 campos aceitos);
 *  - carga de lojas via `GET /lojas?status=ATIVA` (`loja.listar`);
 *  - erro de validação por campo via `aplicarErrosDaApi` (`erro.detalhes`) —
 *    agora aplicado no PASSO certo, não só no formulário único;
 *  - navegação ao detalhe da auditoria recém-criada após sucesso
 *    (`router.navegar('/auditorias/:id', {substituir:true})`);
 *  - "Cancelar" volta para `/auditorias`.
 *
 * Novo nesta versão:
 *  - wizard de 3 passos (Dados gerais → Escopo → Confirmação) com trilha de
 *    progresso, reaproveitando o padrão real de `ImportacaoPage.js`
 *    (`#passo`/`#irPara(n)` + a classe `.passos` de `dados.css`);
 *  - painel lateral "Resumo da auditoria", que reage a cada campo;
 *  - tipo CICLICA (a tela anterior só oferecia GERAL/PARCIAL/DIRIGIDA) com
 *    campo de categoria condicional, alimentado por
 *    `GET /produtos/categorias?loja_id=` — catálogo é por loja, então a
 *    busca só roda depois que a loja é escolhida no passo 1 (`#aoMudarLoja`);
 *  - "Próximo" do passo 1 fica desabilitado até loja + tipo + data (e
 *    categoria, se cíclica) estarem preenchidos.
 *
 * Por que NÃO tem passo "Participantes": `POST /auditorias` não aceita esse
 * campo — quem cria a auditoria já entra automaticamente como participante
 * GESTOR (efeito do backend, `auditoriaService.criar`); a equipe adicional
 * se define depois, via `POST /auditorias/:id/participantes` (T12). O passo
 * "Confirmação" avisa isso explicitamente.
 */

const TIPOS = [
  { valor: 'GERAL', rotulo: 'Geral (todos os produtos)' },
  { valor: 'PARCIAL', rotulo: 'Parcial' },
  { valor: 'CICLICA', rotulo: 'Cíclica (por categoria)' },
  { valor: 'DIRIGIDA', rotulo: 'Dirigida' },
];

export default class AuditoriaNovaPage extends PaginaAutenticada {
  #passo = 0;
  #trilha = null;
  #corpo = null;
  #resumo = null;
  #alerta = null;
  #botaoVoltar = null;
  #botaoAvancar = null;
  #camposPorPasso = [null, null, null, null];
  #lojas = [];
  #categorias = [];
  // Candidatos a auditor (passo 3): usuários ativos, sem os Gestores de Loja.
  #usuarios = [];

  // Mesmo shape do payload de `POST /auditorias` (`auditoria.schema.js`,
  // `camposAuditoria`) — objeto mutado em lugar por cada passo.
  #estado = {
    loja_id: '', tipo: 'GERAL', categorias: [], data_prevista: '',
    descricao: '',
    observacoes: '', auditores: [],
    // Uma pessoa só conduz e conta (RN-71): marcado enquanto nenhum outro auditor foi escolhido
    // (ao escolher, o passo Equipe desmarca; a pessoa pode remarcar).
    conduzir_sozinho: conduzirSozinhoPorPadrao(sessao.pode('auditoria.contar')),
    // Setores livres: [{ nome, linha }] — opcionais, sempre enviados (mesmo
    // vazio), o que cria a auditoria contada por setores.
    setores: [],
  };

  get titulo() {
    return 'Nova auditoria';
  }

  get subtitulo() {
    return 'Cadastre uma nova auditoria em poucos passos.';
  }

  renderConteudo() {
    this.#trilha = el('ol', { class: 'passos aud-nova__trilha' });
    this.#corpo = el('div', { class: 'cartao aud-nova__passo' });
    this.#alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });
    // Closure (`() => this.#lojas`), não o array direto: `aoMontar` ainda não
    // rodou quando este painel nasce, e `this.#lojas` troca de referência
    // quando `GET /lojas` responde — a função sempre lê o valor atual.
    this.#resumo = novaAuditoriaResumo(() => this.#lojas, TIPOS, () => this.#usuarios);

    const pagina = el('div', { class: 'aud-nova' }, [
      this.#trilha,
      el('div', { class: 'aud-nova__grade' }, [
        el('div', { class: 'pilha' }, [this.#alerta, this.#corpo]),
        this.#resumo.elemento,
      ]),
    ]);

    this.#irPara(0);
    return pagina;
  }

  async aoMontar() {
    // Lojas carregam já no mount; categorias NÃO — o catálogo de produtos é
    // por loja (migration 1700000032_produtos_por_loja.js), então as
    // categorias só existem depois que a pessoa escolhe a loja no passo 1
    // (`#aoMudarLoja`, disparado pelo `change` do campo `loja_id`). Sem
    // lojas a tela é inutilizável (mesmo aviso que a versão anterior já
    // dava).
    try {
      this.#lojas = await listarTudo(lojasApi.listar, { status: 'ATIVA' });
      if (!this.#lojas.length) {
        this.#mostrarErro({ mensagem: 'Nenhuma loja ativa cadastrada. Cadastre uma loja antes.' });
      }
    } catch (erro) {
      this.#mostrarErro(erro);
    }
    // Candidatos a auditor para o passo 3. Falhar aqui não bloqueia a tela: o
    // passo avisa e a equipe pode ser montada depois, na tela de detalhe.
    try {
      const data = await listarTudo(usuariosApi.listar, { ativo: true });
      this.#usuarios = data.filter((u) => !u.vinculos?.some((v) => v.perfil === 'GESTOR_LOJA'));
    } catch {
      this.#usuarios = [];
    }
    // Lojas só chegam depois deste `aoMontar` assíncrono — o passo 1 (o
    // único que usa a lista) é redesenhado para o select deixar de estar
    // vazio. O painel de resumo não precisa ser recriado: ele lê
    // `this.#lojas` pela closure a cada `atualizar()`.
    this.#resumo.atualizar(this.#estado);
    if (this.#passo === 0) this.#irPara(0);
  }

  /**
   * Categorias são POR LOJA (catálogo de produtos não é mais global) — só dá
   * para saber quais existem depois que a pessoa escolhe a loja no passo 1.
   * Troca de loja relimpa a categoria escolhida (uma categoria da loja
   * anterior pode nem existir na nova) e busca de novo.
   */
  async #aoMudarLoja() {
    this.#categorias = [];
    this.#estado.categorias = [];
    if (!this.#estado.loja_id) {
      if (this.#passo === 0) this.#irPara(0);
      return;
    }
    try {
      const { data } = await produtosApi.categorias();
      this.#categorias = data;
    } catch {
      // Falha ao buscar categorias não mostra alerta: só bloqueia o tipo
      // CICLICA, que é uma escolha entre quatro — não impede criar a
      // auditoria dos outros três tipos.
    }
    if (this.#passo === 0) this.#irPara(0);
  }

  #renderTrilha() {
    limpar(this.#trilha);
    PASSOS.forEach((rotulo, indice) => {
      this.#trilha.append(
        el('li', {
          class: 'passos__item',
          'aria-current': indice === this.#passo ? 'step' : null,
          dataset: { estado: indice < this.#passo ? 'concluido' : indice === this.#passo ? 'atual' : 'futuro' },
        }, [
          el('span', { class: 'passos__numero' },
            indice < this.#passo ? '✓' : String(indice + 1)),
          rotulo,
        ]),
      );
    });
  }

  /** Loja, tipo e data são os três campos que o backend exige de verdade —
   * "Avançar" do passo 1 fica desabilitado até eles existirem, e a categoria
   * some da lista de exigências assim que o tipo deixa de ser CICLICA. */
  #passo1Completo() {
    const precisaCategoria = this.#estado.tipo === 'CICLICA';
    return Boolean(
      this.#estado.loja_id && this.#estado.tipo && this.#estado.data_prevista
      && (!precisaCategoria || this.#estado.categorias.length > 0),
    );
  }

  #irPara(passo) {
    this.#passo = passo;
    this.#renderTrilha();
    this.#resumo.atualizar(this.#estado);
    limpar(this.#corpo);
    this.#alerta.hidden = true;

    let conteudo;
    if (passo === 0) {
      const { elemento, campos } = passoDadosGerais(this.#estado, () => this.#aoMudarCampo(), {
        lojas: this.#lojas, tipos: TIPOS, categorias: this.#categorias,
        aoMudarLoja: () => this.#aoMudarLoja(),
      });
      this.#camposPorPasso[0] = campos;
      conteudo = elemento;
    } else if (passo === 1) {
      const { elemento, campos } = passoEscopo(this.#estado, () => this.#aoMudarCampo(), {
        comRack: ehLojaVD(this.#lojas.find((l) => l.id === this.#estado.loja_id)?.canal),
      });
      this.#camposPorPasso[1] = campos;
      conteudo = elemento;
    } else if (passo === 2) {
      const { elemento, campos } = passoEquipe(this.#estado, () => this.#aoMudarCampo(), {
        usuarios: this.#usuarios, usuarioAtualId: appStore.get('usuario')?.id ?? null,
        podeConduzir: sessao.pode('auditoria.contar'),
      });
      this.#camposPorPasso[2] = campos;
      conteudo = elemento;
    } else {
      this.#camposPorPasso[3] = null;
      conteudo = passoConfirmacao(this.#estado, this.#lojas, TIPOS, this.#usuarios);
    }

    this.#corpo.append(
      el('h2', { class: 'cartao__titulo' }, PASSOS[passo]),
      conteudo,
      this.#renderAcoes(),
    );
  }

  #aoMudarCampo() {
    this.#resumo.atualizar(this.#estado);
    if (this.#botaoAvancar) {
      const pendencia = this.#pendencia();
      this.#botaoAvancar.disabled = Boolean(pendencia);
      this.#botaoAvancar.title = pendencia ?? '';
    }
  }

  /** O que falta para o passo atual poder avançar, ou `null`. */
  #pendencia() {
    if (this.#passo === 0) return this.#passo1Completo() ? null : 'Preencha loja, tipo e data.';
    if (this.#passo >= 1) return pendenciaDeSetores(this.#estado);
    return null;
  }

  #renderAcoes() {
    const ultimo = this.#passo === PASSOS.length - 1;

    this.#botaoVoltar = el('button', {
      type: 'button', class: 'btn btn--secundario',
      onclick: () => (this.#passo === 0
        ? this.props.router.navegar('/auditorias')
        : this.#irPara(this.#passo - 1)),
    }, this.#passo === 0 ? 'Cancelar' : 'Voltar');

    this.#botaoAvancar = el('button', {
      type: 'button',
      class: `btn ${ultimo ? 'btn--destaque' : 'btn--primario'}`,
      disabled: Boolean(this.#pendencia()),
      onclick: () => (ultimo ? this.#enviar() : this.#irPara(this.#passo + 1)),
    }, ultimo ? 'Criar auditoria' : 'Próximo');

    return el('div', { class: 'formulario__acoes aud-nova__acoes' }, [
      this.#botaoVoltar, this.#botaoAvancar,
    ]);
  }

  async #enviar() {
    this.#alerta.hidden = true;
    this.#botaoAvancar.disabled = true;
    this.#botaoAvancar.textContent = 'Criando…';

    const dados = {
      loja_id: this.#estado.loja_id,
      tipo: this.#estado.tipo,
      data_prevista: this.#estado.data_prevista,
      usa_areas: true,
      // Sempre presente, mesmo vazio: é o que liga os setores livres no servidor.
      setores: this.#estado.setores.map((s) => ({ nome: s.nome })),
    };
    if (this.#estado.tipo === 'CICLICA' && this.#estado.categorias.length) {
      dados.categorias = this.#estado.categorias;
    }
    if (this.#estado.descricao) dados.descricao = this.#estado.descricao;
    if (this.#estado.observacoes) dados.observacoes = this.#estado.observacoes;
    if (this.#estado.auditores.length) dados.auditores = this.#estado.auditores;
    if (this.#estado.conduzir_sozinho) dados.conduzir_sozinho = true;

    try {
      const auditoria = await auditorias.criar(dados);
      toast.sucesso(auditoria.status === 'AGENDADA'
        ? `Auditoria ${auditoria.numero} criada e agendada.`
        : `Auditoria ${auditoria.numero} criada.`);
      this.props.router.navegar(`/auditorias/${auditoria.id}`, { substituir: true });
    } catch (erro) {
      this.#mostrarErro(erro);
    } finally {
      this.#botaoAvancar.disabled = false;
      this.#botaoAvancar.textContent = 'Criar auditoria';
    }
  }

  /**
   * Erro de validação da API (`erro.detalhes`) pode apontar para um campo
   * que não está no passo 3 (confirmação), onde o clique aconteceu — ex.
   * `data_prevista` inválida. `aplicarErrosDaApi` só marca campos que
   * recebe; por isso primeiro volta ao passo 1 (onde `loja_id`/`tipo`/
   * `categorias`/`data_prevista`/horários vivem) e tenta lá, e só se nenhum
   * campo casar tenta no passo 2 (`descricao`/`usa_areas`/`observacoes`).
   * Sem essa volta, o erro do backend ficaria preso na tela de confirmação,
   * que não tem NENHUM input para mostrá-lo.
   */
  #mostrarErro(erro) {
    if (erro instanceof ErroHttp && Array.isArray(erro.detalhes) && erro.detalhes.length) {
      if (this.#passo !== 0) this.#irPara(0);
      let aplicou = aplicarErrosDaApi(erro, this.#camposPorPasso[0] ?? {});
      if (!aplicou) {
        this.#irPara(1);
        aplicou = aplicarErrosDaApi(erro, this.#camposPorPasso[1] ?? {});
      }
      if (!aplicou) {
        this.#irPara(2);
        aplicou = aplicarErrosDaApi(erro, this.#camposPorPasso[2] ?? {});
      }
      if (aplicou) {
        this.#alerta.hidden = true;
        return;
      }
    }
    if (erro instanceof ErroHttp && erro.codigo === 'PAPEL_INVALIDO_GESTOR_LOJA' && this.#estado.conduzir_sozinho) {
      this.#alerta.textContent = 'Você também é Gestor de Loja, e esse perfil não pode contar auditoria. '
        + 'Desmarque "Eu mesmo conduzo a contagem" no passo Equipe e escolha outra pessoa para contar.';
      this.#alerta.hidden = false;
      return;
    }
    this.#alerta.textContent = mensagemDoErro(erro, 'Não foi possível criar a auditoria.');
    this.#alerta.hidden = false;
  }
}
