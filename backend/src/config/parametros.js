/**
 * Valores padrão de todos os parâmetros do sistema.
 *
 * Este arquivo é a documentação executável da seção 8.1 do planejamento.
 * Nenhum destes números aparece hardcoded em regra de negócio: o
 * `configService` resolve por escopo (AUDITORIA > LOJA > REGIONAL > GLOBAL)
 * e o valor efetivo é congelado na auditoria ao iniciar (RN-06).
 */

export const CHAVES = Object.freeze({
  // contagem e recontagem
  CONTAGEM_MAXIMO: 'contagem.maximo_contagens',
  CONTAGEM_RECONTAGEM_AUTOMATICA: 'contagem.recontagem_automatica',
  CONTAGEM_TERCEIRA_SEM_CONSENSO: 'contagem.terceira_obrigatoria_sem_consenso',
  CONTAGEM_EMBARALHAR_RECONTAGEM: 'contagem.embaralhar_lista_recontagem',
  CONTAGEM_LOTE_SYNC: 'contagem.tamanho_lote_sync',
  CONTAGEM_INTERVALO_SYNC: 'contagem.intervalo_sync_ms',
  CONTAGEM_BLOQUEAR_COM_PENDENCIAS: 'contagem.bloquear_finalizacao_com_pendencias',
  RECONTAGEM_AUDITOR_DIFERENTE: 'recontagem.exigir_auditor_diferente',

  // divergência
  DIVERGENCIA_TOLERANCIA_QTD: 'divergencia.tolerancia_quantidade',
  DIVERGENCIA_TOLERANCIA_PCT: 'divergencia.tolerancia_percentual',
  DIVERGENCIA_BASE_CRITICIDADE: 'divergencia.base_criticidade',
  DIVERGENCIA_CONSIDERAR_MOVIMENTACOES: 'divergencia.considerar_movimentacoes',

  // tratativa
  JUSTIFICATIVA_MIN_OBSERVACAO: 'justificativa.tamanho_minimo_observacao',
  APROVACAO_ETAPAS: 'aprovacao.etapas',
  APROVACAO_PARECER_REPROVACAO: 'aprovacao.exige_parecer_reprovacao',
  EVIDENCIA_TAMANHO_MAX_MB: 'evidencia.tamanho_maximo_mb',
  EVIDENCIA_MAX_POR_ITEM: 'evidencia.max_por_item',
  EVIDENCIA_TIPOS: 'evidencia.tipos_permitidos',

  // importação
  IMPORTACAO_PRODUTO_DESCONHECIDO: 'importacao.produto_desconhecido',
  IMPORTACAO_PERMITIR_QTD_ZERO: 'importacao.permitir_quantidade_zero',
  IMPORTACAO_TAMANHO_MAX_MB: 'importacao.tamanho_maximo_mb',
  IMPORTACAO_SEPARADOR_DECIMAL: 'importacao.separador_decimal_padrao',

  // segurança
  SEGURANCA_MAX_TENTATIVAS: 'seguranca.max_tentativas_login',
  SEGURANCA_BLOQUEIO_MINUTOS: 'seguranca.bloqueio_minutos',
  AUDITORIA_IMPEDIR_AUTOAUDITORIA: 'auditoria.impedir_autoauditoria',

  // indicadores
  REINCIDENCIA_MIN_OCORRENCIAS: 'reincidencia.min_ocorrencias',
  REINCIDENCIA_JANELA_MESES: 'reincidencia.janela_meses',
  SCORE_RISCO_PESOS: 'score_risco.pesos',

  // integração ERP (Fase 8+, seções 7 e 38)
  ERP_SALDO_VIA_API_HABILITADO: 'erp.saldo_via_api_habilitado',
  ERP_MOVIMENTACAO_TEMPO_REAL_HABILITADA: 'erp.movimentacao_tempo_real_habilitada',

  // notificações (Fase 8+, generalizado no motor de eventos)
  NOTIFICACAO_EMAIL_HABILITADO: 'notificacao.email_habilitado',
  NOTIFICACAO_PUSH_HABILITADO: 'notificacao.push_habilitado',
  NOTIFICACAO_AVISAR_AUTOR: 'notificacao.avisar_autor',
  NOTIFICACAO_WHATSAPP_HABILITADO: 'notificacao.whatsapp_habilitado',
  NOTIFICACAO_INDICE_DIVERGENCIA_ALERTA: 'notificacao.indice_divergencia_alerta',
  NOTIFICACAO_DIAS_ANTECEDENCIA_PRAZO: 'notificacao.dias_antecedencia_prazo',
  NOTIFICACAO_DIAS_AGENDADA_VENCIDA: 'notificacao.dias_agendada_vencida',
  NOTIFICACAO_DIAS_CONTAGEM_PARADA: 'notificacao.dias_contagem_parada',
  NOTIFICACAO_DIAS_APROVACAO_PENDENTE: 'notificacao.dias_aprovacao_pendente',
  NOTIFICACAO_DIAS_JUSTIFICATIVA_PENDENTE: 'notificacao.dias_justificativa_pendente',
  NOTIFICACAO_INTERVALO_REPETICAO_HORAS: 'notificacao.intervalo_repeticao_horas',

  // Central de Auditoria (cockpit do Gestor de Auditoria)
  CENTRAL_SAUDE_LOJA_PESOS: 'central.saude_loja_pesos',
  CENTRAL_SLA_DIAS_ALERTA: 'central.sla_dias_alerta',
  CENTRAL_DIAS_AUDITORIA_PARADA: 'central.dias_auditoria_parada',

  // desempenho do auditor (Fase 9, seções 6, 27 e 37)
  DESEMPENHO_JANELA_INATIVIDADE_MIN: 'desempenho.janela_inatividade_minutos',
  DESEMPENHO_TOLERANCIA_RELOGIO_MIN: 'desempenho.tolerancia_relogio_minutos',
  DESEMPENHO_COMPARAR_COM_EQUIPE: 'desempenho.comparar_com_equipe',

  // contagem visual por IA (docs/10-contagem-visual-ia.md)
  VISUAL_COUNT_MAX_ITEMS_PER_IMAGE: 'visual_count.max_itens_por_foto',
  VISUAL_COUNT_MAX_CAPTURE_ATTEMPTS: 'visual_count.max_tentativas_captura',
  VISUAL_COUNT_MAX_IMAGE_MB: 'visual_count.tamanho_maximo_mb',
});

const P = CHAVES;

export const CONFIGURACOES_PADRAO = Object.freeze([
  // --- contagem ------------------------------------------------------------
  { chave: P.CONTAGEM_MAXIMO, valor: 3, tipo: 'number',
    descricao: 'Número máximo de contagens por auditoria (inclui a primeira).' },
  { chave: P.CONTAGEM_RECONTAGEM_AUTOMATICA, valor: true, tipo: 'boolean',
    descricao: 'Gera a segunda contagem automaticamente ao encerrar a primeira.' },
  { chave: P.CONTAGEM_TERCEIRA_SEM_CONSENSO, valor: true, tipo: 'boolean',
    descricao: 'Exige terceira contagem quando a 2ª difere da 1ª e do sistema (RN-19).' },
  { chave: P.CONTAGEM_EMBARALHAR_RECONTAGEM, valor: true, tipo: 'boolean',
    descricao: 'Embaralha a ordem da lista de recontagem para reduzir viés (R-12).' },
  { chave: P.CONTAGEM_LOTE_SYNC, valor: 25, tipo: 'number',
    descricao: 'Quantidade de leituras por lote de sincronização.' },
  { chave: P.CONTAGEM_INTERVALO_SYNC, valor: 2000, tipo: 'number',
    descricao: 'Intervalo em milissegundos entre tentativas de sincronização.' },
  { chave: P.CONTAGEM_BLOQUEAR_COM_PENDENCIAS, valor: true, tipo: 'boolean',
    descricao: 'Impede encerrar a contagem com leituras não sincronizadas ou não resolvidas.' },
  { chave: P.RECONTAGEM_AUDITOR_DIFERENTE, valor: false, tipo: 'boolean',
    descricao: 'Exige que a recontagem seja feita por auditor diferente do da primeira.' },

  // --- divergência ---------------------------------------------------------
  { chave: P.DIVERGENCIA_TOLERANCIA_QTD, valor: 0, tipo: 'number',
    descricao: 'Diferença absoluta de quantidade tolerada por item antes de virar divergência.' },
  { chave: P.DIVERGENCIA_TOLERANCIA_PCT, valor: 0, tipo: 'number',
    descricao: 'Tolerância percentual alternativa sobre a quantidade teórica.' },
  { chave: P.DIVERGENCIA_BASE_CRITICIDADE, valor: 'CUSTO', tipo: 'string',
    descricao: 'Base financeira para classificar criticidade: CUSTO ou VENDA.' },
  { chave: P.DIVERGENCIA_CONSIDERAR_MOVIMENTACOES, valor: true, tipo: 'boolean',
    descricao: 'Aplica entradas e saídas ocorridas durante a auditoria ao estoque teórico (RN-15).' },

  // --- tratativa -----------------------------------------------------------
  { chave: P.JUSTIFICATIVA_MIN_OBSERVACAO, valor: 20, tipo: 'number',
    descricao: 'Tamanho mínimo da observação quando o motivo exige justificativa escrita.' },
  { chave: P.APROVACAO_ETAPAS, valor: ['GESTOR'], tipo: 'json',
    descricao: 'Sequência de etapas de aprovação exigidas para encerrar a auditoria.' },
  { chave: P.APROVACAO_PARECER_REPROVACAO, valor: true, tipo: 'boolean',
    descricao: 'Exige parecer escrito ao reprovar ou devolver uma auditoria.' },
  { chave: P.EVIDENCIA_TAMANHO_MAX_MB, valor: 10, tipo: 'number',
    descricao: 'Tamanho máximo de cada arquivo de evidência, em megabytes.' },
  { chave: P.EVIDENCIA_MAX_POR_ITEM, valor: 5, tipo: 'number',
    descricao: 'Quantidade máxima de evidências por item divergente.' },
  { chave: P.EVIDENCIA_TIPOS,
    valor: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], tipo: 'json',
    descricao: 'Tipos de arquivo aceitos como evidência.' },

  // --- importação ----------------------------------------------------------
  { chave: P.IMPORTACAO_PRODUTO_DESCONHECIDO, valor: 'CRIAR_AUTOMATICAMENTE', tipo: 'string',
    descricao:
      'Produto do arquivo sem cadastro: CRIAR_AUTOMATICAMENTE, IGNORAR_LINHA ou BLOQUEAR_IMPORTACAO (RN-04).' },
  { chave: P.IMPORTACAO_PERMITIR_QTD_ZERO, valor: true, tipo: 'boolean',
    descricao: 'Aceita linhas com saldo zero no arquivo de estoque.' },
  { chave: P.IMPORTACAO_TAMANHO_MAX_MB, valor: 50, tipo: 'number',
    descricao: 'Tamanho máximo do arquivo de saldo, em megabytes.' },
  { chave: P.IMPORTACAO_SEPARADOR_DECIMAL, valor: ',', tipo: 'string',
    descricao: 'Separador decimal assumido quando o mapeamento não especifica.' },

  // --- segurança -----------------------------------------------------------
  { chave: P.SEGURANCA_MAX_TENTATIVAS, valor: 5, tipo: 'number',
    descricao: 'Tentativas de login erradas antes do bloqueio temporário da conta.' },
  { chave: P.SEGURANCA_BLOQUEIO_MINUTOS, valor: 15, tipo: 'number',
    descricao: 'Duração do bloqueio temporário por excesso de tentativas.' },
  { chave: P.AUDITORIA_IMPEDIR_AUTOAUDITORIA, valor: true, tipo: 'boolean',
    descricao: 'Impede que o responsável por uma loja seja auditor dela (RN-36).' },

  // --- indicadores ---------------------------------------------------------
  { chave: P.REINCIDENCIA_MIN_OCORRENCIAS, valor: 2, tipo: 'number',
    descricao: 'Divergências confirmadas para o produto ser considerado reincidente (RN-26).' },
  { chave: P.REINCIDENCIA_JANELA_MESES, valor: 12, tipo: 'number',
    descricao: 'Janela de análise da reincidência, em meses.' },
  { chave: P.SCORE_RISCO_PESOS,
    valor: { frequencia: 0.4, valor: 0.3, quantidade: 0.2, recencia: 0.1 }, tipo: 'json',
    descricao: 'Pesos do score de risco do produto (seção 29). Devem somar 1.' },

  // --- integração ERP --------------------------------------------------------
  // Desligado por padrão em ambas: o Q8 do briefing (qual ERP, e se expõe API)
  // nunca foi respondido pelo cliente — a loja começa importando por
  // arquivo, como sempre, até alguém ligar o parâmetro para ela.
  { chave: P.ERP_SALDO_VIA_API_HABILITADO, valor: false, tipo: 'boolean',
    descricao: 'Permite sincronizar o saldo desta loja diretamente do ERP, em vez de arquivo.' },
  { chave: P.ERP_MOVIMENTACAO_TEMPO_REAL_HABILITADA, valor: false, tipo: 'boolean',
    descricao: 'Sincroniza automaticamente as movimentações desta loja a partir do ERP (seção 38).' },

  // --- notificações de auditoria pendente ------------------------------------
  // Desligado por padrão, mesmo motivo do ERP: até o cliente decidir
  // ligar por loja/regional, ninguém recebe e-mail nenhum (mesmo com
  // EMAIL_DRIVER=http configurado). Os limiares em dias são globais nesta
  // primeira versão — variar por loja exigiria a consulta de detecção (SQL)
  // já parametrizada por loja, o que não valia a complexidade agora.
  { chave: P.NOTIFICACAO_EMAIL_HABILITADO, valor: false, tipo: 'boolean',
    descricao: 'Envia e-mail de auditoria pendente para os gestores desta loja.' },
  { chave: P.NOTIFICACAO_AVISAR_AUTOR, valor: false, tipo: 'boolean',
    descricao: 'Quem provocou o fato (ex.: quem agendou ou finalizou a auditoria) também recebe o aviso dele. '
      + 'Desligado por padrão: ninguém é avisado do próprio ato. Útil em teste, para ver o e-mail das próprias ações.' },
  { chave: P.NOTIFICACAO_PUSH_HABILITADO, valor: false, tipo: 'boolean',
    descricao: 'Envia push web de auditoria pendente para os gestores desta loja que estiverem inscritos (requer VAPID configurado).' },
  { chave: P.NOTIFICACAO_WHATSAPP_HABILITADO, valor: false, tipo: 'boolean',
    descricao: 'Envia WhatsApp dos eventos desta loja para quem tiver telefone cadastrado (requer provedor configurado).' },
  // Acima deste índice a auditoria deixa de ser "tem divergência" e passa a ser
  // "algo está errado nesta loja" — é o gatilho do alerta crítico da seção 2.
  // Zero desliga o alerta sem precisar mexer em código.
  { chave: P.NOTIFICACAO_INDICE_DIVERGENCIA_ALERTA, valor: 5, tipo: 'number',
    descricao: 'Índice de divergência (%) a partir do qual a auditoria gera alerta crítico. Zero desliga.' },
  { chave: P.NOTIFICACAO_DIAS_ANTECEDENCIA_PRAZO, valor: 1, tipo: 'number',
    descricao: 'Dias de antecedência com que se avisa que a data prevista de uma auditoria está chegando.' },
  { chave: P.NOTIFICACAO_DIAS_AGENDADA_VENCIDA, valor: 1, tipo: 'number',
    descricao: 'Dias após a data prevista sem iniciar a contagem antes de notificar.' },
  { chave: P.NOTIFICACAO_DIAS_CONTAGEM_PARADA, valor: 3, tipo: 'number',
    descricao: 'Dias em contagem sem encerrar (ativa ou pausada) antes de notificar.' },
  { chave: P.NOTIFICACAO_DIAS_APROVACAO_PENDENTE, valor: 2, tipo: 'number',
    descricao: 'Dias aguardando decisão de aprovação antes de notificar.' },
  { chave: P.NOTIFICACAO_DIAS_JUSTIFICATIVA_PENDENTE, valor: 2, tipo: 'number',
    descricao: 'Dias aguardando justificativa antes de notificar.' },
  { chave: P.NOTIFICACAO_INTERVALO_REPETICAO_HORAS, valor: 24, tipo: 'number',
    descricao: 'Intervalo mínimo entre dois avisos do mesmo tipo para o mesmo destinatário.' },

  // --- Central de Auditoria ------------------------------------------------
  //
  // O índice de saúde da loja (0-100) é uma soma ponderada de seis sinais que
  // o sistema JÁ mede — nenhum dado novo, nenhuma coleta nova. Os pesos ficam
  // aqui, e não no código, pelo mesmo motivo de `score_risco.pesos`: qual
  // dimensão pesa mais é decisão de negócio da empresa, e mudar isso
  // não pode exigir deploy. A fórmula vive em `services/central/saudeLoja.js`.
  //
  // Devem somar 1. Dimensão sem dado no recorte é EXCLUÍDA e os pesos
  // restantes são renormalizados (ver o service) — uma loja sem histórico
  // anterior não pode ser punida por não ter "evolução".
  { chave: P.CENTRAL_SAUDE_LOJA_PESOS,
    valor: {
      conformidade: 0.35, risco: 0.15, prazo: 0.15,
      tratativa: 0.15, reincidencia: 0.1, evolucao: 0.1,
    },
    tipo: 'json',
    descricao: 'Pesos do índice de saúde da loja na Central de Auditoria. Devem somar 1.' },

  // "Próximo do prazo" — a antessala do atraso, tanto para a auditoria
  // (data prevista chegando) quanto para a tratativa (SLA de justificativa/
  // aprovação chegando). NÃO é um SLA novo: os prazos continuam sendo os
  // `notificacao.dias_*` já existentes, este número só diz com quanta
  // antecedência a Central avisa.
  { chave: P.CENTRAL_SLA_DIAS_ALERTA, valor: 3, tipo: 'number',
    descricao: 'Dias de antecedência com que a Central sinaliza um prazo como "vencendo".' },

  // "Auditoria em andamento há muito tempo" (aba Prioridades de hoje). É
  // diferente de atraso: a contagem COMEÇOU, e no prazo — só não terminou.
  // Um número próprio, e não `sla_dias_alerta` reaproveitado, porque as duas
  // perguntas se movem por motivos distintos: uma é antecedência de aviso, a
  // outra é a duração normal de uma auditoria naquela operação.
  { chave: P.CENTRAL_DIAS_AUDITORIA_PARADA, valor: 7, tipo: 'number',
    descricao: 'Dias desde o início a partir dos quais uma auditoria em andamento vira prioridade.' },

  // --- desempenho do auditor -----------------------------------------------
  //
  // A janela de inatividade é O parâmetro do módulo: ela decide se o intervalo
  // entre duas leituras foi trabalho ou parada, e portanto move TODOS os
  // indicadores de tempo ativo de uma vez. Fica aqui, e não no código, porque
  // o valor certo depende do tipo de loja — um CD com corredores longos tem
  // vãos naturalmente maiores que um quiosque. Como todo parâmetro do
  // sistema, resolve em cascata (GLOBAL > REGIONAL > LOJA).
  //
  // 10 minutos é o padrão do briefing e um ponto de partida conservador:
  // erra para o lado de contar como trabalho o que talvez não fosse, o que é
  // o erro menos injusto dos dois.
  { chave: P.DESEMPENHO_JANELA_INATIVIDADE_MIN, valor: 10, tipo: 'number',
    descricao: 'Minutos sem ação relevante a partir dos quais o tempo conta como inativo.' },

  // Tolerância para deriva do relógio do coletor. Não é folga de conveniência:
  // é a margem em que um `lido_em` posterior ao `registrado_em` ainda é
  // atribuível a relógio dessincronizado e não a manipulação. Acima dela o
  // instante do dispositivo é substituído pelo do servidor e o descarte é
  // contado (seção 37).
  { chave: P.DESEMPENHO_TOLERANCIA_RELOGIO_MIN, valor: 15, tipo: 'number',
    descricao: 'Margem aceita entre o relógio do coletor e o do servidor, em minutos.' },

  // Seção 27: o auditor pode ver a média da equipe. Desligado por padrão —
  // comparar pessoas é decisão de política de RH da empresa, não um
  // default técnico que um módulo novo impõe ao ligar.
  { chave: P.DESEMPENHO_COMPARAR_COM_EQUIPE, valor: false, tipo: 'boolean',
    descricao: 'Permite que o auditor veja a média agregada da equipe ao lado da sua.' },

  // --- contagem visual por IA ------------------------------------------------
  //
  // Mesmo desenho de duas camadas de EVIDENCIA_TAMANHO_MAX_MB/STORAGE_MAX_FILE_MB:
  // este é o limite de NEGÓCIO (congelável por auditoria, RN-06); o teto
  // técnico do multer continua em VISUAL_COUNT_MAX_IMAGE_MB (env.js).
  //
  // 10 unidades e 3 tentativas são os números do próprio briefing da
  // funcionalidade (regras 2 e 31) — parâmetro, não hardcode, porque a
  // calibração real só se confirma depois do piloto em loja.
  { chave: P.VISUAL_COUNT_MAX_ITEMS_PER_IMAGE, valor: 50, tipo: 'number',
    descricao: 'Máximo de unidades da mesma SKU que uma fotografia deve conter.' },
  { chave: P.VISUAL_COUNT_MAX_CAPTURE_ATTEMPTS, valor: 3, tipo: 'number',
    descricao: 'Tentativas de nova fotografia por qualidade antes de aceitar uma estimativa.' },
  { chave: P.VISUAL_COUNT_MAX_IMAGE_MB, valor: 8, tipo: 'number',
    descricao: 'Tamanho máximo da fotografia enviada para análise, em megabytes.' },
]);

/** Faixas de criticidade iniciais (seção 23). Editáveis pelo administrador. */
export const CRITICIDADES_PADRAO = Object.freeze([
  { codigo: 'BAIXA', nome: 'Baixa', cor: '#0F7452', min: 0, max: 50,
    justificativa: false, evidencia: false, terceira: false, ordem: 1 },
  { codigo: 'MEDIA', nome: 'Média', cor: '#8F6209', min: 50, max: 250,
    justificativa: true, evidencia: false, terceira: false, ordem: 2 },
  { codigo: 'ALTA', nome: 'Alta', cor: '#C1562A', min: 250, max: 1000,
    justificativa: true, evidencia: true, terceira: false, ordem: 3 },
  { codigo: 'CRITICA', nome: 'Crítica', cor: '#7B1A1A', min: 1000, max: null,
    justificativa: true, evidencia: true, terceira: true, ordem: 4 },
]);

/** Motivos de divergência iniciais (seção 24). */
export const MOTIVOS_PADRAO = Object.freeze([
  { codigo: 'FURTO_PERDA', nome: 'Furto / perda não identificada', categoria: 'PERDA',
    tipo: 'FALTA', observacao: true, evidencia: false },
  { codigo: 'QUEBRA_AVARIA', nome: 'Quebra / avaria', categoria: 'PERDA',
    tipo: 'FALTA', observacao: true, evidencia: true },
  { codigo: 'PRODUTO_VENCIDO', nome: 'Produto vencido', categoria: 'PERDA',
    tipo: 'FALTA', observacao: false, evidencia: true },
  { codigo: 'ERRO_ENTRADA', nome: 'Erro de entrada', categoria: 'PROCESSO',
    tipo: 'AMBOS', observacao: true, evidencia: false },
  { codigo: 'ERRO_SAIDA', nome: 'Erro de saída', categoria: 'PROCESSO',
    tipo: 'AMBOS', observacao: true, evidencia: false },
  { codigo: 'TRANSFERENCIA_NAO_PROCESSADA', nome: 'Transferência não processada',
    categoria: 'LOGISTICA', tipo: 'AMBOS', observacao: true, evidencia: false },
  { codigo: 'NF_PENDENTE', nome: 'Nota fiscal pendente', categoria: 'PROCESSO',
    tipo: 'AMBOS', observacao: true, evidencia: false },
  { codigo: 'PRODUTO_EM_TRANSITO', nome: 'Produto em trânsito', categoria: 'LOGISTICA',
    tipo: 'FALTA', observacao: true, evidencia: false },
  { codigo: 'ENCONTRADO_OUTRO_LOCAL', nome: 'Produto encontrado em outro local',
    categoria: 'PROCESSO', tipo: 'AMBOS', observacao: true, evidencia: false },
  { codigo: 'ERRO_OPERACIONAL', nome: 'Erro operacional', categoria: 'PROCESSO',
    tipo: 'AMBOS', observacao: true, evidencia: false },
  { codigo: 'ERRO_CADASTRO', nome: 'Erro de cadastro', categoria: 'CADASTRO',
    tipo: 'AMBOS', observacao: true, evidencia: false },
  { codigo: 'SEM_CAUSA_IDENTIFICADA', nome: 'Sem causa identificada', categoria: 'OUTROS',
    tipo: 'AMBOS', observacao: true, evidencia: false },
  { codigo: 'OUTROS', nome: 'Outros', categoria: 'OUTROS',
    tipo: 'AMBOS', observacao: true, evidencia: false },
]);

/**
 * Motivos de devolução/reprovação de etapa de aprovação (T32).
 *
 * Domínio separado de `MOTIVOS_PADRAO` — aquele explica uma divergência de
 * ITEM (RN-27/28); este explica por que uma DECISÃO de etapa foi devolvida
 * ou reprovada. `aplicavel_a` filtra o select conforme a ação escolhida na
 * tela (DEVOLVIDA ou REPROVADA); `AMBOS` aparece nas duas.
 */
export const MOTIVOS_DEVOLUCAO_PADRAO = Object.freeze([
  { codigo: 'EVIDENCIA_INSUFICIENTE', nome: 'Evidência insuficiente ou pouco clara', aplicavel_a: 'AMBOS' },
  { codigo: 'JUSTIFICATIVA_INCOMPLETA', nome: 'Justificativa incompleta ou genérica', aplicavel_a: 'AMBOS' },
  { codigo: 'DIVERGENCIA_NAO_EXPLICADA', nome: 'Divergência de alto impacto sem causa identificada', aplicavel_a: 'DEVOLVIDA' },
  { codigo: 'DADOS_INCONSISTENTES', nome: 'Dados inconsistentes com o resultado apurado', aplicavel_a: 'AMBOS' },
  { codigo: 'FORA_DO_PADRAO', nome: 'Tratativa fora do padrão de conformidade', aplicavel_a: 'REPROVADA' },
  { codigo: 'OUTROS', nome: 'Outros', aplicavel_a: 'AMBOS' },
]);

export default {
  CHAVES, CONFIGURACOES_PADRAO, CRITICIDADES_PADRAO, MOTIVOS_PADRAO, MOTIVOS_DEVOLUCAO_PADRAO,
};
