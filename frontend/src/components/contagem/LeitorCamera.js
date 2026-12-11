import { el } from '../../utils/dom.js';
import { icone } from '../ui/icones.js';
import { decodificarQuadro } from './decodificadorEan.js';
import { criarFiltroRepeticao } from '../../utils/filtroRepeticao.js';
import { ehCodigoDeBarras } from '../../utils/leituraCodigo.js';
import { bipeAcerto, prepararSom } from '../../services/som.js';

/**
 * Leitura de código de barras pela câmera do aparelho (R-16).
 *
 * Terceiro modo de entrada da contagem, ao lado do leitor físico e da
 * digitação manual — nunca os substitui.
 *
 * **Dois motores de detecção, um comportamento.** Onde existe a
 * `BarcodeDetector` API nativa (Chrome no Android), é ela que decodifica:
 * é acelerada pelo sistema, gasta menos bateria e lê mais formatos. Onde não
 * existe — e isso é TODO iPhone, porque todo navegador no iOS é WebKit e o
 * Safari não implementa a API — o visor cai para o decodificador próprio de
 * `decodificadorEan.js`, que cobre EAN-13, EAN-8, UPC-A e UPC-E.
 *
 * Até a versão anterior não havia queda: sem `BarcodeDetector` o botão de
 * câmera simplesmente não aparecia, e metade da frota de aparelhos de uma
 * loja ficava sem o recurso. O leitor físico e o teclado continuam sendo o
 * caminho garantido — mas "garantido" não precisava significar "único no
 * iPhone".
 *
 * Fica aberto entre leituras, como um leitor físico: parar para fechar a
 * cada bipagem quebraria o ritmo que o resto da tela de contagem protege.
 */

// Só código de barras: QR code saiu da lista (decisão do usuário em
// 03/11/2026) — o visor nem procura QR, e o que vier mesmo assim é descartado
// em `cicloNativo` sem pulso, bipe nem aviso.
const FORMATOS_NATIVOS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39'];

// A API nativa é barata; o motor próprio desenha um quadro num canvas antes
// de decodificar, então respira um pouco mais entre ciclos. Os dois ficam bem
// acima do ritmo de bipagem de uma pessoa, e é a bateria que agradece.
const INTERVALO_NATIVO_MS = 200;
const INTERVALO_PROPRIO_MS = 260;

/** Tempo FORA do quadro para o mesmo código contar de novo (ver `filtroRepeticao.js`). */
const AUSENCIA_PARA_RECONTAR_MS = 1000;

/** Largura máxima do recorte enviado ao decodificador próprio. */
const LARGURA_ANALISE_MAX = 1280;

export function suportado() {
  // Não exige `BarcodeDetector`: com o motor próprio, basta a câmera. Em
  // origem insegura o navegador nem expõe `mediaDevices`, então o botão
  // desaparece sozinho fora de HTTPS/localhost — ver R-16 em
  // `docs/07-riscos-tecnicos.md`.
  return typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

/** Se a detecção será feita pelo sistema ou pelo motor deste projeto. */
export function motor() {
  return typeof window !== 'undefined' && 'BarcodeDetector' in window ? 'nativo' : 'proprio';
}

/**
 * Abre o visor em tela cheia.
 *
 * `aoDetectar(codigo)` é chamado a cada código novo; `aoDigitar()` é o escape
 * para quando a etiqueta está rasgada ou a luz não ajuda — fecha a câmera e
 * devolve o auditor ao teclado, sem obrigá-lo a sair da contagem para isso.
 */
export function abrir({ aoDetectar, aoDigitar }) {
  let stream = null;
  let track = null;
  let detector = null;
  let intervalId = null;
  let ocupado = false;
  let canvas = null;
  let contexto = null;
  const filtroRepeticao = criarFiltroRepeticao({ ausenciaMs: AUSENCIA_PARA_RECONTAR_MS });

  const video = el('video', {
    class: 'leitor-camera__video',
    autoplay: true,
    playsinline: true,
    muted: true,
  });

  const moldura = el('div', { class: 'leitor-camera__moldura' }, [
    el('span', { class: 'leitor-camera__canto leitor-camera__canto--tl' }),
    el('span', { class: 'leitor-camera__canto leitor-camera__canto--tr' }),
    el('span', { class: 'leitor-camera__canto leitor-camera__canto--bl' }),
    el('span', { class: 'leitor-camera__canto leitor-camera__canto--br' }),
  ]);

  const legenda = el('p', { class: 'leitor-camera__legenda' }, 'Aponte para o código de barras');

  // `hidden` não é confiável aqui: `reset.css` declara `video,svg{display:block}`
  // e este próprio arquivo declara `display:flex` nos contêineres do visor —
  // regras de autor batem `[hidden]{display:none}` do user-agent independente
  // de especificidade (origens diferentes). `style.display` inline resolve.
  const areaErro = el('div', { class: 'leitor-camera__erro', style: { display: 'none' } });

  const botaoFechar = el('button', {
    class: 'leitor-camera__botao',
    type: 'button',
    'aria-label': 'Fechar câmera',
    title: 'Fechar câmera',
    onclick: () => fechar(),
  }, icone('fechar', { tamanho: 22 }));

  const topo = el('div', { class: 'leitor-camera__topo' }, [botaoFechar]);

  // A alternativa ao teclado fica visível o tempo todo, dentro do visor: quem
  // não conseguiu ler o código não deveria precisar descobrir que existe um
  // outro caminho fechando a câmera primeiro (RN-10 já previa a digitação).
  const rodape = aoDigitar
    ? el('div', { class: 'leitor-camera__rodape' }, [
        el('button', {
          class: 'leitor-camera__digitar',
          type: 'button',
          onclick: () => {
            fechar();
            aoDigitar();
          },
        }, 'Digitar código'),
      ])
    : null;

  const dialogo = el('dialog', {
    class: 'leitor-camera',
    'aria-label': 'Leitura de código de barras pela câmera',
  }, [
    topo,
    video,
    el('div', { class: 'leitor-camera__visor' }, moldura),
    legenda,
    rodape,
    areaErro,
  ]);

  function pararTudo() {
    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
    }
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    track = null;
    // Soltar o srcObject junto: em alguns navegadores o elemento segura o
    // último quadro e mantém o indicador de câmera aceso mesmo com a track
    // parada. A câmera não pode ficar ligada em segundo plano.
    video.srcObject = null;
    canvas = null;
    contexto = null;
  }

  function fechar() {
    if (dialogo.open) dialogo.close();
    else {
      pararTudo();
      dialogo.remove();
    }
  }

  // Fecha pelo ×, mas também pelo Escape nativo do <dialog> — a limpeza
  // precisa acontecer nos dois casos, daí ficar presa no evento 'close'.
  dialogo.addEventListener('close', () => {
    pararTudo();
    dialogo.remove();
  });

  function mostrarErro(erro) {
    const mensagens = {
      NotAllowedError: 'Permissão de câmera negada. Ative nas configurações do navegador ou '
        + 'use o teclado.',
      NotFoundError: 'Nenhuma câmera encontrada neste aparelho.',
      NotReadableError: 'A câmera está sendo usada por outro aplicativo.',
      OverconstrainedError: 'A câmera deste aparelho não atende ao formato pedido.',
      SecurityError: 'A câmera exige uma conexão segura (HTTPS). Use o teclado por enquanto.',
    };

    areaErro.textContent = mensagens[erro?.name] ?? 'Não foi possível abrir a câmera.';

    if (aoDigitar) {
      areaErro.append(el('button', {
        class: 'btn btn--primario',
        type: 'button',
        onclick: () => {
          fechar();
          aoDigitar();
        },
      }, 'Digitar código'));
    }

    areaErro.append(el('button', {
      class: 'btn btn--secundario',
      type: 'button',
      onclick: () => fechar(),
    }, 'Fechar'));

    areaErro.style.display = 'flex';
    video.style.display = 'none';
    moldura.parentElement.style.display = 'none';
    legenda.style.display = 'none';
    if (rodape) rodape.style.display = 'none';
  }

  function configurarLanterna() {
    [track] = stream.getVideoTracks();
    let ligada = false;

    let capacidades;
    try {
      capacidades = track.getCapabilities?.();
    } catch {
      return; // navegador expõe a track mas não getCapabilities: sem lanterna, sem erro
    }
    if (!capacidades?.torch) return;

    // Botão de estado (liga/desliga): `aria-pressed` + rótulo que muda —
    // mesmo padrão do olho da senha em campos.js. Sem isso, o leitor de tela
    // anuncia "Alternar lanterna" sem dizer se ela está ligada ou não.
    const sincronizar = () => {
      const rotulo = ligada ? 'Desligar lanterna' : 'Ligar lanterna';
      botao.setAttribute('aria-label', rotulo);
      botao.setAttribute('title', rotulo);
      botao.setAttribute('aria-pressed', String(ligada));
      botao.classList.toggle('leitor-camera__botao--ativo', ligada);
    };

    const botao = el('button', {
      class: 'leitor-camera__botao',
      type: 'button',
      'aria-label': 'Ligar lanterna',
      title: 'Ligar lanterna',
      'aria-pressed': 'false',
      onclick: async () => {
        ligada = !ligada;
        sincronizar();
        try {
          await track.applyConstraints({ advanced: [{ torch: ligada }] });
        } catch {
          ligada = !ligada;
          sincronizar();
        }
      },
    }, icone('lanterna', { tamanho: 22 }));
    topo.append(botao);
  }

  /**
   * Confirmação da leitura: pulso na moldura, vibração e um bipe curto.
   *
   * O bipe não é enfeite: `navigator.vibrate` não existe no iOS, exatamente
   * nos aparelhos que dependem do motor próprio. Sem som, o auditor de costas
   * para a tela não teria nenhuma confirmação de que a leitura entrou.
   */
  function pulsoSucesso() {
    moldura.classList.add('leitor-camera__moldura--sucesso');
    setTimeout(() => moldura.classList.remove('leitor-camera__moldura--sucesso'), 350);

    try {
      navigator.vibrate?.(18);
    } catch {
      /* aparelho sem suporte: o pulso visual já aconteceu */
    }

    // Mesmo bipe da contagem (`services/som.js`): o botão de silenciar vale
    // também aqui.
    bipeAcerto();
  }

  /**
   * Conta o código só se ele é novo ou voltou ao quadro depois de sair
   * (`utils/filtroRepeticao.js`). Produto parado na frente da câmera conta
   * uma vez só.
   */
  function registrarSeNovo(codigo, agora) {
    // Texto que não é código de produto (um Code 128 com URL, por exemplo):
    // ignorado sem pulso nem bipe, como o QR code.
    if (!ehCodigoDeBarras(codigo)) return;
    if (!filtroRepeticao.deveContar(codigo, agora)) return;
    pulsoSucesso();
    aoDetectar(codigo.trim());
  }

  function limparCooldown(agora) {
    filtroRepeticao.limpar(agora);
  }

  // --- motor nativo ---------------------------------------------------------

  async function cicloNativo() {
    const resultados = await detector.detect(video);
    const agora = Date.now();
    for (const resultado of resultados) {
      if (resultado.format === 'qr_code') continue;
      registrarSeNovo(resultado.rawValue, agora);
    }
    limparCooldown(agora);
  }

  // --- motor próprio --------------------------------------------------------

  /**
   * Recorta a faixa central do quadro e manda decodificar.
   *
   * Recorta na ALTURA, nunca na largura. A tentação é recortar exatamente o
   * retângulo da moldura, mas cortar a largura decepa a zona de silêncio que
   * o decodificador exige nas pontas — e o código pararia de ler justamente
   * quando o auditor chega perto o bastante para preencher a tela. Na altura
   * o corte só ajuda: descarta a etiqueta da prateleira de cima, que é o
   * vizinho que mais causa leitura do produto errado.
   */
  function cicloProprio() {
    const largura = video.videoWidth;
    const altura = video.videoHeight;
    if (!largura || !altura) return; // primeiro quadro ainda não chegou

    const escala = Math.min(1, LARGURA_ANALISE_MAX / largura);
    const larguraAlvo = Math.round(largura * escala);
    // A faixa acompanha a proporção da moldura desenhada na tela (~1/3 da
    // altura), com folga para a mão que treme.
    const alturaFonte = Math.round(altura * 0.36);
    const alturaAlvo = Math.max(24, Math.round(alturaFonte * escala));

    if (!canvas || canvas.width !== larguraAlvo || canvas.height !== alturaAlvo) {
      canvas = new OffscreenCanvasOuElemento(larguraAlvo, alturaAlvo);
      contexto = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!contexto) return;

    contexto.drawImage(
      video,
      0, Math.round((altura - alturaFonte) / 2), largura, alturaFonte,
      0, 0, larguraAlvo, alturaAlvo,
    );

    const { data } = contexto.getImageData(0, 0, larguraAlvo, alturaAlvo);

    // RGBA → luminância, com os pesos do ZXing. Converter uma vez aqui evita
    // que o decodificador precise saber que existe canal de cor.
    const cinza = new Uint8ClampedArray(larguraAlvo * alturaAlvo);
    for (let i = 0, p = 0; p < cinza.length; i += 4, p += 1) {
      cinza[p] = (data[i] * 306 + data[i + 1] * 601 + data[i + 2] * 117) >> 10;
    }

    const lido = decodificarQuadro(cinza, larguraAlvo, alturaAlvo);
    const agora = Date.now();
    if (lido) registrarSeNovo(lido.codigo, agora);
    limparCooldown(agora);
  }

  /** `OffscreenCanvas` onde existir; `<canvas>` solto onde não (Safari antigo). */
  function OffscreenCanvasOuElemento(largura, altura) {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(largura, altura);
    const elemento = document.createElement('canvas');
    elemento.width = largura;
    elemento.height = altura;
    return elemento;
  }

  // --- ciclo ----------------------------------------------------------------

  async function ciclo(executar) {
    if (ocupado) return;
    ocupado = true;
    try {
      await executar();
    } catch {
      /* quadro ilegível ou câmera momentaneamente indisponível: tenta no próximo */
    } finally {
      ocupado = false;
    }
  }

  async function iniciar() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        // `ideal` e não `exact`: num aparelho só com câmera frontal, `exact`
        // falharia com OverconstrainedError em vez de abrir a que existe.
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      video.srcObject = stream;
      await video.play().catch(() => {});

      // Preparado aqui, dentro do gesto que abriu a câmera: o iOS só permite
      // áudio a partir de interação do usuário.
      prepararSom();

      configurarLanterna();

      if (motor() === 'nativo') {
        detector = new BarcodeDetector({ formats: FORMATOS_NATIVOS });
        intervalId = setInterval(() => ciclo(cicloNativo), INTERVALO_NATIVO_MS);
      } else {
        legenda.textContent = 'Aponte para o código de barras (EAN ou UPC)';
        intervalId = setInterval(() => ciclo(cicloProprio), INTERVALO_PROPRIO_MS);
      }
    } catch (erro) {
      mostrarErro(erro);
    }
  }

  document.body.append(dialogo);
  dialogo.showModal();
  iniciar();

  return { fechar };
}

export default { suportado, motor, abrir };
