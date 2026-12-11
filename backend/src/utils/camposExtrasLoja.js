/**
 * Campos comerciais da loja (planilha de lojas) e do PDV (planilha dim_pdv) —
 * migration 1700000039. Fonte única para repositório, schema, serializer e
 * importação: um campo novo entra aqui e passa a circular por todos eles.
 *
 * Os do PDV com sufixo `_pdv` são a versão da planilha de PDVs de um campo que
 * a planilha de lojas também tem; as duas ficam guardadas lado a lado.
 */

/** Texto livre, com o tamanho máximo da coluna. */
export const CAMPOS_TEXTO = Object.freeze({
  cod_cp: 20,
  canal: 30,
  classificacao: 30,
  supervisor: 150,
  lider_responsavel: 150,
  telefone: 30,
  email: 150,
  novo_email: 150,
  gerente_hibrido: 150,
  multiplicadora: 150,
  gerente_nome: 150,
  lider_pab: 150,
  grupo_pdv: 30,
});

export const CAMPOS_BOOLEANOS = Object.freeze([
  'gerente', 'gerente_hub', 'eh_multicanal', 'novos_calculos_gerente_hub',
  'e_multi_lider', 'e_multi_servicos',
  'supervisor_multicanal', 'gerente_multicanal', 'e_multi_lider_pdv', 'e_multi_servicos_pdv', 'ativo_pdv',
]);

export const CAMPOS_COORDENADA = Object.freeze({ latitude: 90, longitude: 180 });

export const CAMPOS_EXTRAS_LOJA = Object.freeze([
  ...Object.keys(CAMPOS_TEXTO), ...CAMPOS_BOOLEANOS, ...Object.keys(CAMPOS_COORDENADA),
]);

export default { CAMPOS_TEXTO, CAMPOS_BOOLEANOS, CAMPOS_COORDENADA, CAMPOS_EXTRAS_LOJA };
