import { abrirDrawer } from '../../components/ui/Drawer.js';
import { el } from '../../utils/dom.js';
import {
  data, dataHora, faixaHorario, grupoSituacao, grupoStatus, inteiro,
  rotuloSituacao, rotuloStatus, rotuloTipo,
} from '../../utils/format.js';

/**
 * Painel lateral de detalhe do evento — SOMENTE LEITURA. A única ação é
 * "Abrir auditoria", que leva à tela de detalhe de verdade: é lá (não aqui)
 * que mora toda ação sobre o ciclo de vida da auditoria (agendar, iniciar,
 * cancelar) e, também, "Editar data/horário".
 *
 * Drawer, não modal: fechar o painel não deve custar o contexto temporal —
 * o mês/semana aberto no calendário continua visível atrás dele.
 */
export function abrirModalEvento(evento, { router }) {
  const nomes = (lista) => (lista.length ? lista.map((p) => p.nome).join(', ') : 'Não definido');

  const itens = [
    ['Loja', `${evento.loja.codigo_loja} — ${evento.loja.nome_loja}`],
    evento.loja.regional ? ['Regional', evento.loja.regional.nome] : null,
    ['Data', data(evento.data_prevista)],
    ['Horário', faixaHorario(evento.hora_inicio_prevista, evento.hora_fim_prevista)],
    ['Situação', el('span', { class: `selo selo--${grupoSituacao(evento.situacao)}` }, rotuloSituacao(evento.situacao))],
    ['Status do sistema', el('span', { class: `selo selo--${grupoStatus(evento.status)}` }, rotuloStatus(evento.status))],
    evento.situacao === 'ATRASADA' && evento.dias_de_atraso !== null
      ? ['Atraso', `${inteiro(evento.dias_de_atraso)} dia(s) desde a data prevista`]
      : null,
    ['Tipo', rotuloTipo(evento.tipo)],
    ['Auditor(es)', nomes(evento.auditores)],
    ['Gestor(es)', nomes(evento.gestores)],
    ['SKUs no saldo', evento.total_skus !== null ? inteiro(evento.total_skus) : 'Sem saldo importado'],
    evento.descricao ? ['Descrição', evento.descricao] : null,
    ['Observações', evento.observacoes || 'Nenhuma observação registrada.'],
    ['Agendada em', dataHora(evento.created_at)],
  ].filter(Boolean);

  abrirDrawer({
    titulo: 'Detalhes da auditoria',
    conteudo: el('div', { class: 'pilha' }, [
      el('div', { class: 'drawer-evento__cabecalho' }, [
        el('strong', { class: 'mono' }, evento.numero),
        el('span', { class: `selo selo--${grupoSituacao(evento.situacao)}` }, rotuloSituacao(evento.situacao)),
      ]),
      el('dl', { class: 'resumo' }, itens.flatMap(([rotulo, valor]) => [
        el('dt', {}, rotulo),
        el('dd', {}, valor),
      ])),
    ]),
    acoes: [
      { rotulo: 'Fechar', classe: 'btn--secundario', valor: null },
      {
        rotulo: 'Ver auditoria',
        classe: 'btn--primario',
        executar: async ({ fechar }) => {
          fechar();
          router.navegar(`/auditorias/${evento.id}`);
        },
      },
    ],
  });
}

export default { abrirModalEvento };
