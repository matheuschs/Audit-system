import cicloVidaService from '../services/auditoria/cicloVidaService.js';
import recontagemService from '../services/auditoria/recontagemService.js';
import resultadoService from '../services/calculo/resultadoService.js';
import movimentacaoService from '../services/calculo/movimentacaoService.js';
import auditoriaService from '../services/auditoria/auditoriaService.js';
import { exigirSaldoVisivel } from '../services/auditoria/saldoVisivel.js';
import mapeamentoService from '../services/relatorios/mapeamentoService.js';
import lancamentoService from '../services/relatorios/lancamentoService.js';
import resultadoRepo from '../repositories/resultado.repository.js';
import contagemRepo from '../repositories/contagem.repository.js';
import movimentacaoRepo from '../repositories/movimentacao.repository.js';
import scanRepo from '../repositories/scan.repository.js';
import auditLogService from '../services/log/auditLogService.js';
import { divergenciasPorCategoriaPdf } from '../services/relatorios/exportadores/pdf.js';
import { dadosValidados } from '../middlewares/validate.js';
import { serializarAuditoriaPara } from '../serializers/auditoria.serializer.js';
import {
  serializarContagemResumida,
  serializarItemResultado,
  serializarMovimentacao,
  serializarResumoClassificacao,
} from '../serializers/resultado.serializer.js';

/**
 * Resultado apurado, divergências, indicadores, recontagem e movimentações.
 *
 * Estas rotas expõem custo, preço e quantidade esperada de propósito: são o
 * relatório da auditoria. O que mantém a contagem cega intacta é a permissão —
 * quem tem `auditoria.contar` e nada mais recebe 403 em todas elas.
 */

function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

// --- resultado e divergências ----------------------------------------------

export async function listarResultado(req, res) {
  const { id } = dadosValidados(req, 'params');
  const filtros = dadosValidados(req, 'query');

  // O resultado completo traz saldo, contagens e diferença de todos os itens: durante
  // a contagem ele é de quem gere a auditoria. O auditor tem as divergências (RN-49).
  exigirSaldoVisivel(req.principal, await auditoriaService.obter(id, req.principal, { comDetalhes: false }));

  const resultado = await resultadoRepo.listar(id, { ...filtros, limite: filtros.limit });
  res.json({ data: resultado.data.map(serializarItemResultado), meta: resultado.meta });
}

export async function listarDivergencias(req, res) {
  const { id } = dadosValidados(req, 'params');
  const filtros = dadosValidados(req, 'query');

  await auditoriaService.obter(id, req.principal, { comDetalhes: false });

  const resultado = await resultadoRepo.listar(id, {
    ...filtros,
    limite: filtros.limit,
    apenas_divergentes: true, com_setores: true,
    // O SKU que alguém editou continua na lista mesmo que tenha ficado
    // conforme: quem corrigiu precisa ver a correção onde a fez.
    incluir_ajustados: true,
  });
  res.json({ data: resultado.data.map(serializarItemResultado), meta: resultado.meta });
}

/**
 * PDF com TODOS os produtos em divergência (falta ou sobra) da auditoria, separados por
 * categoria. Ignora filtros da tela: o relatório é a auditoria inteira.
 */
export async function exportarDivergenciasPdf(req, res) {
  const { id } = dadosValidados(req, 'params');
  const auditoria = await auditoriaService.obter(id, req.principal, { comDetalhes: false });

  const itens = [];
  let cursor;
  do {
    // eslint-disable-next-line no-await-in-loop
    const pagina = await resultadoRepo.listar(id, {
      apenas_divergentes: true, ordenar: 'impacto_desc', limite: 1000, cursor,
    });
    itens.push(...pagina.data);
    cursor = pagina.meta.cursor ?? undefined;
  } while (cursor);

  const serializados = itens.map(serializarItemResultado);
  const pdf = await divergenciasPorCategoriaPdf({
    auditoria: {
      numero: auditoria.numero,
      loja: { codigo_loja: auditoria.codigo_loja, nome_loja: auditoria.nome_loja },
    },
    itens: serializados,
  });

  await auditLogService.registrarExportacao({
    recurso: `divergências por categoria da auditoria ${auditoria.numero}`,
    formato: 'pdf',
    autor: autorDe(req),
    auditoriaId: id,
    total: itens.length,
  });

  res.set('Content-Disposition', `attachment; filename="${encodeURIComponent(`divergencias-${auditoria.numero}.pdf`)}"`);
  res.set('Content-Type', 'application/pdf');
  res.send(pdf);
}

/**
 * Contadores e financeiro por classificação.
 *
 * Sai com líquida e absoluta lado a lado (RN-25): R$ 1.000 de falta com
 * R$ 1.000 de sobra dá zero líquido, e publicar só isso transformaria uma
 * auditoria com dois mil reais de erro em "auditoria perfeita".
 */
export async function resumoDivergencias(req, res) {
  const { id } = dadosValidados(req, 'params');
  await auditoriaService.obter(id, req.principal, { comDetalhes: false });

  const [porClassificacao, contadores, porSetor] = await Promise.all([
    resultadoRepo.resumo(id),
    resultadoRepo.contadores(id),
    resultadoRepo.divergenciasPorSetor(id),
  ]);

  res.json({
    contadores,
    por_classificacao: porClassificacao.map(serializarResumoClassificacao),
    // Onde as divergências se concentram. Alimenta o bloco de encerramento
    // que diz para onde mandar reconferir antes de fechar a auditoria.
    por_setor: porSetor,
  });
}

/**
 * Detalhe de um item: o caminho inteiro até o número.
 *
 * Snapshot, movimentações, cada contagem, as leituras que a compuseram e o
 * resultado. É a tela para onde alguém vai quando pergunta "por que este
 * produto está com falta de 12 unidades?" — e ela precisa responder sem que a
 * pessoa tenha de abrir o banco.
 */
export async function obterItem(req, res) {
  const { id, produtoId } = dadosValidados(req, 'params');
  await auditoriaService.obter(id, req.principal, { comDetalhes: false });

  const item = await resultadoRepo.obterItem(id, produtoId);
  if (!item) return res.status(404).json({
    error: { codigo: 'NAO_ENCONTRADO', mensagem: 'Item não encontrado nesta auditoria.' },
  });

  const contagens = await contagemRepo.listarDaAuditoria(id);
  const movimentacoes = await movimentacaoRepo.listar(id, { produtoId });
  const ajustes = await resultadoRepo.ajustesDoProduto(id, produtoId);

  const leituras = await Promise.all(
    contagens
      .filter((c) => c.status === 'FINALIZADA')
      .map(async (c) => ({
        contagem: serializarContagemResumida(c),
        scans: (await scanRepo.listarDaContagem(c.id, { produtoId, limite: 50 })).data,
      })),
  );

  return res.json({
    item: serializarItemResultado(item),
    movimentacoes: movimentacoes.map(serializarMovimentacao),
    leituras: leituras.map((l) => ({
      contagem: l.contagem,
      scans: l.scans.map((s) => ({
        id: String(s.id),
        codigo_lido: s.codigo_lido,
        quantidade_aplicada: s.quantidade_aplicada,
        tipo_entrada: s.tipo_entrada,
        status: s.status,
        usuario_nome: s.usuario_nome,
        // O setor em que a leitura aconteceu: numa divergência é o primeiro
        // dado que quem analisa procura — onde mandar reconferir.
        area_nome: s.area_nome ?? null,
        area_linha: s.area_linha ?? null,
        area_rack: s.area_rack ?? null,
        area_tipo: s.area_tipo ?? 'SETOR',
        registrado_em: s.registrado_em,
      })),
    })),
    // Recontagem por edição: cada correção de quantidade, da mais recente.
    ajustes: ajustes.map((a) => ({
      id: String(a.id),
      quantidade_anterior: a.quantidade_anterior,
      quantidade_nova: a.quantidade_nova,
      motivo: a.motivo ?? null,
      usuario_nome: a.usuario_nome,
      created_at: a.created_at,
      // Onde a recontagem encontrou o produto, com a quantidade de cada setor (vazio nos ajustes antigos).
      setores: (a.setores ?? []).map((s) => ({
        id: String(s.id), nome: s.nome, linha: s.linha ?? null, rack: s.rack ?? null, tipo: s.tipo ?? 'SETOR',
        quantidade: String(s.quantidade),
      })),
    })),
  });
}

/** GET /divergencias/setores — os setores contados na contagem normal (onde a recontagem pode achar o produto). */
export async function setoresContados(req, res) {
  const { id } = dadosValidados(req, 'params');
  await auditoriaService.obter(id, req.principal, { comDetalhes: false });
  // `?produto_id=`: cada setor traz o que esse produto teve nele (`bipado` e `recontado`).
  const produtoId = /^\d+$/.test(String(req.query.produto_id ?? '')) ? String(req.query.produto_id) : null;
  const setores = await resultadoRepo.setoresContados(id, { produtoId });
  res.json({
    data: setores.map((s) => ({
      id: String(s.id), codigo: s.codigo, nome: s.nome, linha: s.linha ?? null, rack: s.rack ?? null, tipo: s.tipo ?? 'SETOR',
      bipado: String(s.bipado),
      recontado: s.recontado === null || s.recontado === undefined ? null : String(s.recontado),
    })),
  });
}

export async function indicadores(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(await resultadoService.indicadores(id, req.principal));
}

// --- ações ------------------------------------------------------------------

/** PUT /itens/:produtoId/quantidade — recontagem por edição. */
export async function ajustarQuantidade(req, res) {
  const { id, produtoId } = dadosValidados(req, 'params');
  const item = await resultadoService.ajustarQuantidade(
    id, produtoId,
    { setores: req.body.setores, quantidade: req.body.quantidade, motivo: req.body.motivo },
    autorDe(req), req.principal,
  );
  res.json({ item: serializarItemResultado(item) });
}

/** GET /mapeamento — saldo, bipado, divergência e quem bipou onde, por SKU (auditoria finalizada). */
export async function obterMapeamento(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(await mapeamentoService.obter(id, req.principal));
}

/** GET /mapeamento.xlsx — a planilha de gerenciamento da auditoria finalizada. */
export async function baixarMapeamento(req, res) {
  const { id } = dadosValidados(req, 'params');
  const { nomeArquivo, buffer } = await mapeamentoService.gerarPlanilha(id, autorDe(req), req.principal);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${nomeArquivo}"`);
  res.send(buffer);
}

/** GET /lancamento.csv — a planilha de lançamento (loja;SKU;quantidade bipada) para o ERP externo. */
export async function baixarLancamento(req, res) {
  const { id } = dadosValidados(req, 'params');
  const { nomeArquivo, conteudo } = await lancamentoService.gerarCsv(id, autorDe(req), req.principal);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${nomeArquivo}"`);
  res.send(conteudo);
}

export async function recalcular(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(await resultadoService.recalcular(id, autorDe(req), req.principal));
}

export async function previaRecontagem(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(await recontagemService.previa(id, {}, req.principal));
}

export async function gerarRecontagem(req, res) {
  const { id } = dadosValidados(req, 'params');
  const resultado = await recontagemService.gerar(id, req.body, autorDe(req), req.principal);

  res.status(201).json({
    contagem: serializarContagemResumida(resultado.contagem),
    itens: resultado.itens,
    auditoria: serializarAuditoriaPara(req.principal, resultado.auditoria),
  });
}

export async function analisar(req, res) {
  const { id } = dadosValidados(req, 'params');
  const auditoria = await cicloVidaService.analisar(id, autorDe(req), req.principal);
  res.json(serializarAuditoriaPara(req.principal, auditoria));
}

// --- movimentações ----------------------------------------------------------

export async function listarMovimentacoes(req, res) {
  const { id } = dadosValidados(req, 'params');
  const filtros = dadosValidados(req, 'query');

  const [linhas, resumo] = await Promise.all([
    movimentacaoService.listar(id, req.principal, {
      produtoId: filtros.produto_id,
      apenasConsideradas: filtros.apenas_consideradas,
    }),
    movimentacaoRepo.resumo(id),
  ]);

  res.json({ data: linhas.map(serializarMovimentacao), resumo });
}

export async function registrarMovimentacao(req, res) {
  const { id } = dadosValidados(req, 'params');
  const movimentacao = await movimentacaoService.registrar(
    id, req.body, autorDe(req), req.principal,
  );
  res.status(201).json(serializarMovimentacao(movimentacao));
}

export async function considerarMovimentacao(req, res) {
  const { id, movimentacaoId } = dadosValidados(req, 'params');
  const movimentacao = await movimentacaoService.alternarConsiderada(
    id, movimentacaoId, req.body.considerada, autorDe(req), req.principal,
  );
  res.json(serializarMovimentacao(movimentacao));
}

export default {
  listarResultado,
  listarDivergencias,
  exportarDivergenciasPdf,
  resumoDivergencias,
  obterItem,
  indicadores,
  recalcular,
  ajustarQuantidade,
  setoresContados,
  obterMapeamento,
  baixarMapeamento,
  baixarLancamento,
  gerarRecontagem,
  previaRecontagem,
  analisar,
  listarMovimentacoes,
  registrarMovimentacao,
  considerarMovimentacao,
};
