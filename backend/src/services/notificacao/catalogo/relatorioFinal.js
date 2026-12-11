import {
  agora, codLoja, dataHoraBR, dinheiro, linkAuditoria, numero, percentual,
} from './comuns.js';

/**
 * E-mail "relatório do resultado" da auditoria finalizada (03/12/2026).
 *
 * Só para quem pode ver divergência: o chamador usa isto quando `!ctx.restrito` e
 * `ctx.relatorio` existe. Os demais recebem o e-mail simples de sempre.
 */

const sinal = (v) => (v > 0 ? '+' : v < 0 ? '−' : '');
const diferenca = (esperado, contado) => {
  const d = Number(contado) - Number(esperado);
  return `${sinal(d)}${numero(Math.abs(d))}`;
};

function tempo(segundos) {
  const min = Math.round(Number(segundos ?? 0) / 60);
  if (!min) return null;
  return `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}min`;
}

export function blocosRelatorioFinal(ctx) {
  const r = ctx.relatorio;
  const loja = `${codLoja(ctx)} — ${ctx.loja?.nome ?? ''}`.trim();
  const ex = r.execucao ?? {};
  const finalizada = ctx.auditoria?.finalizada_em ? dataHoraBR(ctx.auditoria.finalizada_em) : agora();

  return {
    intro: `A auditoria da loja ${loja} foi finalizada. Este é o relatório do resultado.`,
    resumo: [
      ['Acuracidade (unidades)', r.acuracidade_unidades == null ? null : percentual(r.acuracidade_unidades)],
      ['SKUs divergentes', `${numero(r.skus_divergentes)} de ${numero(r.skus)}`],
      ['Impacto financeiro', dinheiro(Number(r.valor_falta) + Number(r.valor_sobra))],
    ],
    secoes: [
      {
        titulo: 'Resultado da contagem',
        colunas: ['', 'SKUs', 'Unidades'],
        direita: [1, 2],
        linhas: [
          ['Esperado (saldo importado)', numero(r.skus), numero(r.unidades_esperadas)],
          ['Contado', numero(r.skus), numero(r.unidades_contadas)],
          ['Conformes', numero(r.skus_conformes), null],
          ['Faltas', numero(r.skus_falta), r.unidades_falta ? `−${numero(r.unidades_falta)}` : '0'],
          ['Sobras', numero(r.skus_sobra), r.unidades_sobra ? `+${numero(r.unidades_sobra)}` : '0'],
          ['Críticas', numero(r.skus_criticos), null],
        ],
      },
      {
        titulo: 'Impacto financeiro',
        direita: [1],
        linhas: [['Faltas', dinheiro(r.valor_falta)], ['Sobras', dinheiro(r.valor_sobra)]],
      },
      {
        titulo: 'Onde estão as divergências (categorias)',
        colunas: ['Categoria', 'SKUs divergentes', 'Impacto'],
        direita: [1, 2],
        linhas: (r.categorias ?? []).map((c) => [c.categoria, numero(c.skus_divergentes), dinheiro(c.valor)]),
      },
      {
        titulo: 'Maiores divergências',
        colunas: ['Produto', 'Esperado', 'Contado', 'Diferença', 'Valor'],
        direita: [1, 2, 3, 4],
        linhas: (r.maiores ?? []).map((m) => [
          `${m.codigo} · ${m.descricao}`, numero(m.esperado), numero(m.contado),
          diferenca(m.esperado, m.contado), dinheiro(m.valor),
        ]),
      },
      {
        titulo: 'Como foi a execução',
        linhas: [
          ['Auditores', (ex.auditores ?? []).join(', ') || null],
          ['Setores', ex.setores ? numero(ex.setores) : null],
          ['Tempo ativo de contagem', tempo(ex.segundos_ativo)],
          ['Ajustes na recontagem', ex.ajustes ? `${numero(ex.ajustes)} produto(s)` : null],
          ['Finalizada por', ctx.autor?.nome],
          ['Finalizada em', finalizada],
        ].filter(([, v]) => v),
      },
    ],
    proximosPassos: 'O relatório em PDF, com as divergências por categoria, vai anexado a este e-mail.',
    acao: { texto: 'Ver resultado completo', url: linkAuditoria(ctx, '/encerramento') },
  };
}

export default { blocosRelatorioFinal };
