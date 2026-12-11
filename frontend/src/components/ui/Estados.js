import { el } from '../../utils/dom.js';
import { icone } from './icones.js';
import { blocoSkeleton } from './Skeleton.js';

/**
 * Estados de bloco — o que um cartão/seção mostra quando NÃO está mostrando
 * dado: vazio, erro, sem permissão, carregando.
 *
 * Um padrão só no sistema todo: mensagem curta, uma ação quando houver o
 * que fazer, ícone discreto, sem ilustração. Nunca cartão em branco, nunca
 * "null"/"undefined"/"NaN" na tela (ver `utils/format.js`).
 *
 * Mesmas classes de `.estado-vazio-cartao` (components.css), que já eram o
 * vazio dentro de cartão — este módulo só dá uma porta de entrada única e as
 * variações de erro/permissão que cada tela improvisava.
 */

function bloco({ tipo, nomeIcone, titulo, mensagem, acao, papel }) {
  return el('div', {
    class: `estado-vazio-cartao estado-bloco estado-bloco--${tipo}`,
    role: papel ?? null,
  }, [
    icone(nomeIcone, { tamanho: 28, classe: 'estado-vazio-cartao__icone' }),
    titulo ? el('strong', { class: 'estado-bloco__titulo' }, titulo) : null,
    mensagem ? el('span', { class: 'estado-bloco__mensagem' }, mensagem) : null,
    acao ? el('button', {
      class: `btn ${acao.primaria ? 'btn--primario' : 'btn--secundario'} btn--pequeno`,
      type: 'button',
      onclick: acao.aoClicar,
    }, acao.rotulo) : null,
  ]);
}

/** "Nenhuma auditoria encontrada neste período." + [Limpar filtros] */
export function estadoVazio({ mensagem, titulo, acao } = {}) {
  return bloco({ tipo: 'vazio', nomeIcone: 'vazio', titulo, mensagem: mensagem ?? 'Nada para mostrar por aqui.', acao });
}

/** Falha ao carregar — sempre com "Tentar novamente" quando houver como. */
export function estadoErro({ mensagem, titulo = 'Não foi possível carregar', aoTentarDeNovo } = {}) {
  return bloco({
    tipo: 'erro',
    nomeIcone: 'alerta',
    titulo,
    mensagem: mensagem ?? 'Verifique a conexão e tente novamente.',
    acao: aoTentarDeNovo ? { rotulo: 'Tentar novamente', aoClicar: aoTentarDeNovo } : null,
    papel: 'alert',
  });
}

/** O servidor respondeu 403 para este bloco. */
export function estadoSemPermissao({ mensagem } = {}) {
  return bloco({
    tipo: 'permissao',
    nomeIcone: 'senha',
    titulo: 'Acesso restrito',
    mensagem: mensagem ?? 'Seu perfil não tem permissão para ver esta informação.',
  });
}

/** Carregando: esqueleto com a forma aproximada do conteúdo, não texto. */
export function estadoCarregando({ linhas = 3, altura = '1rem' } = {}) {
  return el('div', { class: 'estado-bloco estado-bloco--carregando', role: 'status', 'aria-busy': 'true', 'aria-label': 'Carregando' },
    Array.from({ length: linhas }, (_, i) =>
      blocoSkeleton({ altura, largura: i === linhas - 1 ? '60%' : '100%' })));
}

export default { estadoVazio, estadoErro, estadoSemPermissao, estadoCarregando };
