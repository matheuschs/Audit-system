/**
 * Camada de apresentação da tela de Configurações.
 *
 * Nada aqui é lido pelo backend — é só tradução de chave técnica para texto
 * que um Administrador entende sem ter visto o código. Se uma chave nova for
 * criada em `backend/src/config/parametros.js` e não aparecer aqui, ela ainda
 * funciona (cai nos fallbacks abaixo), só que com rótulo cru.
 */

/** chave completa → título curto e amigável. */
export const ROTULOS_PARAMETRO = {
  'contagem.maximo_contagens': 'Máximo de contagens',
  'contagem.recontagem_automatica': 'Recontagem automática',
  'contagem.terceira_obrigatoria_sem_consenso': 'Terceira contagem sem consenso',
  'contagem.embaralhar_lista_recontagem': 'Embaralhar lista de recontagem',
  'contagem.tamanho_lote_sync': 'Tamanho do lote de sincronização',
  'contagem.intervalo_sync_ms': 'Intervalo entre sincronizações',
  'contagem.bloquear_finalizacao_com_pendencias': 'Bloquear finalização com pendências',

  'recontagem.exigir_auditor_diferente': 'Exigir auditor diferente',

  'divergencia.tolerancia_quantidade': 'Tolerância de quantidade',
  'divergencia.tolerancia_percentual': 'Tolerância percentual',
  'divergencia.base_criticidade': 'Base de criticidade',
  'divergencia.considerar_movimentacoes': 'Considerar movimentações',

  'justificativa.tamanho_minimo_observacao': 'Tamanho mínimo da observação',

  'aprovacao.etapas': 'Etapas de aprovação',
  'aprovacao.exige_parecer_reprovacao': 'Exigir parecer na reprovação',

  'evidencia.tamanho_maximo_mb': 'Tamanho máximo do arquivo',
  'evidencia.max_por_item': 'Máximo de evidências por item',
  'evidencia.tipos_permitidos': 'Tipos de arquivo aceitos',

  'importacao.produto_desconhecido': 'Produto sem cadastro',
  'importacao.permitir_quantidade_zero': 'Permitir quantidade zero',
  'importacao.tamanho_maximo_mb': 'Tamanho máximo do arquivo',
  'importacao.separador_decimal_padrao': 'Separador decimal padrão',

  'seguranca.max_tentativas_login': 'Tentativas de login',
  'seguranca.bloqueio_minutos': 'Duração do bloqueio',

  'auditoria.impedir_autoauditoria': 'Impedir autoauditoria',

  'reincidencia.min_ocorrencias': 'Ocorrências mínimas',
  'reincidencia.janela_meses': 'Janela de análise',

  'score_risco.pesos': 'Pesos do score de risco',

  'erp.saldo_via_api_habilitado': 'Saldo via API do ERP',
  'erp.movimentacao_tempo_real_habilitada': 'Movimentação em tempo real',

  'notificacao.email_habilitado': 'Notificar por e-mail',
  'notificacao.push_habilitado': 'Notificar por push',
  'notificacao.whatsapp_habilitado': 'Notificar por WhatsApp',
  'notificacao.indice_divergencia_alerta': 'Índice de divergência para alerta',
  'notificacao.dias_antecedencia_prazo': 'Antecedência de prazo',
  'notificacao.dias_agendada_vencida': 'Dias para auditoria agendada vencida',
  'notificacao.dias_contagem_parada': 'Dias para contagem parada',
  'notificacao.dias_aprovacao_pendente': 'Dias para aprovação pendente',
  'notificacao.dias_justificativa_pendente': 'Dias para justificativa pendente',
  'notificacao.intervalo_repeticao_horas': 'Intervalo entre avisos repetidos',

  'central.saude_loja_pesos': 'Pesos do índice de saúde da loja',
  'central.sla_dias_alerta': 'Alerta de prazo',
  'central.dias_auditoria_parada': 'Auditoria parada',

  'desempenho.janela_inatividade_minutos': 'Janela de inatividade',
  'desempenho.tolerancia_relogio_minutos': 'Tolerância de relógio',
  'desempenho.comparar_com_equipe': 'Comparar com a equipe',

  'visual_count.max_itens_por_foto': 'Máximo de itens por foto',
  'visual_count.max_tentativas_captura': 'Tentativas de captura',
  'visual_count.tamanho_maximo_mb': 'Tamanho máximo da foto',
};

/** prefixo da chave (antes do primeiro ponto) → título de categoria. */
export const ROTULOS_CATEGORIA = {
  aprovacao: 'Aprovação',
  auditoria: 'Auditoria',
  central: 'Central de Auditoria',
  contagem: 'Contagem',
  desempenho: 'Desempenho',
  divergencia: 'Divergência',
  erp: 'Integração ERP',
  evidencia: 'Evidência',
  importacao: 'Importação',
  justificativa: 'Justificativa',
  notificacao: 'Notificação',
  recontagem: 'Recontagem',
  reincidencia: 'Reincidência',
  score_risco: 'Score de risco',
  seguranca: 'Segurança',
  visual_count: 'Contagem visual',
};

/** Sufixo mostrado ao lado do input numérico, só cosmético — nunca gravado no valor. */
const UNIDADES = {
  'contagem.tamanho_lote_sync': 'leituras',
  'contagem.intervalo_sync_ms': 'ms',
  'divergencia.tolerancia_quantidade': 'unid.',
  'divergencia.tolerancia_percentual': '%',
  'justificativa.tamanho_minimo_observacao': 'caracteres',
  'evidencia.tamanho_maximo_mb': 'MB',
  'evidencia.max_por_item': 'arquivos',
  'importacao.tamanho_maximo_mb': 'MB',
  'seguranca.max_tentativas_login': 'tentativas',
  'seguranca.bloqueio_minutos': 'minutos',
  'reincidencia.min_ocorrencias': 'ocorrências',
  'reincidencia.janela_meses': 'meses',
  'notificacao.indice_divergencia_alerta': '%',
  'notificacao.dias_antecedencia_prazo': 'dias',
  'notificacao.dias_agendada_vencida': 'dias',
  'notificacao.dias_contagem_parada': 'dias',
  'notificacao.dias_aprovacao_pendente': 'dias',
  'notificacao.dias_justificativa_pendente': 'dias',
  'notificacao.intervalo_repeticao_horas': 'horas',
  'central.sla_dias_alerta': 'dias',
  'central.dias_auditoria_parada': 'dias',
  'desempenho.janela_inatividade_minutos': 'minutos',
  'desempenho.tolerancia_relogio_minutos': 'minutos',
  'visual_count.max_itens_por_foto': 'itens',
  'visual_count.max_tentativas_captura': 'tentativas',
  'visual_count.tamanho_maximo_mb': 'MB',
};

/**
 * Enums fechados que hoje são `tipo_dado: 'string'` no banco e só validados
 * no backend (`configService.validarTipo`) — as opções abaixo espelham
 * exatamente essa validação, não inventam valores novos.
 */
export const ENUMS = {
  'divergencia.base_criticidade': [
    { valor: 'CUSTO', rotulo: 'Custo' },
    { valor: 'VENDA', rotulo: 'Venda' },
  ],
  'importacao.produto_desconhecido': [
    { valor: 'CRIAR_AUTOMATICAMENTE', rotulo: 'Criar automaticamente' },
    { valor: 'IGNORAR_LINHA', rotulo: 'Ignorar linha' },
    { valor: 'BLOQUEAR_IMPORTACAO', rotulo: 'Bloquear importação' },
  ],
};

/**
 * Perfis válidos para `aprovacao.etapas` — mesmo domínio de `PERFIS` do
 * backend (`backend/src/config/constants.js`), só os que fazem sentido como
 * etapa de aprovação de auditoria.
 */
export const PERFIS_APROVACAO = [
  { valor: 'AUDITOR', rotulo: 'Auditor' },
  { valor: 'GESTOR', rotulo: 'Gestor' },
  { valor: 'DIRETORIA', rotulo: 'Diretoria' },
];

/**
 * Campos nomeados dos JSON de pesos conhecidos — nome de exibição por chave
 * do objeto. Qualquer chave do objeto que não estiver aqui ainda é editável
 * (cai no rótulo cru), só não ganha tradução.
 */
export const CAMPOS_PESOS = {
  'central.saude_loja_pesos': {
    conformidade: 'Conformidade',
    risco: 'Risco',
    prazo: 'Prazo',
    tratativa: 'Tratativa',
    reincidencia: 'Reincidência',
    evolucao: 'Evolução',
  },
  'score_risco.pesos': {
    frequencia: 'Frequência',
    valor: 'Valor',
    quantidade: 'Quantidade',
    recencia: 'Recência',
  },
};

/** Chaves `json` com um editor de lista de tags (em vez de textarea). */
export const LISTAS_CONHECIDAS = new Set(['aprovacao.etapas', 'evidencia.tipos_permitidos']);

export function categoriaDe(chave) {
  const prefixo = String(chave).split('.')[0];
  return ROTULOS_CATEGORIA[prefixo] ?? prefixo.replace(/_/g, ' ');
}

export function rotuloDe(chave) {
  return ROTULOS_PARAMETRO[chave] ?? chave;
}

export function unidadeDe(chave) {
  return UNIDADES[chave] ?? '';
}
