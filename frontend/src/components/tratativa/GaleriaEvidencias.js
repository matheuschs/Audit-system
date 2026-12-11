import { el } from '../../utils/dom.js';
import { icone } from '../ui/icones.js';
import { tamanhoLegivel } from '../../utils/format.js';

/**
 * Grade de evidências anexadas — usada em T28 (revisão) e reaproveitável em
 * qualquer outro lugar que precise mostrar "o que foi anexado a este item".
 *
 * Cada card é um botão que chama `aoAbrir(indice)`: quem monta a galeria
 * decide o que "abrir" significa (hoje, T29 — `abrirVisualizadorEvidencias`).
 * A miniatura de imagem é pré-carregada via `tratativaApi.evidencias.baixar`
 * (rota autenticada; não dá para usar `<img src>` direto — ver o comentário
 * em `tratativaApi.js`); PDF só baixa quando alguém pede, porque a única
 * ação possível com ele é abrir/baixar mesmo.
 */

export function galeriaEvidencias({ evidencias, carregarUrl, aoAbrir }) {
  const ativas = evidencias.filter((e) => !e.excluida);
  if (ativas.length === 0) {
    return el('p', { class: 'trat-secao__nota' }, 'Nenhuma evidência anexada.');
  }

  const grade = el('div', { class: 'trat-galeria' }, ativas.map((evidencia, indice) => {
    const ehImagem = (evidencia.mime_type ?? '').startsWith('image/');
    const ehPdf = evidencia.mime_type === 'application/pdf';

    const rotuloAbrir = `Abrir evidência ${evidencia.arquivo_nome}`;
    const visual = el('button', {
      class: ehImagem ? 'trat-galeria__miniatura' : 'trat-galeria__arquivo',
      type: 'button',
      'aria-label': rotuloAbrir,
      title: rotuloAbrir,
      onclick: () => aoAbrir(indice),
    }, ehImagem ? null : icone(ehPdf ? 'arquivo' : 'anexo', { tamanho: 28 }));

    if (ehImagem && carregarUrl) {
      carregarUrl(evidencia).then((url) => {
        visual.style.backgroundImage = `url("${url}")`;
      }).catch(() => {
        const rotuloFalha = `Não foi possível carregar a prévia de ${evidencia.arquivo_nome}. Clique para tentar abrir.`;
        visual.replaceChildren(icone('alerta', { tamanho: 28 }));
        visual.setAttribute('aria-label', rotuloFalha);
        visual.setAttribute('title', rotuloFalha);
      });
    }

    return el('div', { class: 'trat-galeria__item' }, [
      visual,
      el('span', { class: 'trat-galeria__nome', title: evidencia.arquivo_nome }, evidencia.arquivo_nome),
      el('span', { class: 'trat-galeria__meta mono' }, tamanhoLegivel(evidencia.tamanho_bytes)),
    ]);
  }));

  return grade;
}

export default { galeriaEvidencias };
