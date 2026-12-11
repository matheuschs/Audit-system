import { el } from '../../utils/dom.js';
import { inteiro } from '../../utils/format.js';
import { metrica } from '../../components/ui/Metricas.js';

/**
 * Os quatro números do topo da Agenda (RN-42) — sempre a verdade de AGORA,
 * nunca recortados pelo período do calendário (RN-38): navegar de mês não
 * muda nenhum destes quatro. "Hoje" e "Próximas" nunca contam a mesma
 * auditoria duas vezes (o backend já separa `= CURRENT_DATE` de
 * `> CURRENT_DATE`).
 *
 * "Em andamento" e "Atrasadas" viram atalho para o mesmo filtro de situação
 * do drawer de Filtros — clicar no cartão é a mesma ação que escolher a
 * opção lá dentro, só mais rápido.
 *
 * `metricas--compactas` (padrão de `pages/divergencias.css`, reaproveitado
 * aqui): a Agenda é uma tela pensada para caber numa viewport só no
 * desktop, e o cartão "manchete" cheio (padding grande + fonte 2xl) custava
 * altura demais para o que sobrava depois do calendário.
 */

// `metrica()` só aceita um `href` de verdade + `aoNavegar(href)`; aqui não há
// rota nenhuma para navegar, então o "href" é só uma chave que o mapa abaixo
// traduz de volta para a situação — o mesmo padrão de atalho da Central,
// adaptado para filtrar em vez de mudar de página.
const HREF_SITUACAO = {
  '#situacao-em-andamento': 'EM_ANDAMENTO',
  '#situacao-atrasada': 'ATRASADA',
};

export function renderKpis(kpis, { aoFiltrarSituacao }) {
  const aoNavegar = (href) => aoFiltrarSituacao(HREF_SITUACAO[href]);

  return el('div', { class: 'metricas metricas--principal metricas--compactas' }, [
    metrica({
      rotulo: 'Auditorias hoje',
      nomeIcone: 'data',
      valor: inteiro(kpis.hoje),
      detalhe: 'programadas para hoje',
    }),
    metrica({
      rotulo: 'Próximas auditorias',
      nomeIcone: 'auditoria',
      valor: inteiro(kpis.proximas),
      detalhe: 'agendadas para os próximos dias',
    }),
    metrica({
      rotulo: 'Em andamento',
      nomeIcone: 'atualizar',
      valor: inteiro(kpis.em_andamento),
      detalhe: 'com a contagem já iniciada',
      href: kpis.em_andamento > 0 ? '#situacao-em-andamento' : null,
      aoNavegar,
    }),
    metrica({
      rotulo: 'Atrasadas',
      nomeIcone: 'alerta',
      valor: inteiro(kpis.atrasadas),
      modificador: kpis.atrasadas > 0 ? 'erro' : 'ok',
      detalhe: 'não iniciaram até a data prevista',
      href: kpis.atrasadas > 0 ? '#situacao-atrasada' : null,
      aoNavegar,
    }),
  ]);
}

export default { renderKpis };
