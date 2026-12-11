import auditoriaService from '../auditoria/auditoriaService.js';
import resultadoService from '../calculo/resultadoService.js';
import resultadoRepo from '../../repositories/resultado.repository.js';
import justificativaRepo from '../../repositories/justificativa.repository.js';
import evidenciaRepo from '../../repositories/evidencia.repository.js';
import aprovacaoRepo from '../../repositories/aprovacao.repository.js';
import reaberturaRepo from '../../repositories/reabertura.repository.js';
import painelRepo from '../../repositories/painelIndicadores.repository.js';
import { exigirSaldoVisivel } from '../auditoria/saldoVisivel.js';
import permissaoService from '../auth/permissaoService.js';
import { serializarAuditoriaPara } from '../../serializers/auditoria.serializer.js';
import { serializarItemResultado } from '../../serializers/resultado.serializer.js';
import {
  serializarAprovacao,
  serializarEvidencia,
  serializarJustificativa,
  serializarReabertura,
} from '../../serializers/tratativa.serializer.js';

/**
 * Relatório final estruturado (seção 39) — a auditoria inteira, num só
 * documento: cabeçalho, indicadores, cada item apurado, cada justificativa e
 * evidência, a cadeia de aprovação e o histórico de reabertura, se houver.
 *
 * Não exige `FINALIZADA`: uma auditoria em análise também pode ser exportada
 * como relatório de acompanhamento — só que os indicadores vêm ao vivo em vez
 * de vir do instantâneo congelado (a mesma bifurcação de
 * `resultadoService.indicadores`), e ela sai marcada como provisória.
 *
 * Sem paginação: o relatório é "tudo", por definição. Para uma auditoria de
 * 50 mil SKUs isto é uma única query maior, não 1000 páginas de UI — trocamos
 * uma request grande por muitas pequenas de propósito, porque quem gera um
 * relatório final quer o arquivo completo, não navegar.
 */
export async function montar(auditoriaId, principal) {
  const auditoria = await auditoriaService.obter(auditoriaId, principal, { comDetalhes: true });
  // Relatório e exportações trazem saldo, custo e totais: cegos recebem 403 na contagem (RN-07).
  exigirSaldoVisivel(principal, auditoria);

  const [indicadoresResultado, paginaItens, justificativas, evidencias, aprovacoes, reaberturas] = await Promise.all([
    resultadoService.indicadores(auditoriaId, principal),
    resultadoRepo.listar(auditoriaId, { limite: 200_000, ordenar: 'impacto_desc' }),
    justificativaRepo.listarPorAuditoria(auditoriaId),
    evidenciaRepo.listar(auditoriaId, {}),
    aprovacaoRepo.listar(auditoriaId),
    reaberturaRepo.listar(auditoriaId),
  ]);

  return {
    auditoria: serializarAuditoriaPara(principal, auditoria),
    provisorio: auditoria.status !== 'FINALIZADA',
    indicadores: indicadoresResultado,
    itens: paginaItens.data.map(serializarItemResultado),
    justificativas: justificativas.map(serializarJustificativa),
    evidencias: evidencias.map(serializarEvidencia),
    aprovacoes: aprovacoes.map(serializarAprovacao),
    reaberturas: reaberturas.map(serializarReabertura),
  };
}

/** Exportação em rede das divergências confirmadas — mesmos filtros do dashboard/ranking. */
export async function exportarDivergencias(filtros, principal) {
  const escopo = permissaoService.filtroEscopoSql(principal, {
    colunaLoja: 'm.loja_id',
    colunaRegional: 'm.regional_id',
    proximoIndice: 1,
  });

  return painelRepo.listarDivergenciasParaExportar(
    {
      periodoInicio: filtros.periodo_inicio ?? null,
      periodoFim: filtros.periodo_fim ?? null,
      regionalId: filtros.regional_id ?? null,
      marcaId: filtros.marca_id ?? null,
      uf: filtros.uf ?? null,
    },
    escopo,
  );
}

export default { montar, exportarDivergencias };
