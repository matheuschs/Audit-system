import { icone } from '../../components/ui/icones.js';
import { el } from '../../utils/dom.js';
import { inteiro, percentual } from '../../utils/format.js';

/**
 * Blocos de "Desempenho da Equipe" — extraídos para funções puras porque
 * DUAS telas leem exatamente o mesmo formato de resposta
 * (`equipeService.montarResumoEquipe`): o gestor vendo a PRÓPRIA equipe
 * (`EquipeDesempenhoPage`, `/desempenho/equipe`) e a Diretoria/Admin
 * navegando a equipe de OUTRO gestor (`EquipeOrganizacaoPage`,
 * `/desempenho/organizacao/...`) — mesmo princípio de `render.js` para o
 * resumo individual: uma função de renderização só, nunca uma segunda
 * versão da tabela que pode divergir com o tempo.
 *
 * Nenhuma função aqui lê `this` nem estado de página — só `dados` e um
 * callback `aoClicarAuditor(usuarioId)` que cada página decide para onde
 * navegar (sempre a mesma rota `/desempenho/equipe/:auditorId` na prática,
 * mas quem decide isso é a página, não este módulo).
 */

function tracoOuValor(v, formato) {
  return v === null || v === undefined ? '—' : formato(v);
}

export function renderSemDadosEquipe() {
  return el('section', { class: 'cartao' }, [
    el('h2', { class: 'cartao__titulo' }, 'Sem atividade no período'),
    el('div', { class: 'estado-vazio-cartao' }, [
      icone('vazio', { tamanho: 32, classe: 'estado-vazio-cartao__icone' }),
      el('p', {}, 'Nenhum auditor deste recorte participou de uma auditoria neste período.'),
    ]),
  ]);
}

export function renderAgregadosEquipe(dados) {
  const { agregados } = dados;
  return el('div', { class: 'metricas metricas--principal' }, [
    el('div', { class: 'metrica' }, [
      el('span', { class: 'metrica__rotulo' }, 'Auditores'),
      el('span', { class: 'metrica__valor' }, inteiro(agregados.total_auditores)),
    ]),
    el('div', { class: 'metrica' }, [
      el('span', { class: 'metrica__rotulo' }, 'Auditorias no período'),
      el('span', { class: 'metrica__valor' }, inteiro(agregados.total_auditorias)),
    ]),
    el('div', {
      class: `metrica ${agregados.total_atrasadas > 0 ? 'metrica--atencao' : ''}`,
    }, [
      el('span', { class: 'metrica__rotulo' }, 'Atrasadas'),
      el('span', { class: 'metrica__valor' }, inteiro(agregados.total_atrasadas)),
    ]),
    el('div', { class: 'metrica' }, [
      el('span', { class: 'metrica__rotulo' }, 'Qualidade média'),
      el('span', { class: 'metrica__valor' },
        tracoOuValor(agregados.qualidade_media, (v) => `${Math.round(v)}/100`)),
    ]),
  ]);
}

export function renderTabelaEquipe(dados, { aoClicarAuditor }) {
  const linha = (a) => {
    const r = a.resumo;
    const abrir = () => aoClicarAuditor(a.usuario_id);
    return el('tr', {
      class: 'tabela__linha--clicavel',
      tabindex: 0,
      onclick: abrir,
      onkeydown: (evento) => {
        if (evento.key === 'Enter' || evento.key === ' ') { evento.preventDefault(); abrir(); }
      },
    }, [
      el('td', { 'data-label': 'Posição' }, a.posicao ? `#${a.posicao}` : '—'),
      el('td', { 'data-label': 'Auditor' }, a.usuario_nome),
      el('td', { class: 'ta-direita', 'data-label': 'Concluídas' }, inteiro(r.auditorias.concluidas)),
      el('td', { class: 'ta-direita', 'data-label': 'Atrasadas' }, [
        r.auditorias.atrasadas > 0
          ? el('span', { class: 'selo selo--atencao' }, String(r.auditorias.atrasadas))
          : el('span', {}, '0'),
      ]),
      el('td', { class: 'ta-direita', 'data-label': 'Qualidade' },
        tracoOuValor(r.qualidade, (v) => `${Math.round(v)}/100`)),
      el('td', { class: 'ta-direita', 'data-label': 'Evidências aprovadas' },
        tracoOuValor(r.evidencias.taxa_aprovacao, (v) => percentual(v * 100, { casas: 0 }))),
      el('td', { class: 'ta-direita', 'data-label': 'Produtividade' },
        tracoOuValor(r.produtividade.itens_por_hora, (v) => `${v.toFixed(1).replace('.', ',')}/h`)),
      el('td', { class: 'ta-direita', 'data-label': 'Índice' }, [
        el('strong', {}, tracoOuValor(a.indice_ranking, (v) => Math.round(v))),
      ]),
    ]);
  };

  return el('section', { class: 'tabela-wrapper' }, [
    el('div', { class: 'tabela__scroll' }, el('table', { class: 'tabela' }, [
      el('thead', {}, el('tr', {}, [
        el('th', {}, 'Posição'),
        el('th', {}, 'Auditor'),
        el('th', { class: 'ta-direita' }, 'Concluídas'),
        el('th', { class: 'ta-direita' }, 'Atrasadas'),
        el('th', { class: 'ta-direita' }, 'Qualidade'),
        el('th', { class: 'ta-direita' }, 'Evidências aprovadas'),
        el('th', { class: 'ta-direita' }, 'Produtividade'),
        el('th', { class: 'ta-direita' }, 'Índice'),
      ])),
      el('tbody', { class: 'tabela__corpo' }, dados.auditores.map(linha)),
    ])),
    el('p', { class: 'tabela__rodape texto-suave' },
      'Índice pondera qualidade (40%), pontualidade (25%), produtividade (20%) e '
      + 'aprovação de evidências (15%) — nunca só velocidade. Clique em um auditor '
      + 'para ver o perfil completo.'),
  ]);
}

/** Monta os três blocos de uma vez, para a página só encaixar no corpo. */
export function renderEquipe(dados, { aoClicarAuditor }) {
  if (!dados.auditores.length) return [renderSemDadosEquipe()];
  return [renderAgregadosEquipe(dados), renderTabelaEquipe(dados, { aoClicarAuditor })];
}

export default {
  renderSemDadosEquipe, renderAgregadosEquipe, renderTabelaEquipe, renderEquipe,
};
