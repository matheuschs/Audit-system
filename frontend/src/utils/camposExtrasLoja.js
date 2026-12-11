/**
 * Campos comerciais/PDV da loja, agrupados como aparecem no formulário de
 * Lojas. Espelho de `backend/src/utils/camposExtrasLoja.js` (frontend e backend
 * empacotam separadamente) — um campo novo entra nos dois.
 */
export const SECOES_EXTRAS_LOJA = Object.freeze([
  {
    titulo: 'Operação comercial',
    campos: [
      { campo: 'canal', rotulo: 'Canal', tipo: 'texto', max: 30 },
      { campo: 'classificacao', rotulo: 'Classificação', tipo: 'texto', max: 30 },
      { campo: 'grupo_pdv', rotulo: 'Grupo (planilha de PDVs)', tipo: 'texto', max: 30 },
      { campo: 'cod_cp', rotulo: 'Código CP', tipo: 'texto', max: 20 },
    ],
  },
  {
    titulo: 'Equipe',
    campos: [
      { campo: 'supervisor', rotulo: 'Supervisor', tipo: 'texto', max: 150 },
      // Responsável da loja: obrigatório, fica no topo do formulário (fora desta seção).
      { campo: 'lider_responsavel', rotulo: 'Responsável da loja', tipo: 'texto', max: 150, principal: true },
      { campo: 'gerente_nome', rotulo: 'Gerente (nome)', tipo: 'texto', max: 150 },
      { campo: 'lider_pab', rotulo: 'Líder PAB', tipo: 'texto', max: 150 },
      { campo: 'gerente_hibrido', rotulo: 'Gerente híbrido', tipo: 'texto', max: 150 },
      { campo: 'multiplicadora', rotulo: 'Multiplicadora', tipo: 'texto', max: 150 },
    ],
  },
  {
    titulo: 'Contato e localização',
    campos: [
      { campo: 'telefone', rotulo: 'Telefone', tipo: 'texto', max: 30 },
      { campo: 'email', rotulo: 'E-mail da loja', tipo: 'email', max: 150 },
      { campo: 'novo_email', rotulo: 'Novo e-mail', tipo: 'email', max: 150 },
      { campo: 'latitude', rotulo: 'Latitude', tipo: 'coordenada' },
      { campo: 'longitude', rotulo: 'Longitude', tipo: 'coordenada' },
    ],
  },
  {
    titulo: 'Características',
    campos: [
      { campo: 'gerente', rotulo: 'Tem gerente', tipo: 'booleano' },
      { campo: 'gerente_hub', rotulo: 'Gerente HUB', tipo: 'booleano' },
      { campo: 'eh_multicanal', rotulo: 'Multicanal', tipo: 'booleano' },
      { campo: 'novos_calculos_gerente_hub', rotulo: 'Novos cálculos gerente HUB', tipo: 'booleano' },
      { campo: 'e_multi_lider', rotulo: 'Multi líder', tipo: 'booleano' },
      { campo: 'e_multi_servicos', rotulo: 'Multi serviços', tipo: 'booleano' },
      { campo: 'supervisor_multicanal', rotulo: 'Supervisor multicanal (PDV)', tipo: 'booleano' },
      { campo: 'gerente_multicanal', rotulo: 'Gerente multicanal (PDV)', tipo: 'booleano' },
      { campo: 'e_multi_lider_pdv', rotulo: 'Multi líder (PDV)', tipo: 'booleano' },
      { campo: 'e_multi_servicos_pdv', rotulo: 'Multi serviços (PDV)', tipo: 'booleano' },
      { campo: 'ativo_pdv', rotulo: 'Ativo (PDV)', tipo: 'booleano' },
    ],
  },
]);

export const CAMPOS_EXTRAS_LOJA = Object.freeze(SECOES_EXTRAS_LOJA.flatMap((s) => s.campos.map((c) => c.campo)));

export default { SECOES_EXTRAS_LOJA, CAMPOS_EXTRAS_LOJA };
