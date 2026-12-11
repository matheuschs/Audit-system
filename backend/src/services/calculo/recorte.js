import permissaoService from '../auth/permissaoService.js';
import { resolverPeriodo, periodoAnterior } from './periodo.js';

/**
 * O "recorte" compartilhado pelas telas de rede — Central, Não Conformidades
 * e a evolução dos Indicadores.
 *
 * Existe porque as três fazem exatamente as mesmas três coisas antes de
 * consultar qualquer coisa: normalizar os filtros da query string, resolver a
 * janela de período (com a anterior, para comparação) e montar o fragmento de
 * escopo (RN-35). Cada uma com a própria cópia disso significaria, mais cedo
 * ou mais tarde, "período dos últimos 30 dias" querendo dizer coisas
 * ligeiramente diferentes em duas telas que o usuário compara lado a lado.
 *
 * Nada aqui toca banco: recebe `filtros`/`principal` e devolve dados.
 */

/** Nomes da API (snake_case) → nomes internos. Um lugar só faz essa tradução. */
export function normalizarRecorte(filtros = {}) {
  return {
    periodo: filtros.periodo ?? '30d',
    de: filtros.de ?? null,
    ate: filtros.ate ?? null,
    regionalId: filtros.regional_id ?? null,
    lojaId: filtros.loja_id ?? null,
    marcaId: filtros.marca_id ?? null,
    uf: filtros.uf ?? null,
    auditorId: filtros.auditor_id ?? null,
    criticidade: filtros.criticidade ?? null,
    status: filtros.status ?? null,
  };
}

/** As quatro datas do recorte: a janela escolhida e a imediatamente anterior. */
export function janelas(recorte, agora = new Date()) {
  const atual = resolverPeriodo(recorte.periodo, { de: recorte.de, ate: recorte.ate }, agora);
  const anterior = periodoAnterior(atual);
  return {
    periodoInicio: atual.inicio,
    periodoFim: atual.fim,
    anteriorInicio: anterior.inicio,
    anteriorFim: anterior.fim,
  };
}

/** Recorte completo, pronto para ir ao repositório. */
export function recorteCompleto(filtros, agora = new Date()) {
  const recorte = normalizarRecorte(filtros);
  return { ...recorte, ...janelas(recorte, agora) };
}

/**
 * Escopo sobre `auditorias a JOIN lojas l`.
 *
 * Duas formas da mesma coisa, porque os repositórios do projeto têm dois
 * estilos de montar WHERE: os que numeram os parâmetros do escopo primeiro
 * (`central.repository`, `painelIndicadores.repository` — recebem o
 * fragmento pronto, com `proximoIndice: 1`) e os que usam a classe `Filtros`
 * (`auditoria.repository` e os novos de rede — recebem uma função que
 * continua a numeração de onde os filtros pararam).
 */
export function escopoDeAuditoria(principal) {
  return permissaoService.filtroEscopoSql(principal, {
    colunaLoja: 'a.loja_id', colunaRegional: 'l.regional_id', proximoIndice: 1,
  });
}

export function montarEscopoDeAuditoria(principal) {
  return (proximoIndice) => permissaoService.filtroEscopoSql(principal, {
    colunaLoja: 'a.loja_id', colunaRegional: 'l.regional_id', proximoIndice,
  });
}

/** Escopo sobre `lojas l` (a própria tabela de lojas: `l.id` e `l.regional_id`). */
export function montarEscopoDeLoja(principal) {
  return (proximoIndice) => permissaoService.filtroEscopoSql(principal, {
    colunaLoja: 'l.id', colunaRegional: 'l.regional_id', proximoIndice,
  });
}

/** Escopo sobre `mv_divergencias_confirmadas m`, que carrega as duas colunas. */
export function montarEscopoDaView(principal) {
  return (proximoIndice) => permissaoService.filtroEscopoSql(principal, {
    colunaLoja: 'm.loja_id', colunaRegional: 'm.regional_id', proximoIndice,
  });
}

/**
 * Assinatura estável do recorte, para compor chave de cache junto de
 * `cacheService.chaveEscopo`.
 */
export function assinaturaDoRecorte(recorte) {
  return [
    recorte.periodo, recorte.de, recorte.ate, recorte.regionalId, recorte.lojaId,
    recorte.marcaId, recorte.uf, recorte.auditorId, recorte.criticidade,
    (recorte.status ?? []).join('+'),
  ].join(':');
}

export default {
  normalizarRecorte,
  janelas,
  recorteCompleto,
  escopoDeAuditoria,
  montarEscopoDeAuditoria,
  montarEscopoDaView,
  assinaturaDoRecorte,
};