import ExcelJS from 'exceljs';

import { ACAO_LOG } from '../../config/constants.js';
import { NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import lojaRepo from '../../repositories/loja.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import resultadoRepo from '../../repositories/resultado.repository.js';
import scanRepo from '../../repositories/scan.repository.js';
import auditoriaService from '../auditoria/auditoriaService.js';
import { eanDoCodigoDeProduto, skuCodeDoEan } from '../../utils/codigoBarras.js';
import { skuDoEan } from '../../utils/prefixosEan.js';

/**
 * Mapeamento da auditoria: por SKU, o saldo importado, quanto foi bipado, a
 * divergência e — em cada setor — quem bipou quanto. Pedido do usuário em
 * 03/11/2026 (planilha sku/auditor/coluna/linha) e ampliado em 06/11/2026 para
 * a planilha de gerenciamento: total da auditoria no topo e, por SKU, saldo,
 * total e divergência.
 *
 * A divergência NÃO é recalculada aqui: é a do resultado apurado
 * (`quantidade_final − quantidade_teorica_ajustada`), a mesma da tela de
 * divergências. Bipado menos saldo importado só coincide com ela quando não há
 * movimentação nem edição de quantidade; quando não coincide, a coluna
 * "Observação" diz por quê, em vez de a planilha discordar da tela.
 *
 * Os dados são lidos na hora, e não guardados em arquivo. Sai a partir do fim da
 * contagem (16/11/2026): é quando o resultado existe, e o mapeamento é o mapa de
 * onde estão as divergências para a equipe ir atrás delas na recontagem. Até a
 * auditoria ser FINALIZADA ele é parcial e acompanha cada edição ou nova leitura
 * (a tela se atualiza); depois de FINALIZADA as leituras e os setores ficam
 * imutáveis (RN-32), então gerar hoje ou daqui a um ano dá o mesmo resultado.
 * Durante a contagem não sai: ainda não há resultado apurado.
 */

/** Do fim da contagem em diante: o resultado já existe (RN-31). */
const STATUS_COM_MAPEAMENTO = new Set([
  'CONTAGEM_FINALIZADA', 'EM_RECONTAGEM', 'EM_ANALISE',
  'AGUARDANDO_JUSTIFICATIVA', 'AGUARDANDO_APROVACAO', 'FINALIZADA',
]);

const arredondar = (n) => Math.round(n * 10_000) / 10_000;
const formatar = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const porSku = (a, b) => a.sku.localeCompare(b.sku, 'pt-BR', { numeric: true });

/** Por que a divergência pode não ser "bipado − saldo importado"; vazio no caso comum. */
function observacaoDoItem(r, bipado) {
  const partes = [];
  const snapshot = Number(r.quantidade_snapshot);
  const teorico = Number(r.quantidade_teorica_ajustada);
  if (teorico !== snapshot) {
    partes.push(`Saldo ajustado por movimentações para ${formatar(teorico)}`);
  }
  if (r.quantidade_ajustada !== null) {
    // Os setores onde a recontagem achou o produto, com a quantidade de cada um.
    const onde = r.recontagem_setores?.length
      ? ` (encontrado em ${r.recontagem_setores.map((s) => `${rotuloDoSetor({
        coluna: s.nome, linha: s.linha, rack: s.rack, tipo: s.tipo,
      }, true)}: ${formatar(Number(s.quantidade))}`).join(' + ')})`
      : '';
    partes.push(`Quantidade editada para ${formatar(Number(r.quantidade_ajustada))}${onde}`);
  } else if (Number(r.quantidade_final) !== bipado) {
    partes.push(`Quantidade final considerada: ${formatar(Number(r.quantidade_final))}`);
  }
  return partes.length ? partes.join('. ') : null;
}

/**
 * Junta no mesmo bloco o SKU e o produto cujo código é o EAN desse SKU
 * (18/11/2026). O catálogo importado com o EAN na coluna de código criou, para o
 * mesmo item físico, um produto "7891033880775" ao lado do SKU "88077": o saldo
 * ficava num e a bipagem do código de barras no outro, e a planilha mostrava uma
 * falta e uma sobra que são a mesma coisa.
 *
 * O SKU embutido no EAN sai do prefixo da loja ou, sem ele, dos 5 dígitos de
 * referência (a mesma regra da importação). Só junta quando os dois estão nesta
 * auditoria. O bloco fica com o SKU, mostra "88077 · EAN 7891033880775" e soma
 * saldo, bipado e divergência; as leituras dos dois aparecem juntas.
 */
export function juntarRelacionados(itens, prefixosEan = []) {
  const porSkuCodigo = new Map(itens.map((i) => [i.sku, i]));
  const absorvidos = new Set();

  for (const item of itens) {
    const ean = eanDoCodigoDeProduto(item.sku);
    if (!ean) continue;
    const skuCode = skuDoEan(ean, prefixosEan) ?? skuCodeDoEan(ean);
    const alvo = skuCode ? porSkuCodigo.get(skuCode) : null;
    if (!alvo || alvo === item || absorvidos.has(alvo)) continue;

    alvo.eans_relacionados = [...(alvo.eans_relacionados ?? []), ean];
    alvo.produtos_relacionados = [...(alvo.produtos_relacionados ?? []), item.produto_id];
    alvo.saldo_importado = arredondar(alvo.saldo_importado + item.saldo_importado);
    alvo.total_bipado = arredondar(alvo.total_bipado + item.total_bipado);
    alvo.divergencia = arredondar(alvo.divergencia + item.divergencia);
    alvo.quantidade_final = arredondar((alvo.quantidade_final ?? 0) + (item.quantidade_final ?? 0));
    alvo.leituras = [...alvo.leituras, ...item.leituras];
    const nota = `Inclui o produto ${ean}, cadastrado à parte com o EAN como código`
      + ` (saldo ${formatar(item.saldo_importado)}, bipado ${formatar(item.total_bipado)})`;
    alvo.observacao = [alvo.observacao, item.observacao && `EAN: ${item.observacao}`, nota]
      .filter(Boolean).join('. ');
    absorvidos.add(item);
  }

  return itens
    .filter((i) => !absorvidos.has(i))
    .map((i) => (i.eans_relacionados?.length
      ? { ...i, sku_code: i.sku, sku: `${i.sku} · EAN ${i.eans_relacionados.join(', ')}` }
      : i));
}

async function carregarAuditoriaApurada(auditoriaId, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  if (!STATUS_COM_MAPEAMENTO.has(auditoria.status)) {
    throw new RegraNegocioError(
      'MAPEAMENTO_SEM_APURACAO',
      'O mapeamento fica disponível quando a contagem for encerrada.',
      { status: auditoria.status },
    );
  }
  return auditoria;
}

/**
 * Os dados do mapeamento, já no formato da API: totais da auditoria e um item
 * por SKU auditado (inclusive o que ninguém bipou), cada um com as leituras
 * por pessoa e setor.
 */
export async function obter(auditoriaId, principal) {
  const auditoria = await carregarAuditoriaApurada(auditoriaId, principal);

  const [resultados, leituras] = await Promise.all([
    resultadoRepo.itensParaMapeamento(auditoriaId),
    scanRepo.mapeamentoDaAuditoria(auditoriaId),
  ]);

  const leiturasPorProduto = new Map();
  for (const l of leituras) {
    const chave = String(l.produto_id);
    if (!leiturasPorProduto.has(chave)) leiturasPorProduto.set(chave, []);
    leiturasPorProduto.get(chave).push({
      usuario_id: String(l.usuario_id),
      auditor: l.auditor,
      area_id: String(l.area_id),
      tipo: l.tipo ?? 'SETOR',
      rack: l.rack ?? null,
      coluna: l.coluna,
      linha: l.linha ?? null,
      unidades: Number(l.unidades),
    });
  }

  const totais = {
    saldo_importado: 0, total_bipado: 0, faltas: 0, sobras: 0,
    skus_no_saldo: 0, skus_bipados: 0, skus_com_falta: 0, skus_com_sobra: 0,
  };

  const separados = resultados.map((r) => {
    const dele = leiturasPorProduto.get(String(r.produto_id)) ?? [];
    const bipado = arredondar(dele.reduce((t, l) => t + l.unidades, 0));
    return {
      produto_id: String(r.produto_id),
      sku: r.sku,
      descricao: r.descricao,
      saldo_importado: Number(r.quantidade_snapshot),
      // Quantidade editada (recontagem): é ela que vale, e a divergência já parte dela. Sem
      // edição, segue o que foi bipado. O que cada pessoa bipou por setor fica nas leituras.
      total_bipado: r.quantidade_ajustada !== null ? arredondar(Number(r.quantidade_final)) : bipado,
      quantidade_final: Number(r.quantidade_final),
      divergencia: Number(r.divergencia_quantidade),
      observacao: observacaoDoItem(r, bipado),
      leituras: dele,
    };
  });

  const prefixosEan = await lojaRepo.prefixosEan(auditoria.loja_id);
  const itens = juntarRelacionados(separados, prefixosEan).map((item) => {
    // A consulta já vem na ordem dos setores; o sort é estável, então dentro
    // de cada pessoa a ordem dos setores se mantém.
    item.leituras.sort((a, b) => a.auditor.localeCompare(b.auditor, 'pt-BR'));
    const { saldo_importado: saldo, total_bipado: bipado, divergencia } = item;

    totais.saldo_importado += saldo;
    totais.total_bipado += bipado;
    if (saldo > 0) totais.skus_no_saldo += 1;
    if (bipado > 0) totais.skus_bipados += 1;
    if (divergencia < 0) { totais.faltas += divergencia; totais.skus_com_falta += 1; }
    if (divergencia > 0) { totais.sobras += divergencia; totais.skus_com_sobra += 1; }
    return item;
  }).sort(porSku);

  for (const chave of ['saldo_importado', 'total_bipado', 'faltas', 'sobras']) {
    totais[chave] = arredondar(totais[chave]);
  }

  return {
    auditoria: {
      id: String(auditoria.id),
      numero: auditoria.numero,
      setores_livres: Boolean(auditoria.setores_livres),
      status: auditoria.status,
      // Antes de FINALIZADA os números ainda mudam com a recontagem.
      parcial: auditoria.status !== 'FINALIZADA',
      finalizada_em: auditoria.finalizada_em ?? null,
      loja: { codigo_loja: auditoria.codigo_loja, nome_loja: auditoria.nome_loja },
    },
    totais,
    itens,
  };
}

/**
 * O nome do setor como foi digitado (24/11/2026: rack, coluna e linha viraram um campo só);
 * "Caixa X" na caixa. Setor antigo com linha ou rack ainda separados (a migration 060 os junta
 * no nome) sai com eles anexados, para a planilha não perder informação.
 */
export function rotuloDoSetor({ coluna, linha, rack, tipo }) {
  if (tipo === 'CAIXA') return `Caixa ${coluna}`;
  const rotulo = `${rack ? `Rack ${rack} · ` : ''}${coluna}`;
  return linha ? `${rotulo} · Linha ${linha}` : rotulo;
}

const AZUL_MARCA = 'FF1B2B4B';
const AZUL_CLARO = 'FFDDE6FA';
const VERMELHO = 'FFB3261E';
const AMBAR = 'FF9A6700';
const CINZA = 'FF6B7280';

const preencher = (celula, argb) => {
  celula.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } };
};

/** Inteiro sem casas; fracionário (kg, por exemplo) com as casas que tiver. */
const formatoNumero = (valor, { sinal = false } = {}) => {
  const casas = Number.isInteger(valor) ? '#,##0' : '#,##0.0###';
  return sinal ? `+${casas};-${casas};0` : casas;
};

function dataBr(valor) {
  if (!valor) return '';
  return new Date(valor).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

/**
 * A planilha de gerenciamento. Quatro linhas fixas no topo (total da auditoria
 * e cabeçalho); depois, um bloco por SKU com saldo, bipado e divergência, e
 * dentro dele cada auditor e, sob ele, a quantidade bipada em cada setor. As
 * linhas são agrupáveis no Excel (SKU → auditor → setor).
 */
export function montarPlanilha({ auditoria, totais, itens }) {
  const livres = auditoria.setores_livres;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'StockLens';
  wb.created = new Date();
  const aba = wb.addWorksheet('Gerenciamento', { views: [{ state: 'frozen', ySplit: 4 }] });
  aba.properties.outlineProperties = { summaryBelow: false };
  [34, 40, 17, 15, 20, 52].forEach((largura, i) => { aba.getColumn(i + 1).width = largura; });

  // --- topo: total da auditoria (linhas 1 e 2) -------------------------------
  const rotulos = aba.addRow([
    'TOTAL DA AUDITORIA', '', 'Saldo importado', 'Total bipado',
    `Faltas (${totais.skus_com_falta} SKUs)`, `Sobras (${totais.skus_com_sobra} SKUs)`,
  ]);
  const valores = aba.addRow([
    `${auditoria.numero} · ${auditoria.loja.nome_loja} (${auditoria.loja.codigo_loja})`,
    auditoria.parcial
      ? `PARCIAL — em andamento, gerada em ${dataBr(new Date())}`
      : `finalizada em ${dataBr(auditoria.finalizada_em)}`,
    totais.saldo_importado, totais.total_bipado, totais.faltas, totais.sobras,
  ]);
  for (const linha of [rotulos, valores]) for (let c = 1; c <= 6; c += 1) preencher(linha.getCell(c), AZUL_CLARO);
  rotulos.font = { bold: true, size: 9, color: { argb: AZUL_MARCA } };
  valores.font = { bold: true, size: 13 };
  valores.height = 22;
  for (const c of [3, 4, 5]) {
    rotulos.getCell(c).alignment = { horizontal: 'right' };
    valores.getCell(c).alignment = { horizontal: 'right', vertical: 'middle' };
  }
  rotulos.getCell(6).alignment = { indent: 1 };
  valores.getCell(6).alignment = { indent: 1, vertical: 'middle' };
  valores.getCell(1).alignment = { vertical: 'middle' };
  valores.getCell(2).alignment = { vertical: 'middle' };
  valores.getCell(2).font = { size: 10, color: { argb: CINZA } };
  valores.getCell(3).numFmt = formatoNumero(totais.saldo_importado);
  valores.getCell(4).numFmt = formatoNumero(totais.total_bipado);
  valores.getCell(5).numFmt = formatoNumero(totais.faltas, { sinal: true });
  valores.getCell(6).numFmt = formatoNumero(totais.sobras, { sinal: true });
  valores.getCell(5).font = { bold: true, size: 13, color: { argb: VERMELHO } };
  valores.getCell(6).font = { bold: true, size: 13, color: { argb: AMBAR } };
  aba.addRow([]);

  // --- cabeçalho da tabela (linha 4) -----------------------------------------
  const cabecalho = aba.addRow([
    'SKU / auditor / setor', 'Descrição', 'Saldo importado', 'Total bipado', 'Divergência', 'Observação',
  ]);
  for (let c = 1; c <= 6; c += 1) {
    cabecalho.getCell(c).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    preencher(cabecalho.getCell(c), AZUL_MARCA);
    if (c >= 3 && c <= 5) cabecalho.getCell(c).alignment = { horizontal: 'right' };
  }

  // --- um bloco por SKU -------------------------------------------------------
  for (const item of itens) {
    const foraDoSaldo = item.saldo_importado === 0;
    const linhaSku = aba.addRow([
      item.sku,
      item.descricao + (foraDoSaldo ? '  (fora do saldo)' : ''),
      item.saldo_importado, item.total_bipado, item.divergencia, item.observacao ?? '',
    ]);
    linhaSku.font = { bold: true };
    for (let c = 1; c <= 6; c += 1) preencher(linhaSku.getCell(c), AZUL_CLARO);
    // Texto de propósito: SKU com zero à esquerda não pode virar número.
    linhaSku.getCell(1).numFmt = '@';
    linhaSku.getCell(3).numFmt = formatoNumero(item.saldo_importado);
    linhaSku.getCell(4).numFmt = formatoNumero(item.total_bipado);
    linhaSku.getCell(5).numFmt = formatoNumero(item.divergencia, { sinal: true });
    linhaSku.getCell(6).font = { size: 10, color: { argb: CINZA } };
    if (item.divergencia < 0) linhaSku.getCell(5).font = { bold: true, color: { argb: VERMELHO } };
    if (item.divergencia > 0) linhaSku.getCell(5).font = { bold: true, color: { argb: AMBAR } };

    if (!item.leituras.length) {
      const semBipe = aba.addRow(['ninguém bipou este SKU']);
      semBipe.outlineLevel = 1;
      semBipe.getCell(1).alignment = { indent: 2 };
      semBipe.font = { italic: true, color: { argb: CINZA } };
      continue;
    }

    const porPessoa = new Map();
    for (const l of item.leituras) {
      if (!porPessoa.has(l.usuario_id)) porPessoa.set(l.usuario_id, []);
      porPessoa.get(l.usuario_id).push(l);
    }
    for (const dele of porPessoa.values()) {
      const total = arredondar(dele.reduce((t, l) => t + l.unidades, 0));
      const linhaAuditor = aba.addRow([dele[0].auditor, '', '', total]);
      linhaAuditor.outlineLevel = 1;
      linhaAuditor.font = { bold: true };
      linhaAuditor.getCell(1).alignment = { indent: 2 };
      linhaAuditor.getCell(4).numFmt = formatoNumero(total);
      for (const l of dele) {
        const linhaSetor = aba.addRow([rotuloDoSetor(l, livres), '', '', l.unidades]);
        linhaSetor.outlineLevel = 2;
        linhaSetor.getCell(1).alignment = { indent: 4 };
        linhaSetor.getCell(4).numFmt = formatoNumero(l.unidades);
      }
    }
  }

  return wb;
}

export async function gerarPlanilha(auditoriaId, autor, principal) {
  const dados = await obter(auditoriaId, principal);
  const wb = montarPlanilha(dados);

  await auditLogRepo.registrar({
    usuarioId: autor.id,
    usuarioNome: autor.nome,
    acao: ACAO_LOG.EXPORTAR,
    entidade: 'auditorias',
    entidadeId: auditoriaId,
    auditoriaId,
    contexto: { relatorio: 'mapeamento', formato: 'xlsx', linhas: dados.itens.length },
    ip: autor.ip,
    userAgent: autor.userAgent,
  });

  return {
    nomeArquivo: `mapeamento-${dados.auditoria.numero}${dados.auditoria.parcial ? '-parcial' : ''}.xlsx`,
    buffer: Buffer.from(await wb.xlsx.writeBuffer()),
  };
}

export default { obter, gerarPlanilha, montarPlanilha, rotuloDoSetor, juntarRelacionados };
