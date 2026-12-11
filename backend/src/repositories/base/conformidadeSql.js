/**
 * Fragmentos SQL da conformidade em UNIDADES (RN-23), definição ÚNICA do cálculo agregado entre
 * auditorias: média de `acuracidade_sku` PONDERADA por `unidades_base`. Nunca `AVG` simples — uma
 * auditoria dirigida de 300 unidades não pode pesar como uma geral de 40 mil. Central, dashboard,
 * indicadores, histórico e desempenho montam suas consultas com estas funções, para que todas
 * digam o mesmo número para o mesmo recorte.
 *
 * `acuracidade_sku` e `unidades_base` vêm de `auditoria_indicadores` (já congelados no
 * encerramento); `alias` é o alias da tabela na consulta (vazio quando a coluna é usada sem alias).
 *
 * Fora daqui só resta a conta por ITEM de `historicoCategorias` (Σ LEAST ÷ Σ GREATEST de
 * `auditoria_itens_resultado`): a categoria não tem indicador congelado, então a mesma RN-23 é
 * aplicada item a item; o teste `conformidadeUnidadesConsistencia` garante que os dois caminhos
 * dão o mesmo número.
 */

function col(alias, nome) {
  return alias ? `${alias}.${nome}` : nome;
}

/** `Σ acuracidade_sku × unidades_base` — o numerador da média ponderada. */
export function somaConformidadeSql(alias = 'i', filtro = null) {
  const soma = `sum(${col(alias, 'acuracidade_sku')} * ${col(alias, 'unidades_base')})`;
  return filtro ? `${soma} FILTER (WHERE ${filtro})` : soma;
}

/** `Σ unidades_base` — o peso. */
export function somaBaseSql(alias = 'i', filtro = null) {
  const soma = `sum(${col(alias, 'unidades_base')})`;
  return filtro ? `${soma} FILTER (WHERE ${filtro})` : soma;
}

/** A conformidade em unidades (0–100) das auditorias que passam em `filtro`; NULL sem base. */
export function conformidadeUnidadesSql(alias = 'i', filtro = null) {
  return `${somaConformidadeSql(alias, filtro)} / NULLIF(${somaBaseSql(alias, filtro)}, 0)`;
}
