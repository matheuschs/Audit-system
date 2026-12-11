import { el } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';

/**
 * "Checklist da próxima etapa" — usa `GET .../pendencias-encerramento`
 * (`cicloVidaService.pendenciasEncerramento`), endpoint que já existia no
 * client (`auditorias.pendencias`) mas nenhuma tela chamava. Shape:
 * `{pode_finalizar, pendencias:[{codigo,mensagem}]}`.
 *
 * A lista real só traz o que FALTA; cada item vira uma linha de alerta. Lista
 * vazia = uma única linha de confirmação, nunca uma lista vazia sem explicação.
 */
export function detalheChecklist({ pendencias, pode_finalizar: podeFinalizar }) {
  return el('section', { class: 'cartao aud-det__card' }, [
    el('h2', { class: 'cartao__titulo' }, 'Checklist da próxima etapa'),
    pendencias.length
      ? el('ul', { class: 'aud-det__checklist' }, pendencias.map((p) =>
          el('li', {}, [
            icone('alerta', { tamanho: 15, classe: 'aud-det__checklist-icone' }),
            el('span', {}, p.mensagem),
          ])))
      : el('p', { class: 'aud-det__checklist-ok' },
          [icone('confirmar', { tamanho: 15 }), podeFinalizar ? ' Pronta para avançar.' : ' Nada pendente no momento.']),
  ]);
}

export default { detalheChecklist };
