import { el } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import { data as formatarData } from '../../utils/format.js';
import { nomesDosAuditores } from './novaAuditoriaPassos.js';
import { rotuloCurtoSetor } from './novaAuditoriaSetores.js';

/**
 * Painel "Resumo da auditoria" — validado como mockup em
 * `/mockups/auditorias/nova` (aprovado). Elemento novo: não havia precedente
 * de painel lateral reagindo a formulário em nenhuma tela do projeto antes
 * desta.
 *
 * Diferença da versão de mockup: aqui `obterLojas()` é uma FUNÇÃO (não um
 * array fixo) — a página monta este painel antes de `GET /lojas` responder
 * (`aoMontar` é assíncrono), então o painel precisa reler a lista mais
 * recente a cada `atualizar()`, não guardar a cópia vazia do momento em que
 * foi criado.
 *
 * Cada linha só aparece PREENCHIDA quando o campo correspondente tem valor;
 * "Não informado" em itálico cinza para o resto, nunca um traço vazio (que
 * pareceria erro de carregamento).
 */

function linha(rotulo, valorFormatado, { nomeIcone } = {}) {
  const preenchido = valorFormatado !== null && valorFormatado !== undefined && valorFormatado !== '';
  return el('div', { class: 'aud-resumo-item' }, [
    el('div', { class: 'aud-resumo-item__topo' }, [
      nomeIcone ? icone(nomeIcone, { tamanho: 14, classe: 'aud-resumo-item__icone' }) : null,
      el('span', { class: 'aud-resumo-item__rotulo' }, rotulo),
    ]),
    el('span', {
      class: `aud-resumo-item__valor${preenchido ? '' : ' aud-resumo-item__valor--vazio'}`,
    }, preenchido ? valorFormatado : 'Não informado'),
  ]);
}

/**
 * @param {() => object[]} obterLojas devolve `[{id, codigo_loja, nome_loja}]`
 *   no momento da chamada — função, não valor, porque a lista pode ainda
 *   estar vazia quando o painel é criado.
 * @param {{valor:string, rotulo:string}[]} tipos os 4 tipos reais (fixos).
 */
export function novaAuditoriaResumo(obterLojas, tipos, obterUsuarios = () => []) {
  const corpo = el('div', { class: 'aud-resumo__corpo' });

  const elemento = el('aside', {
    class: 'cartao aud-resumo',
    'aria-label': 'Resumo da auditoria',
  }, [
    el('h2', { class: 'cartao__titulo aud-resumo__titulo' }, 'Resumo da auditoria'),
    el('p', { class: 'sub aud-resumo__legenda' }, 'Confira as informações cadastradas.'),
    corpo,
  ]);

  /** @param {object} estado O mesmo objeto de estado do formulário da página. */
  function atualizar(estado) {
    const loja = obterLojas().find((l) => l.id === estado.loja_id);
    const tipo = tipos.find((t) => t.valor === estado.tipo);

    // `Node.replaceChildren()` nativo não filtra `null`/`undefined` como o
    // `el()`/`anexar()` do projeto fazem — sem o `.filter(Boolean)`, um item
    // condicional ausente vira o TEXTO "null" no DOM (achado real do
    // mockup, corrigido aqui de origem).
    const itens = [
      linha('Loja', loja ? `${loja.nome_loja} · ${loja.codigo_loja}` : null, { nomeIcone: 'loja' }),
      linha('Tipo de auditoria', tipo?.rotulo ?? null, { nomeIcone: 'auditoria' }),
      estado.tipo === 'CICLICA' && estado.categorias?.length
        ? linha('Categorias', estado.categorias.join(', '), { nomeIcone: 'categoria' })
        : null,
      linha('Data', estado.data_prevista ? formatarData(estado.data_prevista) : null, { nomeIcone: 'data' }),
      linha('Setores', estado.setores?.length
        ? estado.setores.map((s) => rotuloCurtoSetor(s)).join(', ')
        : null, { nomeIcone: 'painel' }),
      linha('Auditores', estado.auditores?.length || estado.conduzir_sozinho
        ? (nomesDosAuditores(estado, obterUsuarios(), { comigo: estado.conduzir_sozinho })
          || `${estado.auditores.length} selecionado(s)`)
        : null, { nomeIcone: 'usuarios' }),
      linha('Observação', estado.descricao || null, { nomeIcone: 'anexo' }),
    ].filter(Boolean);
    corpo.replaceChildren(...itens);
  }

  atualizar({});
  return { elemento, atualizar };
}

export default { novaAuditoriaResumo };
