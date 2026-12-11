import centralRepo from '../../repositories/central.repository.js';
import ncRepo from '../../repositories/naoConformidade.repository.js';
import permissaoService from '../auth/permissaoService.js';
import cacheService from '../cache/cacheService.js';
import naoConformidadeService from '../tratativa/naoConformidadeService.js';
import { PERM } from '../../config/constants.js';
import env from '../../config/env.js';
import {
  assinaturaDoRecorte, escopoDeAuditoria, montarEscopoDaView, recorteCompleto,
} from '../calculo/recorte.js';
import { derivarAlertas, derivarFilaDeHoje, derivarPrioridades } from './prioridades.js';
import {
  montarAuditorias, montarEscopo, montarLojas, montarReincidencias, parametros,
  resumirAtencao,
} from './comuns.js';

/**
 * "Prioridades de hoje" — a aba de AÇÃO.
 *
 * ## Por que é uma tela própria, e não uma seção do Dashboard
 *
 * As duas respondem perguntas diferentes e têm ritmos diferentes. O Dashboard
 * é uma leitura de relance ("como estamos?") que se olha de manhã e se fecha;
 * esta é uma fila de trabalho ("o que eu resolvo agora?") que se percorre item
 * a item e se recarrega a cada pendência resolvida. Enquanto eram a mesma
 * tela, resolver uma tratativa obrigava a recalcular todos os gráficos, e a
 * lista de pendências disputava espaço com os indicadores — as duas coisas
 * piores do que seriam separadas.
 *
 * ## Três listas, três propósitos
 *
 *  · **prioridades** — o que fazer EM BLOCO ("regularize 7 planos atrasados").
 *    Agregadas, derivadas dos mesmos números que o Dashboard mostra.
 *  · **fila** — em QUAL auditoria clicar agora ("Loja Centro, 2 dias em
 *    atraso"). Linhas reais, com a ação de cada uma.
 *  · **alertas** — ONDE está o problema ("a Loja Centro caiu 17 pontos").
 *    Diagnóstico nomeado, não tarefa.
 *
 * Se as três listassem a mesma coisa, duas seriam ruído.
 *
 * ## Autorização
 *
 * MESMA permissão e MESMO escopo do Dashboard (`indicador.visualizar` +
 * RN-35): é a mesma pergunta sobre o mesmo recorte, só respondida item a item.
 * As AÇÕES de cada item saem filtradas pelas permissões do principal AQUI, no
 * servidor — um botão que levaria a 403 nunca chega à tela, e esconder no
 * cliente não seria proteção nenhuma.
 */

export async function prioridadesDeHoje(filtros, principal) {
  const recorte = recorteCompleto(filtros);
  return cacheService.obterOuCarregar(
    [
      'central:prioridades',
      cacheService.chaveEscopo(principal),
      // As ações de cada item dependem de PERMISSÃO, não só de escopo — mesma
      // armadilha já corrigida na chave do panorama: dois principals de mesmo
      // escopo e permissões diferentes não podem compartilhar entrada.
      assinaturaDasAcoes(principal),
      assinaturaDoRecorte(recorte),
    ].join(':'),
    env.CACHE_TTL_DASHBOARD_SEGUNDOS,
    () => montarPrioridades(recorte, principal),
  );
}

/**
 * As quatro permissões que mudam a resposta, resolvidas uma vez e usadas
 * tanto na chave de cache quanto na montagem das ações.
 */
function acoesPermitidas(principal) {
  const pode = (permissao) => permissaoService.temPermissao(principal, permissao);
  return {
    verAuditorias: pode(PERM.AUDITORIA_LISTAR),
    analisar: pode(PERM.AUDITORIA_ANALISAR) || pode(PERM.RELATORIO_VISUALIZAR),
    iniciar: pode(PERM.AUDITORIA_INICIAR),
    verLoja: pode(PERM.INDICADOR_VISUALIZAR) || pode(PERM.INDICADOR_HISTORICO_LOJA),
  };
}

function assinaturaDasAcoes(principal) {
  const p = acoesPermitidas(principal);
  return [p.verAuditorias, p.analisar, p.iniciar, p.verLoja].map((v) => (v ? '1' : '0')).join('');
}

async function montarPrioridades(recorte, principal) {
  const cfg = await parametros();
  const escopo = escopoDeAuditoria(principal);
  const escopoMv = montarEscopoDaView(principal);
  const escopoFiltros = montarEscopo(principal);

  // Cinco consultas em paralelo. Quatro são as MESMAS do Dashboard, de
  // propósito: é o que garante que o contador do cartão e as linhas daqui
  // sejam o mesmo número. A quinta (`filaDeAuditorias`) é
  // a única exclusiva desta tela, e é a razão de ela existir.
  const [auditorias, naoConformidades, lojasBrutas, reincidencias, fila] =
    await Promise.all([
      centralRepo.panoramaAuditorias(recorte, escopo, { diasAlerta: cfg.diasAlerta }),
      ncRepo.resumo(recorte, escopoFiltros),
      centralRepo.saudeLojas(recorte, escopo),
      ncRepo.reincidencias(escopoMv, recorte, {
        minOcorrencias: cfg.minOcorrencias, janelaMeses: cfg.janelaMeses, limite: 10,
      }),
      centralRepo.filaDeAuditorias(recorte, escopo, { limite: 60 }),
    ]);

  const blocos = {
    auditorias: montarAuditorias(auditorias, cfg.diasAlerta),
    naoConformidades: naoConformidadeService.montarResumo(naoConformidades),
    lojas: montarLojas(lojasBrutas, reincidencias, cfg.pesosSaude),
    reincidencias: montarReincidencias(reincidencias),
  };

  const prioridades = derivarPrioridades(blocos);

  return {
    periodo: {
      tipo: recorte.periodo, inicio: recorte.periodoInicio, fim: recorte.periodoFim,
    },
    parametros: { dias_alerta: cfg.diasAlerta, dias_parado: cfg.diasParado },
    resumo: resumirAtencao(prioridades),
    prioridades,
    fila: derivarFilaDeHoje(fila, {
      diasAlerta: cfg.diasAlerta,
      diasParado: cfg.diasParado,
      permissoes: acoesPermitidas(principal),
    }),
    alertas: derivarAlertas(blocos),
    gerado_em: new Date().toISOString(),
  };
}

export default { prioridadesDeHoje };
