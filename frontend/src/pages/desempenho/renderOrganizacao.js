import { icone } from '../../components/ui/icones.js';
import { el } from '../../utils/dom.js';
import { inteiro, percentual, relativo } from '../../utils/format.js';

/**
 * Blocos de navegação organizacional — Diretoria/Admin (correção de
 * hierarquia de acesso): listas simples e clicáveis, cada nível levando ao
 * próximo (Gestor → Equipe → Auditor). Reaproveita as classes `.tabela`
 * já existentes (responsivas, com `data-label` desnecessário aqui por ter
 * uma coluna só) em vez de inventar um componente de lista novo.
 */

function linhaClicavel(rotulo, aoClicar) {
  return el('tr', {
    class: 'tabela__linha--clicavel',
    tabindex: 0,
    onclick: aoClicar,
    onkeydown: (evento) => {
      if (evento.key === 'Enter' || evento.key === ' ') { evento.preventDefault(); aoClicar(); }
    },
  }, [el('td', {}, rotulo)]);
}

export function renderSemItens(mensagem) {
  return el('section', { class: 'cartao' }, [
    el('div', { class: 'estado-vazio-cartao' }, [
      icone('vazio', { tamanho: 32, classe: 'estado-vazio-cartao__icone' }),
      el('p', {}, mensagem),
    ]),
  ]);
}

function renderTabelaDeUmaColuna(titulo, itens, { aoClicar, rotuloDe }) {
  return el('section', { class: 'tabela-wrapper' }, [
    el('div', { class: 'tabela__scroll' }, el('table', { class: 'tabela' }, [
      el('thead', {}, el('tr', {}, el('th', {}, titulo))),
      el('tbody', { class: 'tabela__corpo' },
        itens.map((item) => linhaClicavel(rotuloDe(item), () => aoClicar(item)))),
    ])),
  ]);
}

/**
 * Diretório executivo de gestores — grade de cards, um por gestor, cada um
 * com a carga de trabalho da própria equipe (auditores, em andamento, % no
 * prazo, atrasadas). Substituiu a tabela de uma coluna só com o nome (pedido
 * do usuário: "a página deixa de listar nomes e passa a mostrar equipes de
 * verdade"), validado como mockup em `/mockups/equipes` antes de virar esta
 * tela — ver `pages/mockups/EquipesMockupPage.js` para o histórico da
 * composição e as decisões que ficaram de fora (sem filtro de status; card
 * leva à tela de equipes, não um drawer).
 *
 * `gestor.metricas` vem `null` quando `GET .../gestores` é chamado sem
 * `periodo` (as checagens internas de existência, ex. `garantirGestorVisivel`
 * no backend) — nunca acontece nesta tela, que sempre passa período, mas o
 * card teria de qualquer forma algo sensato para mostrar: o nome sem a carga.
 */
export function renderListaGestores(gestores, { aoClicar }) {
  if (!gestores.length) return renderSemItens('Nenhum gestor de auditoria alcançável neste escopo.');
  return el('div', { class: 'equipes-grade' }, gestores.map((g) => cartaoGestor(g, aoClicar)));
}

function cartaoGestor(gestor, aoClicar) {
  const iniciais = gestor.nome
    .split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
  const m = gestor.metricas;
  const semCarga = m && m.em_andamento === 0 && m.no_prazo_percentual === null;

  return el('div', {
    class: 'cartao equipes-card', tabindex: 0, role: 'link',
    onclick: () => aoClicar(gestor),
    onkeydown: (evento) => {
      if (evento.key === 'Enter' || evento.key === ' ') { evento.preventDefault(); aoClicar(gestor); }
    },
  }, [
    el('div', { class: 'equipes-card__topo' }, [
      el('span', { class: 'equipes-card__avatar' }, iniciais),
      el('div', {}, [
        el('strong', { class: 'equipes-card__nome' }, gestor.nome),
        el('span', { class: 'sub' }, 'Gestor de Auditoria'),
      ]),
    ]),

    !m
      ? null
      : semCarga
        ? el('p', { class: 'texto-suave equipes-card__sem-carga' }, 'Nenhuma auditoria ativa neste período.')
        : el('div', { class: 'equipes-card__indicadores' }, [
            indicador(inteiro(m.auditores), 'auditores'),
            indicador(inteiro(m.em_andamento), 'em andamento'),
            indicador(
              percentual(m.no_prazo_percentual, { casas: 0 }), 'no prazo',
              m.no_prazo_percentual !== null && m.no_prazo_percentual < 85 ? 'atencao' : null,
            ),
            indicador(
              inteiro(m.atrasadas), m.atrasadas === 1 ? 'atrasada' : 'atrasadas',
              m.atrasadas > 0 ? 'erro' : null,
            ),
          ]),

    el('div', { class: 'equipes-card__rodape' }, [
      m ? el('span', { class: 'sub' }, `Última atividade: ${relativo(m.ultima_atividade)}`) : el('span'),
      el('span', { class: 'equipes-card__ver' }, ['Ver equipe', icone('avancar', { tamanho: 16 })]),
    ]),
  ]);
}

function indicador(valor, rotulo, tom) {
  return el('div', { class: `equipes-card__indicador ${tom ? `equipes-card__indicador--${tom}` : ''}` }, [
    el('strong', {}, valor),
    el('span', {}, rotulo),
  ]);
}

export function renderListaEquipes(equipes, { aoClicar }) {
  if (!equipes.length) return renderSemItens('Este gestor ainda não tem equipe (regional ou loja) associada.');
  return renderTabelaDeUmaColuna('Equipe', equipes, { aoClicar, rotuloDe: (e) => e.nome });
}

export default { renderSemItens, renderListaGestores, renderListaEquipes };
