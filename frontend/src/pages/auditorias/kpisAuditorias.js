import { el } from '../../utils/dom.js';
import { metrica } from '../../components/ui/Metricas.js';
import { inteiro } from '../../utils/format.js';

/**
 * Linha de KPIs da T09 real.
 *
 * Diferença deliberada do mockup: os 5 números NÃO vêm de um endpoint de
 * agregados (não existe um hoje — a listagem só pagina por cursor e nunca
 * devolve total). São calculados no CLIENTE, somando só as auditorias JÁ
 * CARREGADAS na tela, e rotulados "nesta página" para não prometer o total
 * real do sistema. Sem tendência: não há período anterior real para comparar
 * (a tendência do mockup era só ilustrativa).
 *
 * `atualizar(linhas)` é chamado toda vez que o `DataTable` termina de
 * carregar (primeira página ou "Carregar mais") — ver `AuditoriasPage.js`.
 */
const STATUS_ANDAMENTO = ['EM_CONTAGEM', 'EM_RECONTAGEM'];
const STATUS_PENDENTE = ['CONTAGEM_FINALIZADA', 'EM_ANALISE', 'AGUARDANDO_JUSTIFICATIVA', 'AGUARDANDO_APROVACAO'];

function contar(linhas) {
  const total = linhas.length;
  const emAndamento = linhas.filter((a) => STATUS_ANDAMENTO.includes(a.status)).length;
  const concluidas = linhas.filter((a) => a.status === 'FINALIZADA').length;
  const pendentes = linhas.filter((a) => STATUS_PENDENTE.includes(a.status)).length;
  // "Crítica" usa a mesma derivação de risco da coluna da tabela
  // (`riscoDerivado`, acuracidade < 85%) — consistente com o que a linha
  // mostra, mesmo sem existir score de risco real por auditoria.
  const criticas = linhas.filter((a) => a.conformidade !== null && a.conformidade < 85).length;
  return { total, emAndamento, concluidas, pendentes, criticas };
}

const CARTOES = [
  { chave: 'total', rotulo: 'Total', nomeIcone: 'auditoria' },
  { chave: 'emAndamento', rotulo: 'Em andamento', nomeIcone: 'atualizar', detalhe: 'contagem ou recontagem' },
  { chave: 'concluidas', rotulo: 'Concluídas', nomeIcone: 'confirmar', modificador: 'ok' },
  { chave: 'pendentes', rotulo: 'Pendentes', nomeIcone: 'historico', modificador: 'atencao', detalhe: 'aguardando finalização' },
  { chave: 'criticas', rotulo: 'Críticas', nomeIcone: 'alerta', modificador: 'erro', detalhe: 'divergência sem aprovação' },
];

export function kpisAuditorias() {
  const elemento = el('div', {
    class: 'metricas metricas--compactas aud-kpis',
    role: 'group',
    'aria-label': 'Resumo das auditorias carregadas nesta página',
  }, CARTOES.map((cartao) => metrica({
    rotulo: cartao.rotulo,
    valor: '—',
    detalhe: cartao.detalhe ?? 'nesta página',
    modificador: cartao.modificador,
    nomeIcone: cartao.nomeIcone,
  })));

  const cartaoValores = [...elemento.children].map((c) => c.querySelector('.metrica__valor'));

  return {
    elemento,
    /** Recalcula os 5 números a partir das linhas atualmente na tela. */
    atualizar(linhas) {
      const contagem = contar(linhas);
      CARTOES.forEach((cartao, indice) => {
        cartaoValores[indice].textContent = inteiro(contagem[cartao.chave]);
      });
    },
  };
}

export default { kpisAuditorias };
