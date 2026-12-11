import { ACAO_LOG, PERM } from '../../config/constants.js';
import { withAdvisoryLock } from '../../config/database.js';
import { getLogger } from '../../config/logger.js';
import { NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import { CHAVES } from '../../config/parametros.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import contagemRepo from '../../repositories/contagem.repository.js';
import indicadorRepo from '../../repositories/indicador.repository.js';
import resultadoRepo from '../../repositories/resultado.repository.js';
import cacheService from '../cache/cacheService.js';
import auditoriaService from '../auditoria/auditoriaService.js';
import setoresService from '../auditoria/setoresService.js';
import { STATUS_TRATATIVA } from '../auditoria/statusMachine.js';
import { arredondar, multiplicar, somar, subtrair } from '../../utils/decimal.js';
import { classificar, exigeRecontagem } from './classificador.js';
import { resolverContagens } from './consenso.js';
import { classificarCriticidade, faixasCobremTudo } from './criticidade.js';
import { consolidar } from './acuracidade.js';

/**
 * Apuração do resultado — onde a contagem vira auditoria.
 *
 * O serviço faz três coisas, nesta ordem: lê uma base consolidada do banco,
 * decide item a item com as funções puras, e grava. A decisão fica fora do SQL
 * de propósito: são as regras RN-16 a RN-22, e elas precisam ser testáveis
 * linha a linha sem um PostgreSQL por perto.
 *
 * **Tudo sai dos parâmetros congelados na auditoria, nunca da configuração
 * vigente** (RN-06). Recalcular uma auditoria de agosto em dezembro tem de
 * produzir exatamente o mesmo número — inclusive se o administrador tiver
 * mudado toda a parametrização no meio do caminho.
 */

const TAMANHO_LOTE = 1000;

/**
 * Executa o cálculo dentro de uma transação já aberta.
 *
 * Existe separado de `recalcular` porque o encerramento da contagem precisa
 * fechar a contagem e apurar o resultado no mesmo `COMMIT`: uma auditoria com
 * a contagem encerrada e sem resultado seria um estado que ninguém sabe ler.
 */
export async function executar(client, { auditoria, autor }) {
  const congelados = auditoria.parametros_congelados;

  if (!congelados?.parametros) {
    throw new RegraNegocioError(
      'SEM_PARAMETROS_CONGELADOS',
      'A auditoria não tem parâmetros congelados. O cálculo depende deles (RN-06).',
    );
  }
  if (!auditoria.snapshot_id) {
    throw new RegraNegocioError('SEM_SNAPSHOT', 'A auditoria não tem saldo importado.');
  }

  const contexto = montarContexto(congelados);

  const contagens = await contagemRepo.listarDaAuditoria(auditoria.id, { client });
  contexto.rodada = contagens.filter((c) => c.status === 'FINALIZADA').length;

  if (contexto.rodada === 0) {
    throw new RegraNegocioError(
      'SEM_CONTAGEM_FINALIZADA',
      'Nenhuma contagem foi encerrada. Não há o que apurar.',
    );
  }

  const base = await resultadoRepo.basePorProduto(
    auditoria.id, auditoria.snapshot_id, { client },
  );

  const itens = base.map((linha) => montarItem(linha, contexto));

  for (let i = 0; i < itens.length; i += TAMANHO_LOTE) {
    await resultadoRepo.gravarItens(auditoria.id, itens.slice(i, i + TAMANHO_LOTE), { client });
  }

  await resultadoRepo.removerAusentes(
    auditoria.id, itens.map((i) => i.produto_id), { client },
  );

  // A apuração mudou: tudo que os painéis leem de divergência/conformidade está velho.
  await cacheService.invalidarDerivadosDeAuditoria(client);

  const contadores = await resultadoRepo.contadores(auditoria.id, { client });

  // Faixas que não cobrem o infinito deixam a maior divergência da auditoria
  // sem criticidade nenhuma. É configuração válida, mas quase sempre é engano.
  if (!faixasCobremTudo(contexto.faixas)) {
    getLogger().warn(
      { auditoria_id: String(auditoria.id) },
      'faixas de criticidade congeladas não cobrem valores acima do último teto',
    );
  }

  return {
    rodada: contexto.rodada,
    total_itens: itens.length,
    ...contadores,
  };
}

/**
 * Recalcula sob demanda, com trava exclusiva.
 *
 * O advisory lock é por auditoria: dois recálculos simultâneos leriam a mesma
 * base e escreveriam versões diferentes por cima uma da outra, e o
 * `versao_calculo` acabaria contando quem chegou por último, não o que mudou.
 */
export async function recalcular(auditoriaId, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  return withAdvisoryLock(`auditoria:calculo:${auditoriaId}`, async (client) => {
    const travada = await auditoriaRepo.travarParaAtualizacao(auditoriaId, client);
    if (!travada) throw new NaoEncontradoError('Auditoria');

    // A partir daqui o banco também recusaria (trigger de imutabilidade
    // pós-encerramento), mas com um 23514 cru. Checar aqui devolve um 422
    // com explicação — e cobre CANCELADA, que o trigger nem tenta impedir
    // porque uma auditoria cancelada nunca teve resultado para proteger.
    if (['FINALIZADA', 'CANCELADA'].includes(travada.status)) {
      throw new RegraNegocioError(
        'AUDITORIA_ENCERRADA',
        `Auditoria em ${travada.status} não pode ser recalculada.`,
        { status: travada.status },
      );
    }

    const resumo = await executar(client, { auditoria: travada, autor });

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_itens_resultado',
        entidadeId: auditoriaId,
        auditoriaId,
        valoresNovos: resumo,
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return resumo;
  });
}

/** Indicadores calculados na hora, a partir do resultado gravado (RN-23/24/25). */
/**
 * Depois de FINALIZADA, o indicador vem do instantâneo materializado
 * (RN-31), não de um recálculo ao vivo — "congelar o resultado" significa
 * exatamente isto: reabrir a tolerância configurada amanhã não pode fazer o
 * dashboard de uma auditoria de agosto mudar de número sozinho. Antes disso,
 * o cálculo é sempre ao vivo, porque o resultado ainda está se formando.
 */
export async function indicadores(auditoriaId, principal) {
  const auditoria = await auditoriaService.obter(auditoriaId, principal, { comDetalhes: false });
  const cabecalho = { id: String(auditoria.id), numero: auditoria.numero, status: auditoria.status };

  if (auditoria.status === 'FINALIZADA') {
    const materializado = await indicadorRepo.buscar(auditoriaId);
    if (materializado) {
      const { auditoria_id: _omitido, ...resto } = materializado;
      return { auditoria: cabecalho, ...resto, materializado: true };
    }
  }

  const itens = await resultadoRepo.itensParaIndicadores(auditoriaId);
  return { auditoria: cabecalho, ...consolidar(itens), materializado: false };
}

// ---------------------------------------------------------------------------

function montarContexto(congelados) {
  const p = congelados.parametros ?? {};

  return {
    considerarMovimentacoes: p[CHAVES.DIVERGENCIA_CONSIDERAR_MOVIMENTACOES] !== false,
    toleranciaQuantidade: String(p[CHAVES.DIVERGENCIA_TOLERANCIA_QTD] ?? 0),
    toleranciaPercentual: String(p[CHAVES.DIVERGENCIA_TOLERANCIA_PCT] ?? 0),
    baseCriticidade: p[CHAVES.DIVERGENCIA_BASE_CRITICIDADE] ?? 'CUSTO',
    maximoContagens: Number(p[CHAVES.CONTAGEM_MAXIMO] ?? 3),
    faixas: congelados.criticidades ?? [],
    rodada: 1,
  };
}

/**
 * Apura um produto — função pura, e o coração testável da fase.
 *
 * @param {object} linha    uma linha de `resultadoRepo.basePorProduto`
 * @param {object} contexto parâmetros congelados já normalizados
 */
export function montarItem(linha, contexto) {
  const snapshot = linha.quantidade_snapshot ?? '0';
  const entradas = linha.quantidade_entradas ?? '0';
  const saidas = linha.quantidade_saidas ?? '0';

  // RN-15: os três valores ficam gravados, e o relatório mostra os três.
  // Sem movimentações registradas, a teórica ajustada é o próprio snapshot.
  const teorica = contexto.considerarMovimentacoes
    ? subtrair(somar(snapshot, entradas), saidas)
    : snapshot;

  const contagens = [
    { numero: 1, quantidade: linha.c1 },
    { numero: 2, quantidade: linha.c2 },
    { numero: 3, quantidade: linha.c3 },
    ...Object.entries(linha.extras ?? {}).map(([numero, quantidade]) => ({
      numero: Number(numero),
      quantidade,
    })),
  ];

  // Recontagem por edição (03/11/2026): a quantidade corrigida na tela de
  // divergências vale sobre o que as contagens apuraram. Ela é a decisão de
  // alguém que olhou o item — por isso também resolve o impasse do RN-20 e
  // tira o item da fila de recontagem.
  const ajustada = linha.quantidade_ajustada ?? null;
  const apurado = resolverContagens({ teorica, contagens });
  const consenso = ajustada === null
    ? apurado
    : {
        ...apurado,
        quantidade_final: String(ajustada),
        conforme_apos_recontagem: false,
        exige_terceira: false,
        requer_validacao_manual: false,
      };

  const cls = classificar({
    teorica,
    final: consenso.quantidade_final,
    toleranciaQuantidade: contexto.toleranciaQuantidade,
    toleranciaPercentual: contexto.toleranciaPercentual,
    conformeAposRecontagem: consenso.conforme_apos_recontagem,
  });

  // RN-21: custo e preço saem do snapshot congelado desta auditoria. O item
  // inesperado não tem linha no snapshot — aí vale o último custo conhecido do
  // produto em qualquer loja, e a linha sai marcada como estimada.
  const noSnapshot = linha.custo_snapshot !== null && linha.custo_snapshot !== undefined;
  const custo = (noSnapshot ? linha.custo_snapshot : linha.custo_ultimo_conhecido) ?? '0';
  const preco = (noSnapshot ? linha.preco_snapshot : linha.preco_ultimo_conhecido) ?? '0';

  const valorCusto = arredondar(multiplicar(cls.divergencia, custo), 2);
  const valorVenda = arredondar(multiplicar(cls.divergencia, preco), 2);

  const criticidade = classificarCriticidade({
    classificacao: cls.classificacao,
    valorDivergenciaCusto: valorCusto,
    valorDivergenciaVenda: valorVenda,
    faixas: contexto.faixas,
    base: contexto.baseCriticidade,
  });

  // Chegou ao teto de contagens configurado: nada mais volta para recontagem,
  // mesmo sem consenso. O item passa a exigir validação manual, que é o
  // caminho previsto para o impasse (RN-20).
  const podeRecontar = contexto.rodada < contexto.maximoContagens;

  return {
    produto_id: String(linha.produto_id),

    quantidade_snapshot: snapshot,
    quantidade_entradas: entradas,
    quantidade_saidas: saidas,
    quantidade_teorica_ajustada: teorica,

    quantidade_contagem_1: linha.c1 ?? null,
    quantidade_contagem_2: linha.c2 ?? null,
    quantidade_contagem_3: linha.c3 ?? null,
    contagens_extras: linha.extras ?? null,
    quantidade_final: consenso.quantidade_final,
    contagem_final_numero: consenso.contagem_final_numero,
    consenso: consenso.consenso,

    divergencia_percentual: cls.divergencia_percentual,
    custo_unitario: custo,
    preco_venda: preco,
    custo_estimado: !noSnapshot,
    valor_divergencia_custo: valorCusto,
    valor_divergencia_venda: valorVenda,

    classificacao: cls.classificacao,
    criticidade_codigo: criticidade.codigo,
    criticidade_nome: criticidade.nome,
    criticidade_cor_hex: criticidade.cor_hex,
    criticidade_ordem: criticidade.ordem,

    // Sem justificativa da loja nem evidência desde 18/11/2026: a faixa de
    // criticidade continua classificando, mas não exige mais nada do item.
    exige_justificativa: false,
    exige_evidencia: false,
    quantidade_ajustada: ajustada === null ? null : String(ajustada),
    exige_recontagem: ajustada === null && podeRecontar && exigeRecontagem({
      classificacao: cls.classificacao,
      rodada: contexto.rodada,
      semConsenso: consenso.exige_terceira || consenso.requer_validacao_manual,
      faixaExigeTerceira: criticidade.exige_terceira_contagem,
      produtoCritico: Boolean(linha.marcado_critico),
    }),
    requer_validacao_manual: consenso.requer_validacao_manual,
  };
}

/**
 * Confirma manualmente um item sem consenso entre as contagens (RN-20).
 *
 * É o único jeito de tirar `requer_validacao_manual` de um item: as três
 * contagens divergiram entre si, e nenhuma regra automática decide por
 * ninguém aqui — um gestor olha o histórico e confirma qual valor vale.
 */
export async function validarItem(auditoriaId, produtoId, { observacao } = {}, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  if (!STATUS_TRATATIVA.includes(auditoria.status)) {
    throw new RegraNegocioError(
      'FORA_DA_JANELA_DE_TRATATIVA',
      `Auditoria em ${auditoria.status} não admite validar item agora.`,
      { status: auditoria.status },
    );
  }

  const item = await resultadoRepo.obterItem(auditoriaId, produtoId);
  if (!item) throw new NaoEncontradoError('Item apurado');

  if (!item.requer_validacao_manual) {
    throw new RegraNegocioError(
      'ITEM_NAO_PENDENTE',
      'Este item não está pendente de validação manual.',
    );
  }

  return withAdvisoryLock(`auditoria:calculo:${auditoriaId}`, async (client) => {
    const confirmado = await resultadoRepo.confirmarValidacaoManual(item.id, { client });
    await cacheService.invalidarDerivadosDeAuditoria(client);
    if (!confirmado) {
      throw new RegraNegocioError('ITEM_NAO_PENDENTE', 'Outra pessoa já validou este item.');
    }

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_itens_resultado',
        entidadeId: item.id,
        auditoriaId,
        valoresAnteriores: { requer_validacao_manual: true },
        valoresNovos: { requer_validacao_manual: false, observacao },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    // Com {client}: fora da transação, a mesma linha ainda mostraria
    // requer_validacao_manual=true para quem chamou — o UPDATE acima só fica
    // visível para outras conexões depois do COMMIT, e quem validou merece
    // ver o próprio resultado na resposta, não o estado de antes.
    return resultadoRepo.obterItem(auditoriaId, produtoId, { client });
  });
}

/**
 * "Auditoria ainda aberta" para a edição de quantidade (decisão do usuário):
 * do fim da contagem até sair da análise. Antes disso não há divergência
 * apurada para editar; depois, o número já está indo para aprovação.
 */
export const STATUS_AJUSTE_QUANTIDADE = ['CONTAGEM_FINALIZADA', 'EM_RECONTAGEM', 'EM_ANALISE'];

/**
 * Recontagem por edição (03/11/2026): grava a quantidade que vale para o SKU
 * e recalcula a auditoria. Não é uma nova rodada de bipagem: as leituras
 * continuam como estão, e o ajuste fica registrado ao lado delas — quem, quando,
 * de quanto para quanto e por quê.
 */
export async function ajustarQuantidade(auditoriaId, produtoId, { setores, quantidade: total, motivo }, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  return withAdvisoryLock(`auditoria:calculo:${auditoriaId}`, async (client) => {
    const travada = await auditoriaRepo.travarParaAtualizacao(auditoriaId, client);
    if (!travada) throw new NaoEncontradoError('Auditoria');
    if (!setoresService.ehSetorLivre(travada)) {
      throw new RegraNegocioError(
        'AJUSTE_SO_SETORES_LIVRES',
        'Nesta auditoria a recontagem é feita por uma nova rodada de bipagem.',
      );
    }
    await setoresService.garantirEquipeOuGestao(travada, principal, PERM.AUDITORIA_ANALISAR, { client });
    if (!STATUS_AJUSTE_QUANTIDADE.includes(travada.status)) {
      throw new RegraNegocioError(
        'FORA_DA_JANELA_DE_AJUSTE',
        travada.status === 'EM_CONTAGEM' || travada.status === 'PAUSADA'
          ? 'A quantidade pode ser editada depois que a contagem for encerrada.'
          : `Auditoria em ${travada.status} não permite mais editar quantidades.`,
        { status: travada.status },
      );
    }

    const item = await resultadoRepo.obterItem(auditoriaId, produtoId, { client });
    if (!item) throw new NaoEncontradoError('Item apurado');

    // Onde a recontagem achou o produto: cada linha é um dos setores contados na contagem normal,
    // sem repetir setor. A quantidade final do SKU é a soma das linhas (vazio = não achado: zero).
    // Sem `setores` (tela de Divergências): vale só o total, e o ajuste fica sem divisão por setor.
    const porSetor = setores ?? [];
    const contados = porSetor.length ? await resultadoRepo.setoresContados(auditoriaId, { client }) : [];
    const permitidos = new Set(contados.map((s) => String(s.id)));
    const usados = new Set();
    for (const linha of porSetor) {
      const areaId = String(linha.area_id);
      if (!permitidos.has(areaId)) {
        throw new RegraNegocioError(
          'SETOR_INVALIDO',
          'O setor informado não é um dos setores contados na contagem.',
        );
      }
      if (usados.has(areaId)) {
        throw new RegraNegocioError('SETOR_REPETIDO', 'Cada setor aparece uma vez só: some as quantidades dele numa linha.');
      }
      usados.add(areaId);
    }
    const quantidade = setores === undefined
      ? Math.round(Number(total) * 10_000) / 10_000
      : Math.round(porSetor.reduce((t, l) => t + Number(l.quantidade), 0) * 10_000) / 10_000;

    await resultadoRepo.registrarAjuste({
      auditoriaId, produtoId, anterior: item.quantidade_final, nova: quantidade, motivo, usuarioId: autor.id, setores: porSetor,
    }, { client });

    const resumo = await executar(client, { auditoria: travada, autor });

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'auditoria_itens_resultado',
        entidadeId: item.id,
        auditoriaId,
        valoresAnteriores: { quantidade_final: item.quantidade_final },
        valoresNovos: { quantidade_final: String(quantidade), recontagem_por_edicao: true },
        contexto: {
          produto: item.codigo_produto,
          motivo: motivo ?? null,
          setores: porSetor.map((l) => ({ area_id: String(l.area_id), quantidade: l.quantidade })),
          divergentes: resumo.divergentes,
        },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return resultadoRepo.obterItem(auditoriaId, produtoId, { client });
  });
}

export default {
  executar, recalcular, indicadores, montarItem, validarItem, ajustarQuantidade, STATUS_AJUSTE_QUANTIDADE,
};
