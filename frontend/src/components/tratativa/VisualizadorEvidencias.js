import { el } from '../../utils/dom.js';
import { icone } from '../ui/icones.js';
import { abrirModal } from '../ui/Modal.js';
import { dataHora } from '../../utils/format.js';
import { mensagemDoErro } from '../../services/erros.js';
import toast from '../ui/Toast.js';
import { tamanhoLegivel } from '../../utils/format.js';

/**
 * T29 — Visualizador de evidências.
 *
 * Construído sobre `abrirModal` (que já é um `<dialog>` nativo): foco preso,
 * Esc fecha, clique fora fecha, foco volta ao elemento de origem ao fechar —
 * tudo isso vem de graça do elemento nativo, sem reimplementar overlay.
 *
 * Cada evidência baixa sob demanda (`carregarUrl`), nunca todas de uma vez —
 * são blob URLs de uma rota autenticada, e quem chama (`DivergenciasPage.js`)
 * já rastreia a lista para revogar ao fechar o modal de detalhe. Este
 * componente também revoga as URLs que ELE MESMO criou (as que o modal de
 * detalhe ainda não tinha pedido) quando fecha, então abrir o visualizador
 * repetidas vezes não acumula blobs órfãos.
 *
 * "Baixar todas" do briefing não entrou: não existe endpoint de download em
 * lote no backend (`GET .../evidencias/:id/arquivo` é por arquivo), e
 * inventar um botão para uma rota que não existe seria pior que omiti-lo.
 */

/**
 * @param {object} opcoes
 * @param {object[]} opcoes.evidencias lista de evidências (mesmo escopo, já filtradas de excluídas)
 * @param {number} [opcoes.indiceInicial]
 * @param {(evidencia) => Promise<{url: string, mime: string}>} opcoes.carregarUrl
 * @param {(url: string) => void} [opcoes.aoRevogar] chamado para cada blob URL que ESTE componente criou, ao fechar
 * @returns {{ fechar: () => void }}
 */
export function abrirVisualizadorEvidencias({ evidencias, indiceInicial = 0, carregarUrl, aoRevogar }) {
  let indice = Math.min(Math.max(indiceInicial, 0), evidencias.length - 1);
  const urlsProprias = new Map(); // evidencia.id -> url

  const areaVisual = el('div', { class: 'trat-visu__area' });
  const contador = el('span', { class: 'trat-visu__contador' });
  const nome = el('p', { class: 'trat-visu__nome' });
  const meta = el('div', { class: 'trat-visu__meta' });
  const miniaturas = el('div', { class: 'trat-visu__miniaturas', role: 'tablist', 'aria-label': 'Evidências' });

  const botaoBaixar = el('a', {
    class: 'btn btn--secundario', download: '', href: '#',
  }, [icone('baixar', { tamanho: 16 }), ' Baixar']);

  const rotuloAnterior = 'Evidência anterior';
  const rotuloProxima = 'Próxima evidência';
  const botaoAnterior = el('button', {
    class: 'trat-visu__nav trat-visu__nav--anterior', type: 'button',
    'aria-label': rotuloAnterior, title: rotuloAnterior,
    onclick: () => navegar(-1),
  }, icone('voltar', { tamanho: 22 }));
  const botaoProxima = el('button', {
    class: 'trat-visu__nav trat-visu__nav--proxima', type: 'button',
    'aria-label': rotuloProxima, title: rotuloProxima,
    onclick: () => navegar(1),
  }, icone('avancar', { tamanho: 22 }));

  function ehImagem(e) { return (e.mime_type ?? '').startsWith('image/'); }
  function ehPdf(e) { return e.mime_type === 'application/pdf'; }

  async function carregar(evidencia) {
    if (urlsProprias.has(evidencia.id)) return urlsProprias.get(evidencia.id);
    const { url } = await carregarUrl(evidencia);
    urlsProprias.set(evidencia.id, url);
    return url;
  }

  async function desenhar() {
    const evidencia = evidencias[indice];

    contador.textContent = ehImagem(evidencia)
      ? `Imagem ${indice + 1} de ${evidencias.length}`
      : `Arquivo ${indice + 1} de ${evidencias.length}`;
    nome.textContent = evidencia.arquivo_nome;
    botaoAnterior.disabled = evidencias.length <= 1;
    botaoProxima.disabled = evidencias.length <= 1;

    meta.replaceChildren(
      el('div', { class: 'trat-visu__meta-item' }, [
        icone('usuario', { tamanho: 16 }),
        el('span', {}, [
          el('span', { class: 'trat-visu__meta-rotulo' }, 'Enviado por'),
          el('span', {}, evidencia.enviado_por?.nome ?? '—'),
        ]),
      ]),
      el('div', { class: 'trat-visu__meta-item' }, [
        icone('data', { tamanho: 16 }),
        el('span', {}, [
          el('span', { class: 'trat-visu__meta-rotulo' }, 'Data de envio'),
          el('span', {}, dataHora(evidencia.created_at)),
        ]),
      ]),
      el('div', { class: 'trat-visu__meta-item' }, [
        icone('arquivo', { tamanho: 16 }),
        el('span', {}, [
          el('span', { class: 'trat-visu__meta-rotulo' }, 'Tamanho'),
          el('span', {}, tamanhoLegivel(evidencia.tamanho_bytes)),
        ]),
      ]),
    );

    areaVisual.replaceChildren(el('p', { class: 'trat-visu__carregando' }, 'Carregando…'));
    botaoBaixar.removeAttribute('href');

    try {
      const url = await carregar(evidencia);
      botaoBaixar.href = url;
      botaoBaixar.setAttribute('download', evidencia.arquivo_nome);

      if (ehImagem(evidencia)) {
        areaVisual.replaceChildren(el('img', {
          class: 'trat-visu__imagem', src: url, alt: evidencia.descricao || evidencia.arquivo_nome,
        }));
      } else if (ehPdf(evidencia)) {
        // `<iframe>` sobre o blob: o navegador usa o próprio visualizador de
        // PDF nativo. Sem biblioteca nova para um caso que o browser já
        // resolve sozinho.
        areaVisual.replaceChildren(el('iframe', {
          class: 'trat-visu__pdf', src: url, title: evidencia.arquivo_nome,
        }));
      } else {
        areaVisual.replaceChildren(el('div', { class: 'trat-visu__sem-previa' }, [
          icone('arquivo', { tamanho: 40 }),
          el('p', {}, 'Este tipo de arquivo não tem prévia. Baixe para abrir.'),
        ]));
      }
    } catch (erro) {
      areaVisual.replaceChildren(el('div', { class: 'trat-visu__sem-previa' }, [
        icone('alerta', { tamanho: 40 }),
        el('p', {}, mensagemDoErro(erro, 'Não foi possível carregar esta evidência.')),
      ]));
      toast.erro(mensagemDoErro(erro, 'Não foi possível carregar a evidência.'));
    }

    for (const botao of miniaturas.children) {
      const ativo = Number(botao.dataset.indice) === indice;
      botao.classList.toggle('trat-visu__miniatura--ativa', ativo);
      botao.setAttribute('aria-selected', String(ativo));
      botao.tabIndex = ativo ? 0 : -1;
    }
    miniaturas.children[indice]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function navegar(delta) {
    if (evidencias.length <= 1) return;
    indice = (indice + delta + evidencias.length) % evidencias.length;
    desenhar();
  }

  evidencias.forEach((evidencia, i) => {
    const rotulo = `Ver ${evidencia.arquivo_nome}`;
    const botao = el('button', {
      class: 'trat-visu__miniatura', type: 'button', role: 'tab',
      dataset: { indice: String(i) },
      'aria-label': rotulo, title: rotulo,
      onclick: () => { indice = i; desenhar(); },
    });
    if (ehImagem(evidencia)) {
      carregar(evidencia).then((url) => { botao.style.backgroundImage = `url("${url}")`; }).catch(() => {});
    } else {
      botao.append(icone(ehPdf(evidencia) ? 'arquivo' : 'anexo', { tamanho: 18 }));
    }
    miniaturas.append(botao);
  });

  // Teclado: setas navegam mesmo sem foco nas miniaturas — é o gesto mais
  // natural num visualizador de imagens, e o <dialog> já prende o foco
  // dentro do modal, então isto não vaza para o resto da página.
  function aoTeclar(evento) {
    if (evento.key === 'ArrowLeft') navegar(-1);
    else if (evento.key === 'ArrowRight') navegar(1);
  }

  const conteudo = el('div', { class: 'trat-visu' }, [
    el('div', { class: 'trat-visu__principal' }, [
      evidencias.length > 1 ? botaoAnterior : null,
      areaVisual,
      evidencias.length > 1 ? botaoProxima : null,
    ]),
    el('div', { class: 'trat-visu__rodape' }, [
      el('div', { class: 'trat-visu__info' }, [
        el('p', { class: 'trat-visu__nome-linha' }, [nome, contador]),
        meta,
      ]),
      botaoBaixar,
    ]),
    evidencias.length > 1 ? miniaturas : null,
  ].filter(Boolean));

  const { elemento, fechar } = abrirModal({
    titulo: 'Visualizar evidências',
    largura: '56rem',
    conteudo,
    acoes: [{ rotulo: 'Fechar' }],
    aoFechar: () => {
      for (const url of urlsProprias.values()) aoRevogar?.(url);
    },
  });

  // O `<dialog>` recebe o foco inicial do `showModal()`, não o `conteudo` —
  // por isso o listener de teclado vai no elemento do modal, não numa div
  // interna: um keydown que começa no <dialog> nunca chegaria a um handler
  // dentro dele (eventos sobem, não descem).
  elemento.addEventListener('keydown', aoTeclar);

  desenhar();

  return { fechar };
}

export default { abrirVisualizadorEvidencias };
