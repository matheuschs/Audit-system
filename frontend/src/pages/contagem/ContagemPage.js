import Component from '../../core/Component.js';
import { el, limpar } from '../../utils/dom.js';
import { skuCincoDigitos } from '../../utils/prefixosEan.js';
import { dataHora, numero } from '../../utils/format.js';
import contagemApi from '../../services/api/contagemApi.js';
import catalogoCache from '../../services/offline/catalogoCache.js';
import painelCache from '../../services/offline/painelCache.js';
import scanQueue from '../../services/offline/scanQueue.js';
import { mensagemFilaPendente } from '../../services/offline/politicaDeEnvio.js';
import {
  bloqueioPorRecusadasLocais, mensagemBloqueioDoServidor, recusadasDaPendencia,
} from '../../services/offline/politicaRecusadas.js';
import { abrirRecusadasDoAparelho, criarSeloRecusadas } from '../../components/contagem/RecusadasAparelho.js';
import {
  alternarSom, aoMudarSom, bipeAcerto, bipeErro, prepararSom, somLigado,
} from '../../services/som.js';
import SyncEngine from '../../services/offline/syncEngine.js';
import LeitorCamera from '../../components/contagem/LeitorCamera.js';
import { ehMobile } from '../../utils/dispositivo.js';
import appStore from '../../core/store.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import { abrirModal, confirmar } from '../../components/ui/Modal.js';
import { icone } from '../../components/ui/icones.js';
import { campoArea, campoCheckbox, campoTexto } from '../../components/ui/campos.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import { ehCodigoDeBarras } from '../../utils/leituraCodigo.js';
import { capturarLeitura, criarFilaDeLeituras } from '../../utils/filaDeLeituras.js';
import { mesmaCaixa, proximoNome, rotuloSetor } from '../../utils/setores.js';

/**
 * Tela de contagem.
 *
 * Esta é a única tela do sistema usada de pé, com uma das mãos ocupada
 * segurando o coletor. Três decisões vêm daí e não são negociáveis:
 *
 * 1. **Não usa o shell da aplicação.** A navegação lateral roubaria a altura
 *    que a lista de leituras precisa e convidaria o auditor a sair da tela no
 *    meio da contagem. Aqui só existe contar, pausar e encerrar.
 *
 * 2. **O campo de leitura sempre volta a receber o foco.** Coletor de código
 *    de barras é um teclado: se o foco escapar, o próximo bip vai para o
 *    vazio e ninguém percebe até faltar produto no relatório.
 *
 * 3. **A leitura entra na fila local antes de qualquer rede.** A tela confirma
 *    a bipagem na hora, com ou sem sinal. O que aparece nunca é "enviado" —
 *    é "registrado", e o indicador de sincronização diz o resto.
 */

const AVISO_SEM_DISCO =
  'Este navegador não permitiu guardar as leituras no aparelho. A contagem funciona, '
  + 'mas se a página for recarregada com a rede fora, o que estiver na fila se perde.';


/** SKU de 5 dígitos do EAN-13 bipado ou do produto; número que não é EAN-13 não tem SKU (null). */
function skuDoBip(codigoLido, produto) {
  const codigo = produto?.codigo_produto ?? '';
  return skuCincoDigitos(codigoLido) ?? skuCincoDigitos(codigo) ?? (/^\d+$/.test(codigo) ? null : codigo || null);
}

export default class ContagemPage extends Component {
  #auditoria = null;
  #contagem = null;
  #areas = [];
  #areaAtual = null;
  // true quando a rota trouxe um :areaId (Contagem por Setores, S04): o
  // cabeçalho passa a mostrar o setor fixo em vez do `<select>` livre, e
  // trocar de setor volta a ser só pela visão geral de setores (S01), não
  // por um dropdown que trocaria de contexto sem sair da tela.
  #setorFixo = false;
  // Terminando este setor/caixa e abrindo o próximo: evita um segundo toque no meio da troca.
  #trocandoCaixa = false;
  #progresso = null;
  #sync = null;
  #cameraDisponivel = false;
  // Setores: contagem do SETOR (não da auditoria), de todo mundo que bipou nele.
  #contadosSetor = 0;
  // O que ESTE usuário já bipou (servidor, `meu_total`), somado na hora a
  // cada bip até a próxima confirmação do servidor.
  #meuTotal = { unidades: 0, skus: 0, unidades_setor: 0, skus_setor: 0 };
  #timerRecarga = null;
  // Pausa PESSOAL deste auditor (servidor, migration 042) — só ele para de
  // bipar; a pausa da auditoria inteira (`#contagem.status`) é do Gestor.
  #minhaPausa = null;

  /** Parado para ESTE aparelho: pausa geral do Gestor ou pausa pessoal. */
  get #pausada() {
    return this.#contagem?.status === 'PAUSADA' || Boolean(this.#minhaPausa);
  }

  /** Quem não tem `auditoria.pausar` (o Auditor) pausa só a si mesmo. */
  get #pausaEhPessoal() {
    return !sessao.pode('auditoria.pausar') && sessao.pode('auditoria.contar');
  }

  /** Contagem otimista da sessão: produto_id → quantidade bipada aqui. */
  #acumulado = new Map();
  #ultimas = [];

  #refs = {};
  /** Instante da primeira tecla do código em digitação; distingue leitor de teclado. */
  #primeiraTecla = null;

  render() {
    this.#refs.raiz = el('div', { class: 'contagem' }, [
      el('p', { class: 'contagem__carregando' }, 'Abrindo a contagem…'),
    ]);
    return this.#refs.raiz;
  }

  async aoMontar() {
    document.body.classList.add('modo-contagem');
    this.aoDestruir(() => document.body.classList.remove('modo-contagem'));
    this.aoDestruir(() => this.#sync?.parar());
    this.aoDestruir(() => clearTimeout(this.#timerRecarga));

    try {
      await this.#carregar();
    } catch (erro) {
      this.#renderErro(erro);
    }
  }

  async #carregar() {
    // Sem rede ao abrir (recarregar no meio da contagem), vale o painel que este usuário já recebeu.
    const painel = await painelCache.obterPainel(
      this.props.params.id,
      this.props.params.areaId,
      () => contagemApi.obter(this.props.params.id, { areaId: this.props.params.areaId }),
    );

    this.#auditoria = painel.auditoria;
    this.#contagem = painel.contagem;
    this.#areas = painel.areas ?? [];
    this.#progresso = painel.progresso;
    this.#ultimas = painel.ultimas_leituras ?? [];
    this.#minhaPausa = painel.minha_pausa ?? null;
    if (painel.meu_total) this.#meuTotal = painel.meu_total;

    if (!this.#contagem) {
      this.#renderErro({
        mensagem: 'Esta auditoria não tem contagem aberta.',
        detalhe: `Situação atual: ${this.#auditoria?.status ?? 'desconhecida'}.`,
      });
      return;
    }

    const { areaId } = this.props.params;

    // Setores: só se conta DENTRO de um setor — "Loja (geral)" nunca é
    // oferecida para bipar. Todo setor é de todo mundo (03/11/2026); só o
    // setor já terminado não aceita mais leitura. Sem setor na rota, volta à
    // lista, onde também se cria setor.
    if (this.#auditoria.setores_atribuidos) {
      if (!areaId) {
        this.props.router.navegar(`/auditorias/${this.#auditoria.id}/setores`, { substituir: true });
        return;
      }
      const setor = this.#areas.find((a) => String(a.id) === String(areaId));
      // Com setores LIVRES (migration 043) o setor é aberto: não ter parte
      // nele é o estado normal de quem ainda não bipou ali, e a parte nasce
      // na primeira leitura. Só o modelo atribuído barra a entrada.
      if (setor && !setor.minha_parte && !this.#auditoria.setores_livres) {
        this.#renderErro({
          mensagem: 'Este setor não está atribuído a você.',
          detalhe: 'Só o auditor do setor conta nele. Fale com o gestor se isto estiver errado.',
        });
        return;
      }
      if (setor?.status === 'CONCLUIDA' || (!this.#auditoria.setores_livres && setor?.minha_parte === 'CONCLUIDA')) {
        toast.aviso('Este setor já foi terminado.');
        this.props.router.navegar(`/auditorias/${this.#auditoria.id}/setores`, { substituir: true });
        return;
      }
    }

    if (areaId) {
      const setor = this.#areas.find((a) => String(a.id) === String(areaId));
      if (!setor) {
        this.#renderErro({
          mensagem: 'Este setor não existe nesta auditoria.',
          detalhe: `Situação atual: ${this.#auditoria?.status ?? 'desconhecida'}.`,
        });
        return;
      }
      this.#areaAtual = setor;
      this.#setorFixo = true;
    } else {
      // "Loja (geral)" só quando a auditoria não tem outra área para bipar.
      this.#areaAtual = this.#areasContaveis()[0] ?? null;
    }

    this.#cameraDisponivel = LeitorCamera.suportado();

    this.#renderizar();
    this.#iniciarSync();
    this.#sincronizarCatalogo();
  }

  // --- montagem da tela ------------------------------------------------------

  #renderizar() {
    limpar(this.#refs.raiz);
    this.#refs.raiz.classList.toggle('contagem--com-foto', this.#contarPorFotoDisponivel());
    // Abrir uma contagem que JÁ estava pausada também precisa da aparência
    // de pausada (antes só o texto do botão mudava).
    this.#refs.raiz.classList.toggle('contagem--pausada', this.#pausada);
    // `append()` nativo transforma `null` em texto "null" — diferente do
    // `anexar()` do projeto, que filtra. `#renderContarPorFoto()` devolve
    // `null` fora do mobile, então o filtro aqui é obrigatório.
    this.#refs.raiz.append(...[
      this.#renderTopo(),
      this.#renderProgresso(),
      this.#renderEntrada(),
      this.#renderContarPorFoto(),
      this.#renderUltimoItem(),
      this.#renderLista(),
      this.#renderRodape(),
    ].filter(Boolean));

    if (scanQueue.usandoMemoria()) toast.aviso(AVISO_SEM_DISCO);
    this.#focar();
  }

  /**
   * Contagem visual por IA (VC01-VC06) — só no celular, e só quando a
   * contagem admite bipagem agora (mesma condição do botão de câmera do
   * leitor de barras). O backend aceita a operação de qualquer dispositivo
   * (regra 66 do briefing); é só a experiência que muda aqui.
   */
  #contarPorFotoDisponivel() {
    return ehMobile() && !this.#pausada;
  }

  #renderContarPorFoto() {
    if (!this.#contarPorFotoDisponivel()) return null;

    const params = new URLSearchParams({ contagem_id: this.#contagem.id });
    if (this.#areaAtual?.id) params.set('area_id', this.#areaAtual.id);

    return el('div', { class: 'contagem__foto' }, el('a', {
      class: 'btn btn--secundario btn--bloco contagem__foto-link',
      href: `/auditorias/${this.#auditoria.id}/contagem/foto?${params.toString()}`,
      'data-rota': '',
    }, [icone('camera', { tamanho: 20 }), 'Contar por foto']));
  }

  #renderTopo() {
    const a = this.#auditoria;

    this.#refs.selo = el('span', { class: 'sinc sinc--sincronizado' }, [
      el('span', { class: 'sinc__ponto' }),
      el('span', { class: 'sinc__texto' }, 'Tudo enviado'),
    ]);

    // Só aparece quando o aparelho tem leitura recusada (RN-70); no uso normal não existe.
    this.#seloRecusadas = criarSeloRecusadas(() => this.#abrirRecusadas());

    return el('header', { class: 'contagem__topo' }, [
      el('div', { class: 'contagem__identidade' }, [
        el('div', { class: 'contagem__linha' }, [
          el('strong', {}, a.numero),
          this.#renderRodada(),
        ]),
        el('span', {}, `${a.loja.codigo_loja} · ${a.loja.nome_loja}`),
      ]),
      this.#renderSeletorOuSetorFixo(),
      this.#refs.selo,
      this.#seloRecusadas.elemento,
      this.#renderSom(),
      this.#renderSair(a),
    ]);
  }

  /**
   * Liga/desliga TODOS os bipes (acerto, erro e câmera). O estado vive em
   * `services/som.js` e fica guardado no aparelho. `aria-pressed` diz se o
   * som está mudo; o ícone troca junto.
   */
  #renderSom() {
    const botao = el('button', { class: 'contagem__som', type: 'button' });
    const pintar = (ligado) => {
      limpar(botao);
      botao.append(icone(ligado ? 'som' : 'mudo', { tamanho: 20 }));
      const rotulo = ligado ? 'Desligar os bipes' : 'Ligar os bipes';
      botao.setAttribute('aria-label', rotulo);
      botao.setAttribute('title', rotulo);
      botao.setAttribute('aria-pressed', String(!ligado));
    };
    pintar(somLigado());
    botao.onclick = () => {
      prepararSom();
      if (alternarSom()) bipeAcerto();
      this.#focar();
    };
    this.aoDestruir(aoMudarSom(pintar));
    return botao;
  }

  /**
   * Contagem por Setores (S04): setor fixo, sem dropdown — trocar de setor é
   * voltar à visão geral (S01), não escolher outro no meio da bipagem.
   * Sem `areaId` na rota, mantém o `<select>` livre de sempre (auditoria sem
   * divisão por setor navegável, ou acesso direto à rota antiga).
   */
  #renderSeletorOuSetorFixo() {
    if (this.#setorFixo) {
      return el('div', { class: 'contagem__setor-fixo' }, [
        icone('categoria', { tamanho: 14 }),
        el('span', {}, `Setor: ${rotuloSetor(this.#areaAtual)}`),
      ]);
    }

    const areas = this.#areasContaveis();
    return areas.length > 1
      ? el('select', {
          class: 'contagem__area',
          'aria-label': 'Setor de contagem',
          onchange: (e) => this.#trocarArea(e.target.value),
        }, areas.map((area) =>
          el('option', { value: area.id, selected: area.id === this.#areaAtual?.id }, rotuloSetor(area))))
      : null;
  }

  /**
   * Áreas em que se bipa. "Loja (geral)" (`padrao`) sai sempre que existe
   * qualquer outra — ela só serve para a auditoria antiga sem divisão nenhuma.
   */
  #areasContaveis() {
    const setores = this.#areas.filter((a) => !a.padrao);
    return setores.length ? setores : this.#areas;
  }

  /**
   * Era `×`, que numa contagem em andamento lê como "cancelar/descartar".
   * Isto aqui só NAVEGA — a fila de leituras continua intacta. Com setor
   * fixo, volta à visão geral de setores (S01); senão, à auditoria, como
   * sempre foi.
   */
  #renderSair(a) {
    const destino = this.#setorFixo ? `/auditorias/${a.id}/setores` : `/auditorias/${a.id}`;
    const rotulo = this.#setorFixo ? 'Voltar aos setores' : 'Sair da contagem';

    return el('a', {
      class: 'contagem__sair',
      href: destino,
      'data-rota': '',
      'aria-label': rotulo,
      title: rotulo,
    }, icone('sair'));
  }

  /**
   * O selo da rodada.
   *
   * Some na 1ª contagem, de propósito: é o caso comum, e o cabeçalho do
   * celular já é disputado — o número da auditoria chegou a ficar com 9 px
   * quando outro elemento entrou nesta linha. A partir da 2ª ele aparece,
   * porque aí a informação muda o que o auditor está fazendo: a recontagem
   * leva só parte dos produtos, e uma tela idêntica à da véspera é a receita
   * para ele achar que está recomeçando a loja inteira.
   *
   * O que NÃO entra aqui é o `motivo_geracao`. "Recontagem por divergência"
   * diria, item a item, que aquele produto não fechou — a rodada continua
   * cega (RN-17).
   */
  #renderRodada() {
    const numero = Number(this.#contagem?.numero ?? 1);
    if (!Number.isFinite(numero) || numero < 2) return null;

    return el('span', {
      class: 'contagem__rodada',
      // O rótulo visual é curto porque o espaço é curto; o leitor de tela
      // recebe a frase inteira.
      'aria-label': `${numero}ª contagem desta auditoria`,
    }, `${numero}ª contagem`);
  }

  /** Setores atribuídos: a contagem é POR SETOR; o progresso da auditoria inteira não diz nada ao auditor. */
  get #modoSetor() {
    return Boolean(this.#auditoria?.setores_atribuidos && this.#setorFixo);
  }

  #renderProgresso() {
    // "Você bipou": o que ESTE usuário já contou, sempre à vista enquanto ele
    // bipa (pedido do usuário em 03/11/2026). Só o próprio trabalho — nada de
    // saldo (RN-07).
    this.#refs.meuTotal = el('p', { class: 'progresso__meu', role: 'status', 'aria-live': 'polite' });
    this.#pintarMeuTotal();

    if (this.#modoSetor) {
      this.#refs.progressoTexto = el('span', { class: 'progresso__texto' });
      this.#refs.progressoExtra = el('span', { class: 'progresso__extra' });
      this.#pintarProgressoSetor();
      this.#atualizarProgressoSetor();
      return el('section', { class: 'progresso progresso--setor' }, [
        this.#refs.meuTotal,
        el('div', { class: 'progresso__linha' }, [this.#refs.progressoTexto, this.#refs.progressoExtra]),
      ]);
    }

    this.#refs.barra = el('div', { class: 'progresso__preenchimento' });
    this.#refs.progressoTexto = el('span', { class: 'progresso__texto' });
    this.#refs.progressoExtra = el('span', { class: 'progresso__extra' });

    const bloco = el('section', { class: 'progresso' }, [
      this.#refs.meuTotal,
      el('div', {
        class: 'progresso__trilho',
        role: 'progressbar',
        'aria-valuemin': '0',
        'aria-valuemax': '100',
      }, this.#refs.barra),
      el('div', { class: 'progresso__linha' }, [
        this.#refs.progressoTexto,
        this.#refs.progressoExtra,
      ]),
    ]);

    this.#atualizarProgresso(this.#progresso);
    return bloco;
  }

  /**
   * O campo de leitura.
   *
   * O campo aceita as duas entradas ao mesmo tempo (30/11/2026): o leitor "digita" o código
   * sozinho e a pessoa também pode digitá-lo; os dois caminhos terminam em `#registrar`. Não há
   * mais botão que alterne entre "bipe" e "digite". Quem é leitor e quem é teclado se descobre
   * pelo ritmo das teclas (`#entradaVeioDoLeitor`).
   */
  #renderEntrada() {
    this.#refs.codigo = el('input', {
      class: 'leitura__codigo',
      type: 'text',
      name: 'codigo',
      autocomplete: 'off',
      autocorrect: 'off',
      autocapitalize: 'off',
      inputmode: 'text',
      placeholder: 'Bipe ou digite o código',
      'aria-label': 'Código do produto',
    });

    this.#refs.quantidade = el('input', {
      class: 'leitura__qtd',
      type: 'number',
      value: '1',
      min: '1',
      step: '1',
      inputmode: 'numeric',
      'aria-label': 'Quantidade',
    });

    const botaoCamera = this.#cameraDisponivel
      ? el('button', {
          class: 'leitura__camera',
          type: 'button',
          'aria-label': 'Ler com a câmera',
          title: 'Ler com a câmera',
          onclick: () => this.#abrirCamera(),
        }, icone('camera'))
      : null;

    const formulario = el('form', {
      class: 'leitura',
      onsubmit: (e) => {
        e.preventDefault();
        this.#registrar();
      },
    }, [
      this.#refs.quantidade,
      this.#refs.codigo,
      el('button', {
        class: 'leitura__ok', type: 'submit',
        'aria-label': 'Registrar leitura', title: 'Registrar leitura',
      }, icone('confirmar', { tamanho: 24 })),
      botaoCamera,
    ]);

    // O foco volta ao campo em toda situação em que ele possa escapar: toque
    // fora, troca de aba, retorno do bloqueio de tela. Sem isso, o coletor
    // continua bipando e as leituras somem.
    this.ouvir(this.#refs.raiz, 'click', (e) => {
      if (e.target.closest('button, select, a, input, textarea')) return;
      this.#focar();
    });
    this.ouvir(document, 'visibilitychange', () => {
      if (!document.hidden) this.#focar();
    });
    this.ouvir(this.#refs.codigo, 'input', () => {
      if (!this.#refs.codigo.value) this.#primeiraTecla = null;
      else if (this.#primeiraTecla === null) this.#primeiraTecla = performance.now();
    });
    this.ouvir(this.#refs.codigo, 'blur', () => {
      // Espera o próximo quadro: se o desfoque foi para clicar num botão da
      // própria tela, roubar o foco de volta antes da hora cancelaria o clique.
      setTimeout(() => {
        if (!document.activeElement?.closest('.contagem__acoes, .modal, .leitura__qtd')) {
          this.#focar();
        }
      }, 120);
    });

    return formulario;
  }

  #renderUltimoItem() {
    this.#refs.ultimo = el('section', { class: 'ultimo ultimo--vazio' }, [
      el('p', { class: 'ultimo__vazio' }, 'A primeira leitura aparece aqui.'),
    ]);
    return this.#refs.ultimo;
  }

  #renderLista() {
    this.#refs.lista = el('ul', { class: 'leituras' });
    this.#desenharLista();
    return el('section', { class: 'leituras__caixa' }, [
      el('div', { class: 'leituras__cabecalho' }, [
        el('h2', { class: 'leituras__titulo' }, this.#modoSetor ? 'Últimas leituras do setor' : 'Últimas leituras'),
        el('div', { class: 'leituras__botoes' }, [
          this.#modoSetor
            ? el('button', {
                class: 'btn btn--secundario btn--pequeno leituras__botao',
                type: 'button',
                onclick: () => this.#revisarItens(),
              }, [icone('visualizar', { tamanho: 16 }), 'Itens do setor'])
            : null,
          el('button', {
            class: 'btn btn--secundario btn--pequeno leituras__botao',
            type: 'button',
            onclick: () => this.#apagarHistorico(),
          }, [icone('excluir', { tamanho: 16 }), 'Apagar histórico']),
        ]),
      ]),
      this.#refs.lista,
    ]);
  }

  /**
   * "Apagar histórico" (03/11/2026): desfaz de uma vez as leituras deste
   * setor. Nada some da prova — cada leitura ganha o seu estorno (RN-13). O
   * auditor apaga só as dele; o gestor escolhe entre as dele e as de todos.
   */
  #apagarHistorico() {
    if (this.#pausada) { toast.aviso(this.#textoPausada()); return; }
    if (!this.#areaAtual) return;

    const gestor = this.#souGestorDaContagem;
    const escopo = gestor
      ? campoCheckbox({ rotulo: 'Apagar também as leituras dos outros auditores deste setor', nome: 'todos' })
      : null;
    const motivo = campoArea({
      rotulo: 'Motivo (opcional)',
      nome: 'motivo',
      linhas: 2,
      dica: 'Fica registrado. As leituras não são apagadas da prova: cada uma recebe um estorno.',
    });

    abrirModal({
      titulo: 'Apagar histórico',
      descricao: `Setor ${rotuloSetor(this.#areaAtual)}`,
      conteudo: el('div', { class: 'formulario' }, [
        el('p', { class: 'modal__mensagem' },
          'Tudo o que você bipou neste setor deixa de contar. Isso não pode ser desfeito.'),
        escopo?.elemento,
        motivo.elemento,
      ]),
      acoes: [
        { rotulo: 'Voltar' },
        {
          rotulo: 'Apagar histórico',
          classe: 'btn--perigo',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            const todos = Boolean(escopo?.valor());
            try {
              const removidasDaFila = await this.#tirarDaFilaDoSetor();
              const resposta = await contagemApi.estornarLote(this.#auditoria.id, {
                area_id: this.#areaAtual.id,
                todos,
                ...(motivo.valor().trim() ? { motivo: motivo.valor().trim() } : {}),
              });
              const total = resposta.estornadas + removidasDaFila;
              toast.sucesso(total
                ? `${total} leitura(s) apagada(s) do histórico.`
                : 'Não havia leituras para apagar.');
              this.#acumulado.clear();
              limpar(this.#refs.ultimo);
              this.#refs.ultimo.className = 'ultimo ultimo--vazio';
              this.#refs.ultimo.append(el('p', { class: 'ultimo__vazio' }, 'Histórico apagado.'));
              this.#atualizarProgresso(resposta.progresso);
              fechar();
              await this.#recarregarLeituras();
              this.#atualizarProgressoSetor();
              this.#focar();
            } catch (erro) {
              if (erro.message === 'ENVIO_EM_ANDAMENTO') {
                motivo.definirErro('Enviando leituras agora. Tente de novo em alguns segundos.');
                return;
              }
              motivo.definirErro(mensagemDoErro(erro, 'Não foi possível apagar o histórico.'));
            }
          },
        },
      ],
    });
  }

  /**
   * Revisar o setor (04/11/2026): tudo o que foi contado nele, de todos, com
   * a quantidade de cada produto — o que a lista de últimas leituras não
   * mostra quando o setor tem muitos itens. Só o contado, nunca o saldo
   * (RN-07). Para ajustar: bipar o que faltou ou desfazer na lista.
   */
  async #revisarItens() {
    const corpo = el('div', { class: 'pilha pilha--compacta' }, el('p', { class: 'sub' }, 'Carregando…'));
    abrirModal({
      titulo: `Itens do setor ${rotuloSetor(this.#areaAtual)}`,
      descricao: 'O que já foi contado aqui, por todos. Para ajustar, bipe o que faltou ou use "Desfazer".',
      conteudo: corpo,
      acoes: [{ rotulo: 'Fechar', classe: 'btn--primario' }],
    });
    try {
      const { data } = await contagemApi.itens(this.#auditoria.id, { area_id: this.#areaAtual.id, limit: 200 });
      const itens = (data ?? []).filter((i) => Number(i.quantidade) > 0);
      limpar(corpo);
      if (!itens.length) {
        corpo.append(el('p', { class: 'sub' }, 'Nada contado neste setor ainda.'));
        return;
      }
      const total = itens.reduce((soma, i) => soma + Number(i.quantidade), 0);
      corpo.append(
        el('p', { class: 'sub' }, `${numero(itens.length)} ${itens.length === 1 ? 'produto' : 'produtos'} · `
          + `${numero(total)} ${total === 1 ? 'unidade' : 'unidades'}`),
        el('ul', { class: 'revisao-setor' }, itens.map((i) => el('li', { class: 'revisao-setor__item' }, [
          el('div', { class: 'revisao-setor__produto' }, [
            el('strong', {}, i.produto?.descricao ?? i.produto?.codigo_produto ?? '—'),
            el('span', { class: 'sub mono' }, i.produto?.codigo_produto ?? ''),
          ]),
          el('strong', { class: 'mono revisao-setor__qtd' }, numero(i.quantidade)),
        ]))),
      );
    } catch (erro) {
      limpar(corpo);
      corpo.append(el('p', { class: 'login__erro' }, mensagemDoErro(erro, 'Não foi possível carregar os itens.')));
    }
  }

  /** O que ainda está na fila deste aparelho, neste setor, nunca chegou ao servidor: sai da fila. */
  async #tirarDaFilaDoSetor() {
    return this.#sync.comEnvioSuspenso(async () => {
      const fila = await scanQueue.pendentes(this.#auditoria.id, this.#contagem.id, { usuarioId: appStore.get('usuario')?.id ?? '' });
      const doSetor = fila.filter((l) => String(l.area_id ?? l.areaId ?? '') === String(this.#areaAtual.id));
      if (doSetor.length) await scanQueue.confirmar(doSetor.map((l) => l.client_uuid));
      return doSetor.length;
    });
  }

  #renderRodape() {
    const acoes = [];

    // Gestor: pausa a auditoria inteira. Auditor: pausa só ele, com confirmação.
    if (sessao.pode('auditoria.pausar') || this.#pausaEhPessoal) {
      this.#refs.pausar = el('button', {
        class: 'btn btn--secundario',
        type: 'button',
        onclick: () => (this.#pausaEhPessoal ? this.#alternarPausaPessoal() : this.#alternarPausa()),
      }, this.#pausada ? 'Retomar' : 'Pausar');
      acoes.push(this.#refs.pausar);
    }

    // Setor fixo (S04/S05): "Finalizar setor" reaproveita `auditoria.area_concluir`
    // (já no perfil AUDITOR) — não é "Encerrar contagem", que fecha a
    // auditoria inteira e exige `auditoria.finalizar_contagem`, permissão que
    // o Auditor não tem.
    if (this.#setorFixo && sessao.pode('auditoria.area_concluir')) {
      acoes.push(el('a', {
        class: 'btn btn--primario',
        href: `/auditorias/${this.#auditoria.id}/contagem/${this.#areaAtual.id}/finalizar`,
        'data-rota': '',
      }, this.#auditoria.setores_atribuidos ? 'Terminei este setor' : 'Finalizar setor'));
    } else if (sessao.pode('auditoria.finalizar_contagem')) {
      acoes.push(el('button', {
        class: 'btn btn--primario',
        type: 'button',
        onclick: () => this.#finalizar(),
      }, 'Encerrar contagem'));
    }

    const proxima = this.#renderProximo();
    if (proxima) acoes.unshift(proxima);

    return el('footer', { class: 'contagem__acoes' }, acoes);
  }

  // --- próximo setor ou caixa (23/11/2026) -----------------------------------------

  /**
   * "Próxima caixa" / "Próximo setor": termina o atual e abre o seguinte, com o mesmo padrão de
   * nome e o número aumentado: "estoque fechado 188" → "estoque fechado 189"; "Corredor 5" →
   * "Corredor 6". O nome do setor é um campo só (24/11/2026). "Outra…" serve quando o padrão muda:
   * a pessoa digita o nome. Sem número no nome não há sugestão automática, só "Nova…".
   */
  #renderProximo() {
    const atual = this.#areaAtual;
    if (!this.#setorFixo || !this.#auditoria?.setores_atribuidos || atual?.padrao) return null;
    if (!['CAIXA', 'SETOR'].includes(atual?.tipo ?? 'SETOR')) return null;
    if (!sessao.pode('auditoria.area_concluir')) return null;
    if (!(sessao.pode('auditoria.setor_gerir') || sessao.pode('auditoria.editar'))) return null;

    const ehCaixa = atual.tipo === 'CAIXA';
    const sugerido = proximoNome(atual.nome);
    const botoes = [];
    if (sugerido) {
      const destino = { nome: sugerido };
      botoes.push(el('button', {
        class: 'btn btn--destaque contagem__proxima-botao', type: 'button', 'data-proximo': '',
        title: ehCaixa ? 'Termina esta caixa e abre a próxima' : 'Termina este setor e abre o próximo',
        onclick: () => this.#terminarEIrPara(destino),
      }, [
        el('span', { class: 'contagem__proxima-rotulo' }, ehCaixa ? 'Próxima caixa' : 'Próximo setor'),
        el('span', { class: 'contagem__proxima-nome' }, sugerido),
      ]));
    }
    const rotuloOutro = ehCaixa
      ? (sugerido ? 'Outra caixa…' : 'Nova caixa…')
      : (sugerido ? 'Outro setor…' : 'Novo setor…');
    botoes.push(el('button', {
      class: 'btn btn--secundario', type: 'button', 'data-outro': '',
      title: ehCaixa ? 'Termina esta caixa e abre uma com outro nome' : 'Termina este setor e abre outro',
      onclick: () => this.#abrirOutro(sugerido),
    }, rotuloOutro));
    return el('div', { class: 'contagem__proxima' }, botoes);
  }

  /** O nome é livre: serve quando o próximo não segue o mesmo padrão do atual. */
  #abrirOutro(sugerido) {
    const atual = this.#areaAtual;
    const ehCaixa = atual.tipo === 'CAIXA';
    const campo = campoTexto({
      rotulo: ehCaixa ? 'Nome da nova caixa' : 'Nome do novo setor', nome: 'novo_nome',
      valor: sugerido ?? '', obrigatorio: true, autocapitalize: 'off',
      dica: ehCaixa
        ? 'Pode ser outro padrão, por exemplo "estoque interno 188".'
        : 'Qualquer nome, por exemplo "Corredor 4" ou "Vitrine · prateleira A".',
    });
    const modal = abrirModal({
      titulo: ehCaixa ? 'Outra caixa' : 'Outro setor',
      descricao: `Termina ${ehCaixa ? 'a' : 'o'} ${rotuloSetor(atual)} e abre ${ehCaixa ? 'a nova' : 'o novo'}.`,
      conteudo: el('form', {
        class: 'formulario',
        onsubmit: (e) => { e.preventDefault(); modal.botoes[1]?.click(); },
      }, [campo.elemento]),
      acoes: [
        { rotulo: 'Cancelar' },
        {
          rotulo: 'Terminar e abrir', classe: 'btn--primario', fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            const nome = campo.valor();
            if (!nome) { campo.definirErro(ehCaixa ? 'Informe o nome da caixa.' : 'Informe o nome do setor.'); return; }
            fechar();
            await this.#terminarEIrPara({ nome });
          },
        },
      ],
    });
    setTimeout(() => campo.input.select(), 50);
  }

  #avisarJaExiste(destino) {
    const ehCaixa = this.#areaAtual.tipo === 'CAIXA';
    const rotulo = rotuloSetor({ ...destino, tipo: this.#areaAtual.tipo });
    abrirModal({
      titulo: ehCaixa ? 'Essa caixa já existe' : 'Esse setor já existe',
      conteudo: el('p', { class: 'modal__mensagem' },
        `Já existe ${ehCaixa ? 'a' : 'o'} "${rotulo}" nesta auditoria. Use "${ehCaixa ? 'Outra caixa' : 'Outro setor'}…" `
        + `para escolher outro nome, ou abra ${ehCaixa ? 'a que já existe' : 'o que já existe'} pela lista de setores.`),
      acoes: [{ rotulo: 'Entendi', classe: 'btn--primario' }],
    });
  }

  /** Espera a fila local deste setor chegar ao servidor: as leituras não podem trocar de setor no caminho. */
  async #aguardarFilaDoSetor() {
    const limite = Date.now() + 20_000;
    for (;;) {
      const fila = await scanQueue.pendentes(this.#auditoria.id, this.#contagem.id, { usuarioId: appStore.get('usuario')?.id ?? '' });
      const doSetor = fila.filter((l) => String(l.area_id ?? l.areaId ?? '') === String(this.#areaAtual.id));
      if (!doSetor.length) return true;
      this.#sync?.sincronizar();
      if (Date.now() > limite) return false;
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  /** Mesmo setor ou caixa? Mesmo tipo e mesmo nome: a mesma regra do servidor. */
  #mesmoDestino(area, destino, tipo) {
    return (area.tipo ?? 'SETOR') === tipo && mesmaCaixa(area.nome, destino.nome);
  }

  /**
   * Cria o destino `{ nome }`, termina o atual e abre o novo. Ordem pensada para não
   * deixar nada pela metade: o novo só é criado depois de a fila deste ter sido enviada, e o atual
   * só termina depois de o novo existir (se já existe, nada é terminado).
   */
  async #terminarEIrPara(destino) {
    const nome = String(destino?.nome ?? '').trim();
    if (!nome || this.#trocandoCaixa) return;
    const tipo = this.#areaAtual.tipo ?? 'SETOR';
    const alvo = { nome };
    if (this.#areas.some((a) => !a.padrao && this.#mesmoDestino(a, alvo, tipo))) {
      this.#avisarJaExiste(alvo);
      return;
    }

    this.#trocandoCaixa = true;
    const rodape = this.elemento?.querySelector('.contagem__proxima');
    rodape?.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      if (!(await this.#aguardarFilaDoSetor())) {
        toast.erro('Aguarde as leituras serem enviadas e tente de novo.');
        return;
      }

      const id = this.#auditoria.id;
      let resposta;
      try {
        resposta = await auditorias.criarArea(id, { nome: alvo.nome, tipo });
      } catch (erro) {
        if (erro?.codigo === 'SETOR_DUPLICADO') { this.#avisarJaExiste(alvo); return; }
        throw erro;
      }
      const nova = (resposta?.data ?? []).find((a) => !a.padrao && this.#mesmoDestino(a, alvo, tipo));
      if (!nova) throw new Error('Foi criado, mas não veio na resposta do servidor.');

      const anterior = rotuloSetor(this.#areaAtual);
      await auditorias.concluirArea(id, this.#areaAtual.id);
      await auditorias.iniciarArea(id, nova.id);
      toast.sucesso(`${anterior} concluído. Contando ${rotuloSetor(nova)}.`);
      this.props.router.navegar(`/auditorias/${id}/contagem/${nova.id}`);
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível passar para o próximo.'));
    } finally {
      this.#trocandoCaixa = false;
      rodape?.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    }
  }

  // --- registro de leitura ---------------------------------------------------

  /**
   * O caminho crítico. Nesta ordem, sempre:
   *   1. grava na fila local (com ou sem rede);
   *   2. desenha na tela;
   *   3. pede ao motor de sincronização que tente enviar.
   *
   * A tela nunca espera a rede para confirmar. Um auditor bipando em ritmo
   * não pode ficar parado esperando resposta de servidor.
   */
  #registrar() {
    // Captura e limpeza SÍNCRONAS: o leitor manda a próxima leitura sem pausa e, se o campo
    // só fosse limpo depois de um await, as teclas dela entrariam nele (leituras coladas,
    // cortadas ou perdidas). O processamento corre depois, em série, na ordem de chegada.
    const codigo = capturarLeitura(this.#refs.codigo, () => { this.#refs.codigo.value = ''; });
    if (!codigo) return;
    const quantidade = Math.max(1, Number(this.#refs.quantidade.value) || 1);
    const tipoEntrada = this.#entradaVeioDoLeitor(codigo) ? 'SCANNER' : 'MANUAL';
    this.#limparCampo();
    // QR code lido pelo leitor físico: ignorado em silêncio, sem aviso nem
    // bipe — só limpa o campo para o próximo código de barras.
    if (!ehCodigoDeBarras(codigo)) return;

    this.#processarLeitura({ codigo, quantidade, tipoEntrada });
  }

  #filaDeLeituras = criarFilaDeLeituras(
    ({ codigo, quantidade, tipoEntrada }) => this.#registrarLeitura(codigo, quantidade, tipoEntrada),
  );

  /**
   * Entrega a leitura à fila em série e garante que uma falha NUNCA passe em
   * silêncio: se nem a fila local aceitou, o auditor precisa saber que aquele
   * código não entrou, para bipar de novo.
   */
  #processarLeitura(item) {
    this.#filaDeLeituras(item).catch((erro) => {
      console.error('[contagem] leitura não registrada:', erro);
      toast.erro(`Não foi possível registrar a leitura ${item.codigo}. Bipe de novo.`, {
        titulo: 'Leitura não registrada',
      });
    });
  }

  /** Aberta pelo botão de câmera — mesmo caminho de registro, sem o campo de texto. */
  async #abrirCamera() {
    if (this.#pausada) {
      toast.aviso(this.#textoPausada());
      return;
    }

    const leitor = LeitorCamera.abrir({
      aoDetectar: (codigo) => {
        const quantidade = Math.max(1, Number(this.#refs.quantidade.value) || 1);
        this.#processarLeitura({ codigo, quantidade, tipoEntrada: 'CAMERA' });
      },
      // Etiqueta rasgada, luz ruim, código pequeno demais: o auditor sai da
      // câmera direto para o teclado, já aberto, sem ter de descobrir sozinho
      // qual botão da tela de contagem faz isso.
      aoDigitar: () => this.#focar(),
    });
    this.aoDestruir(() => leitor.fechar());
  }

  /**
   * O caminho crítico. Nesta ordem, sempre:
   *   1. grava na fila local (com ou sem rede);
   *   2. desenha na tela;
   *   3. pede ao motor de sincronização que tente enviar.
   *
   * A tela nunca espera a rede para confirmar. Um auditor bipando em ritmo
   * não pode ficar parado esperando resposta de servidor. Compartilhada
   * pelos três modos de entrada (leitor físico, teclado, câmera) — só o
   * `tipo_entrada` muda entre eles.
   */
  async #registrarLeitura(codigo, quantidade, tipoEntrada) {
    if (!ehCodigoDeBarras(codigo)) return;
    if (this.#pausada) {
      toast.aviso(this.#textoPausada());
      return;
    }

    // Primeiro a fila no disco (com o dono: quem bipou), depois o catálogo: ele
    // só serve para desenhar a tela. Se a aba fechar ou recarregar no meio de uma
    // rajada, o que já foi bipado está no IndexedDB e não só na fila em memória.
    const leitura = await scanQueue.enfileirar({
      auditoriaId: this.#auditoria.id,
      contagemId: this.#contagem.id,
      areaId: this.#areaAtual?.id,
      areaNome: this.#areaAtual?.nome,
      codigoLido: codigo,
      quantidade,
      tipoEntrada,
      usuarioId: appStore.get('usuario')?.id,
    });

    const achado = await catalogoCache.resolver(codigo);

    const aplicada = quantidade * Number(achado?.fator ?? 1);
    if (achado?.produto_id) {
      // Até o servidor confirmar, soma na hora. SKU nova é a que este aparelho
      // ainda não tinha bipado nesta sessão; o número exato chega na recarga.
      const novaNaSessao = !this.#acumulado.has(achado.produto_id);
      this.#somarMeuTotal(aplicada, novaNaSessao ? 1 : 0);
    }
    if (achado?.produto_id) {
      this.#acumulado.set(
        achado.produto_id,
        (this.#acumulado.get(achado.produto_id) ?? 0) + aplicada,
      );
    }

    this.#mostrarUltimo({ leitura, achado, aplicada });
    this.#empilharNaLista({ leitura, achado, aplicada });

    // Feedback físico: quem está de costas para a tela precisa saber que a
    // leitura entrou. Vibração curta para sucesso, dupla para desconhecido —
    // e o bipe (a vibração não existe no iOS), grave quando não reconhece.
    vibrar(achado ? [18] : [30, 60, 30]);
    const naoReconhecido = !achado && await this.#catalogoPronto();
    if (naoReconhecido) bipeErro();
    else bipeAcerto();

    // Código fora do cadastro da loja não trava a bipagem: a leitura já está
    // registrada e entra na fila de pendências do gestor. O aviso é o bipe grave
    // e o "não identificado" na lista; foto, observação e sugestão deixaram de
    // ser exigidas (12/11/2026).
    this.#sync?.sincronizar();
    this.#atualizarSelo();
  }

  #textoPausada() {
    return this.#minhaPausa
      ? 'Você está em pausa. Toque em "Retomar" para continuar bipando.'
      : 'A contagem está pausada. Retome para continuar bipando.';
  }

  async #catalogoPronto() {
    const estado = await catalogoCache.estado();
    return estado.disponivel && Boolean(estado.etag) && estado.guardados > 0;
  }

  /**
   * Leitor físico ou teclado? O leitor despeja o código inteiro em poucos milissegundos; uma pessoa
   * digitando leva centenas por tecla. Só alimenta o tipo de entrada gravado na leitura: a leitura vale
   * igual nos dois casos.
   */
  #entradaVeioDoLeitor(codigo) {
    const inicio = this.#primeiraTecla;
    if (!inicio || codigo.length < 2) return true;
    return (performance.now() - inicio) / codigo.length < 60;
  }

  #limparCampo() {
    this.#primeiraTecla = null;
    this.#refs.codigo.value = '';
    this.#refs.quantidade.value = '1';
    this.#focar();
  }

  #focar() {
    this.#refs.codigo?.focus({ preventScroll: true });
  }

  #mostrarUltimo({ leitura, achado, aplicada }) {
    const produto = achado?.produto;
    const total = achado?.produto_id ? this.#acumulado.get(achado.produto_id) : null;

    limpar(this.#refs.ultimo);
    this.#refs.ultimo.className = `ultimo ${produto ? '' : 'ultimo--desconhecido'}`;

    this.#refs.ultimo.append(
      el('div', { class: 'ultimo__quantidade' }, [
        el('strong', {}, `+${numero(aplicada)}`),
        aplicada !== leitura.quantidade
          ? el('span', { class: 'ultimo__fator' }, `${leitura.quantidade} × ${achado.fator}`)
          : null,
      ]),
      el('div', { class: 'ultimo__corpo' }, [
        el('strong', { class: 'ultimo__descricao' },
          produto?.descricao ?? 'Código não reconhecido neste aparelho'),
        // As duas leituras do mesmo bip: o código de barras e a SKU de 5 dígitos que vem dentro dele.
        el('span', { class: 'ultimo__codigo mono' }, `EAN ${leitura.codigo_lido}`),
        produto && skuDoBip(leitura.codigo_lido, produto)
          ? el('span', { class: 'ultimo__codigo mono' }, `SKU ${skuDoBip(leitura.codigo_lido, produto)}`)
          : null,
        produto
          // "Nesta sessão" e não "total contado": o aparelho só conhece o que
          // ele mesmo bipou. Chamar de total mentiria numa contagem com três
          // auditores na mesma loja.
          ? el('span', { class: 'ultimo__acumulado' },
              `${numero(total)} ${produto.unidade_medida ?? 'un'} nesta sessão`)
          : el('span', { class: 'ultimo__aviso' },
              'Vai para a fila mesmo assim — o servidor tenta identificar.'),
        // Em que setor e quem bipou (03/11/2026).
        el('span', { class: 'ultimo__onde' }, `${rotuloSetor(this.#areaAtual)} · ${this.#meuNome()}`),
      ]),
    );
  }

  /** Nome de quem está bipando, com o selo de gestor quando é o caso. */
  #meuNome() {
    const nome = appStore.get('usuario')?.nome ?? 'Você';
    return this.#souGestorDaContagem ? `${nome} (Gestor)` : nome;
  }

  /** Quem responde pela contagem: estorna e apaga leitura de qualquer pessoa. */
  get #souGestorDaContagem() {
    return sessao.pode('auditoria.finalizar_contagem');
  }

  #empilharNaLista({ leitura, achado, aplicada }) {
    this.#ultimas.unshift({
      id: null,
      client_uuid: leitura.client_uuid,
      codigo_lido: leitura.codigo_lido,
      quantidade: leitura.quantidade,
      quantidade_aplicada: aplicada,
      status: achado ? 'APLICADO' : 'PRODUTO_NAO_ENCONTRADO',
      lido_em: leitura.lido_em,
      produto: achado?.produto
        ? { id: achado.produto_id, descricao: achado.produto.descricao }
        : null,
      usuario_id: String(appStore.get('usuario')?.id ?? ''),
      usuario_nome: appStore.get('usuario')?.nome ?? null,
      usuario_gestor: this.#souGestorDaContagem,
      area_id: this.#areaAtual?.id ?? null,
      area_nome: this.#areaAtual?.nome ?? null,
      area_linha: this.#areaAtual?.linha ?? null,
      area_rack: this.#areaAtual?.rack ?? null,
      area_tipo: this.#areaAtual?.tipo ?? 'SETOR',
      local: true,
    });
    this.#ultimas = this.#ultimas.slice(0, 25);
    this.#desenharLista();
  }

  #desenharLista() {
    limpar(this.#refs.lista);

    // Desfeito some da lista (03/11/2026): a leitura estornada e o lançamento
    // negativo do estorno continuam no banco como prova, mas na tela "apagar"
    // tem de parecer apagado.
    const visiveis = this.#ultimas.filter(
      (l) => l.status !== 'ESTORNADO' && !(Number(l.quantidade_aplicada) < 0),
    );

    if (!visiveis.length) {
      this.#refs.lista.append(
        el('li', { class: 'leituras__vazio' }, 'Nenhuma leitura ainda.'),
      );
      return;
    }

    for (const leitura of visiveis) {
      const estornada = leitura.status === 'ESTORNADO';
      const ajuste = Number(leitura.quantidade_aplicada) < 0;

      this.#refs.lista.append(
        el('li', {
          class: `leituras__item${estornada ? ' leituras__item--estornada' : ''}`
            + `${ajuste ? ' leituras__item--ajuste' : ''}`,
        }, [
          el('span', { class: 'leituras__qtd' }, numero(leitura.quantidade_aplicada)),
          el('div', { class: 'leituras__corpo' }, [
            el('span', { class: 'leituras__desc' },
              leitura.produto?.descricao ?? leitura.codigo_lido),
            el('span', { class: 'leituras__meta mono' }, [
              leitura.produto ? `${leitura.codigo_lido} · ` : '',
              leitura.local ? 'na fila' : dataHora(leitura.lido_em),
              leitura.status === 'PRODUTO_NAO_ENCONTRADO' ? ' · não identificado' : '',
            ]),
            this.#quemEOnde(leitura),
          ]),
          // Desfazer vale para toda leitura aplicada: a que o servidor já tem
          // (com id) vira estorno; a que ainda está na fila local é tirada
          // dela — nunca chegou ao servidor, então não há o que estornar.
          this.#podeDesfazer(leitura, estornada, ajuste)
            ? el('button', {
                class: 'leituras__estornar',
                type: 'button',
                'aria-label': `Desfazer leitura de ${leitura.produto?.descricao ?? leitura.codigo_lido}`,
                title: `Desfazer leitura de ${leitura.produto?.descricao ?? leitura.codigo_lido}`,
                onclick: () => this.#desfazer(leitura),
              }, [icone('desfazer', { tamanho: 18 }), el('span', { class: 'leituras__estornar-texto' }, 'Desfazer')])
            : null,
        ]),
      );
    }
  }

  // --- desfazer / estorno (RN-13) --------------------------------------------

  /** "Coluna 3 · L2 · Maria (Gestor)" — em que setor e quem bipou. */
  #quemEOnde(leitura) {
    const partes = [];
    if (leitura.area_nome) partes.push(rotuloSetor({
      nome: leitura.area_nome, linha: leitura.area_linha, rack: leitura.area_rack, tipo: leitura.area_tipo,
    }));
    const meuId = String(appStore.get('usuario')?.id ?? '');
    const quem = leitura.usuario_nome
      ? `${String(leitura.usuario_id) === meuId ? 'Você' : leitura.usuario_nome}${leitura.usuario_gestor ? ' (Gestor)' : ''}`
      : null;
    if (quem) partes.push(quem);
    return partes.length ? el('span', { class: 'leituras__quem' }, partes.join(' · ')) : null;
  }

  #podeDesfazer(leitura, estornada, ajuste) {
    if (estornada || ajuste) return false;
    // A leitura de outra pessoa só quem responde pela contagem desfaz.
    const meuId = String(appStore.get('usuario')?.id ?? '');
    if (leitura.usuario_id && String(leitura.usuario_id) !== meuId && !this.#souGestorDaContagem) return false;
    // Código não reconhecido tem foto obrigatória pendurada nele: desfazer
    // deixaria a foto órfã. Quem resolve é o gestor.
    return Boolean(leitura.id) || (leitura.local && leitura.status === 'APLICADO');
  }

  async #desfazer(leitura) {
    if (leitura.id) { this.#estornar(leitura); return; }

    try {
      const tiradaDaFila = await this.#sync.comEnvioSuspenso(async () => {
        const fila = await scanQueue.pendentes(this.#auditoria.id, this.#contagem.id, { usuarioId: appStore.get('usuario')?.id ?? '' });
        if (!fila.some((l) => l.client_uuid === leitura.client_uuid)) return false;
        await scanQueue.confirmar([leitura.client_uuid]);
        return true;
      });

      if (tiradaDaFila) {
        this.#ultimas = this.#ultimas.filter((l) => l.client_uuid !== leitura.client_uuid);
        const idProduto = leitura.produto?.id;
        if (idProduto) {
          this.#acumulado.set(idProduto, Math.max(0, (this.#acumulado.get(idProduto) ?? 0) - leitura.quantidade_aplicada));
          this.#somarMeuTotal(-leitura.quantidade_aplicada, 0);
        }
        this.#desenharLista();
        limpar(this.#refs.ultimo);
        this.#refs.ultimo.className = 'ultimo ultimo--vazio';
        this.#refs.ultimo.append(el('p', { class: 'ultimo__vazio' }, 'Leitura desfeita.'));
        toast.sucesso('Leitura desfeita.');
        this.#atualizarSelo();
        this.#focar();
        return;
      }

      // Já subiu: precisa do id que o servidor deu para estornar.
      await this.#recarregarLeituras();
      const noServidor = this.#ultimas.find((l) => l.client_uuid === leitura.client_uuid && l.id);
      if (noServidor) this.#estornar(noServidor);
      else toast.aviso('Aguarde o envio terminar para desfazer esta leitura.');
    } catch (erro) {
      if (erro.message === 'ENVIO_EM_ANDAMENTO') {
        toast.aviso('Enviando agora. Tente desfazer de novo em alguns segundos.');
        return;
      }
      toast.erro(mensagemDoErro(erro, 'Não foi possível desfazer a leitura.'));
    }
  }

  async #estornar(leitura) {
    const motivo = campoArea({
      rotulo: 'Motivo do estorno (opcional)',
      nome: 'motivo',
      linhas: 2,
      dica: 'Fica registrado permanentemente. A leitura original não é apagada.',
    });

    abrirModal({
      titulo: 'Estornar leitura',
      conteudo: el('div', { class: 'formulario' }, [
        el('p', { class: 'modal__mensagem' }, [
          'A correção não apaga a bipagem: gera um lançamento negativo ligado a ela. ',
          el('strong', {}, leitura.produto?.descricao ?? leitura.codigo_lido),
        ]),
        motivo.elemento,
      ]),
      acoes: [
        { rotulo: 'Voltar' },
        {
          rotulo: 'Estornar',
          classe: 'btn--perigo',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            try {
              const resposta = await contagemApi.estornar(this.#auditoria.id, {
                scan_id: leitura.id,
                ...(motivo.valor().trim() ? { motivo: motivo.valor().trim() } : {}),
              });
              toast.sucesso('Leitura estornada.');
              this.#atualizarProgresso(resposta.progresso);
              fechar();
              await this.#recarregarLeituras();
            } catch (erro) {
              motivo.definirErro(mensagemDoErro(erro, 'Não foi possível estornar.'));
            }
          },
        },
      ],
    });
  }

  #agendarRecarga() {
    clearTimeout(this.#timerRecarga);
    this.#timerRecarga = setTimeout(() => {
      this.#recarregarLeituras();
      this.#atualizarProgressoSetor();
    }, 600);
  }

  async #recarregarLeituras() {
    try {
      // Também renova o painel guardado no aparelho (é o que reabre a tela se a página recarregar sem rede).
      const painel = await painelCache.atualizarPainel(
        this.props.params.id,
        this.props.params.areaId,
        () => contagemApi.obter(this.props.params.id, { areaId: this.props.params.areaId }),
      );
      // Mantém só o que AINDA está na fila local; o resto o servidor já tem
      // (com id) e a lista dele é a verdade.
      const naFila = new Set(
        (await scanQueue.pendentes(this.#auditoria.id, this.#contagem.id, { usuarioId: appStore.get('usuario')?.id ?? '' })).map((l) => l.client_uuid),
      );
      const doServidor = painel.ultimas_leituras ?? [];
      const noServidor = new Set(doServidor.map((l) => l.client_uuid));
      const locais = this.#ultimas.filter(
        (l) => l.local && naFila.has(l.client_uuid) && !noServidor.has(l.client_uuid),
      );
      this.#ultimas = [...locais, ...doServidor].slice(0, 25);
      // A tela pode ter nascido do painel guardado (sem rede): o servidor manda se a contagem
      // foi pausada ou retomada enquanto o aparelho estava fora. Antes de trocar `#contagem`,
      // para a transição ser percebida.
      if (painel.contagem) this.#aplicarPausaExterna(painel.contagem.status === 'PAUSADA');
      this.#contagem = painel.contagem ?? this.#contagem;
      if (painel.meu_total) {
        this.#meuTotal = painel.meu_total;
        // O que ainda está na fila deste aparelho não está no número do servidor.
        for (const l of locais) {
          if (l.produto?.id) this.#somarMeuTotal(Number(l.quantidade_aplicada) || 0, 0, { pintar: false });
        }
        this.#pintarMeuTotal();
      }
      this.#desenharLista();
      this.#atualizarProgresso(painel.progresso);
    } catch (erro) {
      // Encerrada pelo gestor enquanto o aparelho estava fora: sem contagem aberta não há o que
      // bipar (o que sobrou na fila o envio já trata). Qualquer outra falha: a lista local vale.
      if (erro?.codigo === 'SEM_CONTAGEM_ATIVA' && !this.#encerrada) {
        this.#encerrada = true;
        this.#renderErro(erro);
      }
    }
  }

  #encerrada = false;
  #seloRecusadas = null;

  // --- sincronização ---------------------------------------------------------

  #iniciarSync() {
    this.#sync = new SyncEngine({
      auditoriaId: this.#auditoria.id,
      contagemId: this.#contagem.id,
      areaId: this.#areaAtual?.id,
    });

    this.#sync.addEventListener('estado', (e) => {
      this.#atualizarSelo(e.detail);
      this.#atualizarSeloRecusadas();
      // Tudo enviado: troca "na fila" pelas leituras do servidor (agora com
      // id, então dá para desfazer) e atualiza o total do setor.
      if (e.detail?.estado === 'sincronizado') this.#agendarRecarga();
    });
    this.#sync.addEventListener('progresso', (e) => this.#atualizarProgresso(e.detail));

    // O servidor confirmou códigos desconhecidos. Se o aparelho não tinha como
    // saber (catálogo não baixado, cadastro mudou no meio), só o bipe grave
    // avisa: a leitura já está na fila de pendências e nada trava a bipagem.
    this.#sync.addEventListener('pendencias', (e) => {
      if ((e.detail.itens ?? []).length) bipeErro();
    });

    this.#sync.addEventListener('recusadas', (e) => this.#seloRecusadas?.atualizar(e.detail.total));
    // A auditoria já foi encerrada: as recusadas saíram da fila. Um aviso só, no toast padrão.
    this.#sync.addEventListener('recusadas-descartadas', (e) => {
      toast.aviso(e.detail.mensagem, { titulo: 'Leituras recusadas descartadas' });
      this.#atualizarSeloRecusadas();
    });

    this.#sync.addEventListener('rejeitados', (e) => {
      if (e.detail.definitivo) {
        toast.erro(e.detail.mensagem, { titulo: 'Sincronização interrompida' });
      }
    });

    // Pausa feita em outro aparelho (pelo Gestor): bloqueia a bipagem aqui,
    // guarda o que já está na fila e vigia a retomada.
    this.#sync.addEventListener('pausada', () => this.#aplicarPausaExterna(true));
    this.#sync.addEventListener('retomada', () => this.#aplicarPausaExterna(false));

    this.aoDestruir(appStore.observar('online', (online) => {
      this.#atualizarSelo();
      // Voltou a rede: o painel mostrado pode ter vindo do aparelho; atualiza em silêncio.
      if (online) this.#recarregarLeituras();
    }));
    this.aoDestruir(() => clearInterval(this.#vigiaRetomada));
    this.#atualizarSeloRecusadas();
    this.#sync.iniciar();
    if (this.#contagem.status === 'PAUSADA') this.#vigiarRetomada();
  }

  /** Recusadas deste aparelho (do usuário da sessão) para o selo; lido do disco, funciona sem rede. */
  async #recusadasDoAparelho() {
    return scanQueue.recusadas(this.#auditoria.id, this.#contagem.id, { usuarioId: appStore.get('usuario')?.id ?? '' });
  }

  async #atualizarSeloRecusadas() {
    this.#seloRecusadas?.atualizar((await this.#recusadasDoAparelho()).length);
  }

  async #abrirRecusadas() {
    const lista = await this.#recusadasDoAparelho();
    if (lista.length) abrirRecusadasDoAparelho(lista);
  }

  #vigiaRetomada = null;
  #fecharAvisoPausa = null;

  /**
   * Liga/desliga o estado "pausada" vindo de FORA desta tela. A bipagem já
   * respeita `#contagem.status` (`#registrar`), então basta refletir o status
   * e avisar — o motor de envio mantém as leituras na fila durante a pausa.
   */
  #aplicarPausaExterna(pausada) {
    const jaPausada = this.#contagem.status === 'PAUSADA';
    if (pausada === jaPausada) return;
    this.#contagem = { ...this.#contagem, status: pausada ? 'PAUSADA' : 'ABERTA' };
    if (this.#refs.pausar) this.#refs.pausar.textContent = this.#pausada ? 'Retomar' : 'Pausar';
    this.#refs.raiz.classList.toggle('contagem--pausada', this.#pausada);

    if (pausada) {
      this.#fecharAvisoPausa?.();
      this.#fecharAvisoPausa = toast.aviso(
        'O que você já bipou está guardado neste aparelho e será enviado quando a contagem for retomada.',
        { titulo: 'Contagem pausada', duracao: 0 },
      );
      this.#vigiarRetomada();
    } else {
      clearInterval(this.#vigiaRetomada);
      this.#vigiaRetomada = null;
      this.#fecharAvisoPausa?.();
      this.#fecharAvisoPausa = null;
      toast.sucesso('Contagem retomada. Pode continuar bipando.');
      this.#sync?.retomou();
      this.#focar();
    }
  }

  /** Com a fila vazia o motor não tem o que enviar: pergunta ao servidor. */
  #vigiarRetomada() {
    if (this.#vigiaRetomada) return;
    this.#vigiaRetomada = setInterval(async () => {
      try {
        const painel = await contagemApi.obter(this.#auditoria.id);
        if (painel.contagem && painel.contagem.status !== 'PAUSADA') this.#aplicarPausaExterna(false);
      } catch { /* sem rede: tenta no próximo ciclo */ }
    }, 15_000);
  }

  async #atualizarSelo(detalhe) {
    const selo = this.#refs.selo;
    if (!selo) return;

    const pendentes = detalhe?.pendentes ?? (await this.#sync?.pendentes()) ?? 0;
    const offline = !navigator.onLine;
    const estado = detalhe?.estado ?? (offline ? 'offline' : pendentes ? 'enviando' : 'sincronizado');

    const rotulos = {
      sincronizado: 'Tudo enviado',
      enviando: `Enviando ${pendentes}`,
      offline: pendentes ? `${pendentes} na fila` : 'Sem conexão',
      erro: `${pendentes} aguardando rede`,
      bloqueado: 'Envio bloqueado',
      pausado: pendentes ? `${pendentes} guardadas` : 'Pausada',
    };

    selo.className = `sinc sinc--${estado}`;
    selo.querySelector('.sinc__texto').textContent = rotulos[estado] ?? estado;
  }

  #pintarProgressoSetor() {
    if (!this.#refs.progressoTexto || !this.#modoSetor) return;
    this.#refs.progressoTexto.textContent = `${numero(this.#contadosSetor)} produtos neste setor`;
    this.#refs.progressoExtra.textContent = 'somando todos que bipam aqui';
  }

  /** "Você bipou": no setor (quando há um) e na auditoria inteira. */
  #pintarMeuTotal() {
    const alvo = this.#refs.meuTotal;
    if (!alvo) return;
    const t = this.#meuTotal;
    limpar(alvo);
    const noSetor = this.#modoSetor || (this.#areaAtual && !this.#areaAtual.padrao);
    alvo.append(...[
      el('span', { class: 'progresso__meu-rotulo' }, 'Você bipou'),
      el('strong', { class: 'progresso__meu-numero' }, noSetor
        ? `${numero(t.unidades_setor)} un. · ${numero(t.skus_setor)} SKUs`
        : `${numero(t.unidades)} un. · ${numero(t.skus)} SKUs`),
      noSetor
        ? el('span', { class: 'progresso__meu-extra' }, `neste setor · ${numero(t.unidades)} un. no total`)
        : null,
    ].filter(Boolean));
  }

  #somarMeuTotal(unidades, skus, { pintar = true } = {}) {
    const t = this.#meuTotal;
    this.#meuTotal = {
      unidades: Math.max(0, t.unidades + unidades),
      skus: Math.max(0, t.skus + skus),
      unidades_setor: Math.max(0, t.unidades_setor + unidades),
      skus_setor: Math.max(0, t.skus_setor + skus),
    };
    if (pintar) this.#pintarMeuTotal();
  }

  /** Busca no servidor quantos produtos o setor já tem (inclui os colegas). */
  async #atualizarProgressoSetor() {
    if (!this.#modoSetor) return;
    try {
      const r = await contagemApi.progressoPorArea(this.#auditoria.id);
      const area = (r.areas ?? []).find((x) => String(x.id) === String(this.#areaAtual?.id));
      if (area) this.#contadosSetor = Number(area.total_contado ?? 0);
    } catch { /* offline: fica o último número conhecido */ }
    this.#pintarProgressoSetor();
  }

  #atualizarProgresso(progresso) {
    if (this.#modoSetor) { this.#progresso = progresso ?? this.#progresso; return; }
    if (!progresso || !this.#refs.barra) return;
    this.#progresso = progresso;

    const pct = Number(progresso.percentual ?? 0);
    this.#refs.barra.style.width = `${pct}%`;
    this.#refs.barra.parentElement?.setAttribute('aria-valuenow', String(Math.round(pct)));

    this.#refs.progressoTexto.textContent =
      `${progresso.skus_contados} de ${progresso.skus_esperados} SKUs`;

    const extras = [];
    if (progresso.skus_inesperados > 0) {
      extras.push(`${progresso.skus_inesperados} fora do saldo`);
    }
    if (progresso.pendencias > 0) extras.push(`${progresso.pendencias} não identificados`);
    if (progresso.total_auditores > 1) extras.push(`${progresso.total_auditores} auditores`);

    this.#refs.progressoExtra.textContent = extras.join(' · ');
  }

  async #sincronizarCatalogo() {
    // Em silêncio: o catálogo local é detalhe de funcionamento, não algo para o auditor acompanhar.
    const antes = await catalogoCache.estado();
    if (!antes.disponivel) return;
    await catalogoCache.sincronizar(this.#auditoria.id);
  }

  // --- área, pausa e encerramento --------------------------------------------

  #trocarArea(areaId) {
    this.#areaAtual = this.#areas.find((a) => String(a.id) === String(areaId)) ?? this.#areaAtual;
    this.#sync?.definirArea(this.#areaAtual?.id);
    // O acumulado da sessão é por área: manter o número anterior faria o
    // auditor achar que já contou naquela área o que contou na outra.
    this.#acumulado.clear();
    toast.info(`Contando em ${rotuloSetor(this.#areaAtual)}.`, { duracao: 2500 });
    this.#recarregarLeituras();
    this.#focar();
  }

  /**
   * Pausa pessoal. Pausar pede confirmação (um toque sem querer no rodapé,
   * na área do polegar, não pode parar o auditor); retomar é direto. Fica
   * gravada no servidor, que desconta o tempo parado do desempenho dele.
   */
  #alternarPausaPessoal() {
    if (this.#minhaPausa) { this.#retomarPausaPessoal(); return; }

    abrirModal({
      titulo: 'Pausar só você?',
      descricao: 'Os outros auditores continuam contando.',
      conteudo: el('p', {}, 'O que você já bipou fica guardado. O tempo parado não conta no seu desempenho. Para voltar, toque em "Retomar".'),
      acoes: [
        { rotulo: 'Continuar contando' },
        {
          rotulo: 'Pausar',
          classe: 'btn--primario',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            try {
              this.#minhaPausa = await contagemApi.pausarEu(this.#auditoria.id);
              this.#pintarPausa();
              fechar();
              toast.info('Você está em pausa. Os colegas continuam contando.');
            } catch (erro) {
              toast.erro(mensagemDoErro(erro, 'Não foi possível pausar agora.'));
            }
          },
        },
      ],
    });
  }

  async #retomarPausaPessoal() {
    try {
      await contagemApi.retomarEu(this.#auditoria.id);
      this.#minhaPausa = null;
      this.#pintarPausa();
      toast.sucesso('Pausa encerrada. Pode continuar bipando.');
      this.#focar();
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível retomar agora.'));
    }
  }

  #pintarPausa() {
    if (this.#refs.pausar) this.#refs.pausar.textContent = this.#pausada ? 'Retomar' : 'Pausar';
    this.#refs.raiz.classList.toggle('contagem--pausada', this.#pausada);
  }

  async #alternarPausa() {
    const pausando = this.#contagem.status !== 'PAUSADA';
    try {
      this.#contagem = pausando
        ? await contagemApi.pausar(this.#auditoria.id)
        : await contagemApi.retomar(this.#auditoria.id);

      this.#refs.pausar.textContent = pausando ? 'Retomar' : 'Pausar';
      this.#refs.raiz.classList.toggle('contagem--pausada', pausando);
      toast.sucesso(pausando ? 'Contagem pausada.' : 'Contagem retomada.');
      if (!pausando) {
        clearInterval(this.#vigiaRetomada);
        this.#vigiaRetomada = null;
        this.#fecharAvisoPausa?.();
        this.#fecharAvisoPausa = null;
        this.#sync?.retomou();
      }
      this.#focar();
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível mudar o estado da contagem.'));
    }
  }

  /**
   * Encerramento (RN-14).
   *
   * O número de leituras ainda na fila vai junto no pedido: o servidor não
   * tem como saber disso sozinho, e encerrar com fila pendente perderia
   * contagem. Se houver, nem chegamos a pedir — o aviso é local e imediato.
   */
  async #finalizar() {
    const usuarioId = appStore.get('usuario')?.id ?? '';
    const minhas = await scanQueue.total(this.#auditoria.id, this.#contagem.id, { usuarioId });
    const deOutros = await scanQueue.totalDeOutros(this.#auditoria.id, this.#contagem.id, usuarioId);
    const naFila = minhas + deOutros;

    const recusadasLocais = (await scanQueue.recusadasNaoEnviadas(this.#auditoria.id, this.#contagem.id, { usuarioId })).length;
    if (recusadasLocais > 0) {
      toast.aviso(bloqueioPorRecusadasLocais(recusadasLocais), { titulo: 'Leituras recusadas' });
      this.#sync?.sincronizar();
      return;
    }

    if (naFila > 0) {
      toast.aviso(mensagemFilaPendente({ minhas, deOutros }), { titulo: 'Fila pendente' });
      this.#sync?.sincronizar();
      return;
    }

    // Setores atribuídos: o Gestor pode encerrar com setor aberto, sabendo quais
    // serão fechados como estão (registrado na trilha).
    const abertos = this.#auditoria.setores_atribuidos
      ? this.#areas.filter((x) => !x.padrao && x.status !== 'CONCLUIDA').map((x) => x.nome)
      : [];
    const naoReconhecidas = await contagemApi.progresso(this.#auditoria.id)
      .then((p) => p.pendencias ?? 0, () => 0);
    const confirmado = await confirmar({
      titulo: 'Encerrar a contagem',
      mensagem: (abertos.length
        ? `Ainda há ${abertos.length === 1 ? 'um setor aberto' : `${abertos.length} setores abertos`}: `
          + `${abertos.join(', ')}. Ao encerrar, ${abertos.length === 1 ? 'ele será fechado' : 'eles serão fechados'} `
          + 'como está e o que não foi contado ficará como falta. Isso fica registrado. Confirma?'
        : 'Depois de encerrada, nenhuma leitura pode ser incluída nesta contagem. '
          + (this.#auditoria.setores_atribuidos
            ? 'Confirme que todos os setores foram percorridos. Correções depois disso são feitas '
              + 'editando a quantidade na tela de divergências.'
            : 'Confirme que a loja inteira foi percorrida.'))
        + (this.#auditoria.setores_livres && naoReconhecidas > 0
          ? ` ${naoReconhecidas} leitura(s) de código não reconhecido ficam na fila de pendências `
            + 'e precisam ser tratadas antes de fechar a auditoria.'
          : ''),
      rotuloConfirmar: abertos.length ? 'Encerrar e fechar setores' : 'Encerrar',
    });
    if (!confirmado) return;

    try {
      const resultado = await contagemApi.finalizar(this.#auditoria.id, naFila, {
        fecharSetoresAbertos: abertos.length > 0,
      });
      toast.sucesso(
        `Contagem encerrada: ${resultado.resumo.skus_contados} SKUs por `
        + `${resultado.resumo.total_auditores} auditor(es).`,
      );
      this.props.router.navegar(`/auditorias/${this.#auditoria.id}`);
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível encerrar.'), {
        titulo: erro.codigo === 'PENDENCIAS' ? 'Pendências impedem o encerramento' : undefined,
      });
      this.#mostrarPendencias(erro);
    }
  }

  /** A lista COMPLETA do que falta, não a primeira pendência (RN-14/RN-30). */
  #mostrarPendencias(erro) {
    const pendencias = erro?.detalhes?.pendencias;
    if (!Array.isArray(pendencias) || !pendencias.length) return;

    const recusadas = recusadasDaPendencia(erro);
    abrirModal({
      titulo: 'Falta resolver',
      conteudo: el('ul', { class: 'lista-simples' }, pendencias.map((p) =>
        el('li', {}, [
          el('strong', {}, p.codigo === 'LEITURAS_RECUSADAS' ? mensagemBloqueioDoServidor(recusadas || 1) : p.mensagem),
          el('span', { class: 'sub mono' }, p.codigo),
        ]))),
      acoes: [
        recusadas
          ? {
            rotulo: 'Abrir a auditoria',
            classe: 'btn--primario',
            executar: () => this.props.router.navegar(`/auditorias/${this.#auditoria.id}`),
          }
          : {
            rotulo: 'Ver pendências',
            classe: 'btn--primario',
            executar: () =>
              this.props.router.navegar(`/auditorias/${this.#auditoria.id}/contagem/pendencias`),
          },
        { rotulo: 'Fechar' },
      ],
    });
  }

  #renderErro(erro) {
    limpar(this.#refs.raiz);
    this.#refs.raiz.append(
      el('div', { class: 'contagem__erro' }, [
        el('h1', {}, 'Contagem indisponível'),
        el('p', {}, mensagemDoErro(erro, 'Não foi possível abrir a contagem.')),
        erro.detalhe ? el('p', { class: 'texto-suave' }, erro.detalhe) : null,
        el('a', {
          class: 'btn btn--primario',
          href: `/auditorias/${this.props.params.id}`,
          'data-rota': '',
        }, 'Voltar à auditoria'),
      ]),
    );
  }
}

function vibrar(padrao) {
  try {
    navigator.vibrate?.(padrao);
  } catch {
    /* aparelho sem suporte: o retorno visual já aconteceu */
  }
}
