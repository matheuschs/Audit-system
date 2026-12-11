import PDFDocument from 'pdfkit';
import { digitoVerificadorValido } from '../../../utils/codigoBarras.js';

/**
 * Relatório em PDF com identidade visual (Fase 8+, seção 39) — a peça que a
 * exportação em XLSX (Fase 6) deixou de propósito para depois.
 *
 * `pdfkit` é de baixo nível: não tem tabela pronta, texto flui mas não pagina
 * sozinho quando a gente desenha linha por linha com coordenadas explícitas.
 * `tabela()` abaixo é o hand-roll disso — largura fixa por coluna, texto
 * truncado com reticências (sem quebra de linha dinâmica: manter a altura de
 * linha previsível é o que torna a paginação manual tratável), cabeçalho
 * redesenhado a cada página nova.
 *
 * As cores vêm de `frontend/src/styles/tokens.css` — a mesma identidade do
 * sistema, não uma paleta inventada só para o PDF.
 */

/**
 * Margem inferior ZERO de propósito. O pdfkit abre uma página nova sozinho quando um texto cai
 * dentro da margem de baixo, e este módulo escreve ali (rodapé, última linha da tabela): cada
 * ocorrência virava uma página em branco, só com o rodapé. A quebra de página é feita à mão por
 * `garantirEspaco`, que deixa `RODAPE_MARGEM` livre embaixo.
 */
function novoDocumento() {
  return new PDFDocument({
    size: 'A4', margins: { top: 50, left: 50, right: 50, bottom: 0 }, bufferPages: true, autoFirstPage: false,
  });
}

const CORES = Object.freeze({
  azulEscuro: '#1B2B4B',
  azul: '#2F5FCB',
  azulClaro: '#DDE6FA',
  texto: '#131C33',
  textoSuave: '#6f6c64',
  linha: '#E2E8F0',
  fundoAlternado: '#F8FAFC',
  branco: '#FFFFFF',
  falta: '#c0392b',
  sobra: '#d99a2b',
  conforme: '#2e7d54',
});

const MOEDA = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const NUMERO = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
const DATA_HORA = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

function moeda(v) {
  const n = Number(v);
  return Number.isFinite(n) ? MOEDA.format(n) : '—';
}
function numero(v) {
  if (v === null || v === undefined) return '—';
  const n = Number(v);
  return Number.isFinite(n) ? NUMERO.format(n) : '—';
}
function dataHora(v) {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : DATA_HORA.format(d);
}

/** Corta o texto para caber na largura, sem quebrar linha — mantém a altura de linha previsível. */
function truncar(doc, texto, largura) {
  const s = String(texto ?? '');
  if (doc.widthOfString(s) <= largura) return s;
  let corte = s;
  while (corte.length > 1 && doc.widthOfString(`${corte}…`) > largura) {
    corte = corte.slice(0, -1);
  }
  return `${corte}…`;
}

const ALTURA_LINHA = 20;
const ALTURA_CABECALHO_BANDA = 90;
const RODAPE_MARGEM = 40;

function novaPaginaComBanda(doc, contexto) {
  doc.addPage();
  desenharBanda(doc, contexto);
}

/** A faixa azul do topo — aparece em toda página, não só na primeira. */
function desenharBanda(doc, { titulo, subtitulo }) {
  const largura = doc.page.width;
  doc.rect(0, 0, largura, 64).fill(CORES.azulEscuro);
  doc.fillColor(CORES.branco).font('Helvetica-Bold').fontSize(16)
    .text('StockLens', 50, 18, { lineBreak: false });
  doc.font('Helvetica').fontSize(9)
    .text('StockLens — auditoria física de estoque', 50, 40, { lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(11)
    .text(titulo, 50, 18, { width: largura - 100, align: 'right', lineBreak: false });
  if (subtitulo) {
    doc.font('Helvetica').fontSize(9)
      .text(subtitulo, 50, 36, { width: largura - 100, align: 'right', lineBreak: false });
  }
  doc.y = ALTURA_CABECALHO_BANDA;
  doc.fillColor(CORES.texto);
}

/** @returns {boolean} true se a página virou (o chamador pode precisar redesenhar algo próprio). */
function garantirEspaco(doc, contexto, alturaNecessaria) {
  const limite = doc.page.height - RODAPE_MARGEM;
  if (doc.y + alturaNecessaria > limite) {
    novaPaginaComBanda(doc, contexto);
    return true;
  }
  return false;
}

function tituloSecao(doc, contexto, texto) {
  // Título + cabeçalho da tabela + 2 linhas: um título não pode ficar sozinho no pé da página.
  garantirEspaco(doc, contexto, 100);
  // x e largura explícitos: depois de uma tabela o cursor fica na última coluna e o título quebrava ali.
  doc.font('Helvetica-Bold').fontSize(13).fillColor(CORES.azulEscuro)
    .text(texto, 50, doc.y, { width: doc.page.width - 100, lineBreak: true });
  doc.moveDown(0.3);
  doc.strokeColor(CORES.azul).lineWidth(1.5)
    .moveTo(50, doc.y).lineTo(doc.page.width - 50, doc.y).stroke();
  doc.moveDown(0.6);
  doc.fillColor(CORES.texto);
}

/** Resumo em duas colunas (campo/valor) — para o cabeçalho de indicadores. */
function tabelaResumo(doc, contexto, linhas) {
  for (const [campo, valor] of linhas) {
    garantirEspaco(doc, contexto, ALTURA_LINHA);
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(CORES.textoSuave)
      .text(campo, 50, y, { width: 200, lineBreak: false });
    doc.font('Helvetica').fontSize(9.5).fillColor(CORES.texto)
      .text(String(valor ?? '—'), 260, y, { width: doc.page.width - 310, lineBreak: false });
    doc.y = y + ALTURA_LINHA;
  }
  doc.moveDown(0.8);
}

/**
 * Tabela genérica com largura de coluna fixa, cabeçalho repetido a cada
 * página. `colunas`: [{ rotulo, largura, alinhamento?, cor?(linha) }].
 * `extrator`: (linha) => valores na mesma ordem de `colunas`.
 */
function tabela(doc, contexto, { colunas, linhas, extrator, corLinha }) {
  const x0 = 50;
  const larguraTotal = colunas.reduce((acc, c) => acc + c.largura, 0);

  function cabecalhoColunas() {
    garantirEspaco(doc, contexto, ALTURA_LINHA + 4);
    const y = doc.y;
    doc.rect(x0, y, larguraTotal, ALTURA_LINHA).fill(CORES.azulClaro);
    let x = x0;
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(CORES.azulEscuro);
    for (const col of colunas) {
      doc.text(col.rotulo, x + 4, y + 5, { width: col.largura - 8, align: col.alinhamento ?? 'left', lineBreak: false });
      x += col.largura;
    }
    doc.y = y + ALTURA_LINHA;
    doc.fillColor(CORES.texto);
  }

  cabecalhoColunas();

  linhas.forEach((linha, indice) => {
    const virouPagina = garantirEspaco(doc, contexto, ALTURA_LINHA);
    // Se a checagem de espaço virou a página, o cabeçalho da tabela precisa
    // acompanhar — senão a página nova começa sem contexto nenhum de qual
    // coluna é qual.
    if (virouPagina) cabecalhoColunas();

    const y = doc.y;
    if (indice % 2 === 1) doc.rect(x0, y, larguraTotal, ALTURA_LINHA).fill(CORES.fundoAlternado);

    const valores = extrator(linha);
    let x = x0;
    doc.font('Helvetica').fontSize(8.5);
    colunas.forEach((col, i) => {
      const cor = corLinha ? corLinha(linha, i) : CORES.texto;
      doc.fillColor(cor ?? CORES.texto)
        .text(truncar(doc, valores[i], col.largura - 8), x + 4, y + 5, {
          width: col.largura - 8, align: col.alinhamento ?? 'left', lineBreak: false,
        });
      x += col.largura;
    });
    doc.y = y + ALTURA_LINHA;
  });
  doc.fillColor(CORES.texto);
  doc.moveDown(0.8);
}

/** Numeração e data de geração — desenhados por último, depois que o total de páginas é conhecido. */
function desenharRodapes(doc) {
  const paginas = doc.bufferedPageRange();
  const geradoEm = DATA_HORA.format(new Date());
  for (let i = 0; i < paginas.count; i += 1) {
    doc.switchToPage(paginas.start + i);
    const y = doc.page.height - 30;
    doc.font('Helvetica').fontSize(8).fillColor(CORES.textoSuave)
      .text(`Gerado em ${geradoEm} · StockLens`, 50, y, { lineBreak: false })
      .text(`Página ${i + 1} de ${paginas.count}`, doc.page.width - 150, y, {
        width: 100, align: 'right', lineBreak: false,
      });
  }
}

function coletarBuffer(doc) {
  return new Promise((resolve, reject) => {
    const partes = [];
    doc.on('data', (c) => partes.push(c));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);
  });
}

const CLASSIFICACAO_COR = {
  FALTA: CORES.falta,
  NAO_LOCALIZADO: CORES.falta,
  SOBRA: CORES.sobra,
  CONFORME: CORES.conforme,
  CONFORME_APOS_RECONTAGEM: CORES.conforme,
};

/** Relatório final de UMA auditoria — cabeçalho, resumo, itens, justificativas, aprovações. */
export async function relatorioAuditoriaPdf(relatorio) {
  const doc = novoDocumento();
  const promessa = coletarBuffer(doc);

  const a = relatorio.auditoria;
  const contexto = {
    titulo: `Relatório de auditoria — ${a.numero}`,
    subtitulo: `${a.loja.codigo_loja} — ${a.loja.nome_loja}`,
  };
  novaPaginaComBanda(doc, contexto);

  tituloSecao(doc, contexto, 'Resumo');
  const i = relatorio.indicadores;
  tabelaResumo(doc, contexto, [
    ['Auditoria', a.numero],
    ['Loja', `${a.loja.codigo_loja} — ${a.loja.nome_loja}`],
    ['Status', relatorio.provisorio ? `${a.status} (provisório — ainda não finalizada)` : a.status],
    ['Total de SKUs', numero(i.total_skus)],
    ['SKUs divergentes', numero(i.skus_divergentes)],
    ['Acuracidade (unidades)', i.acuracidade_sku === null || i.acuracidade_sku === undefined ? '—' : `${numero(i.acuracidade_sku)}%`],
    ['Acuracidade financeira', i.acuracidade_financeira_custo === null || i.acuracidade_financeira_custo === undefined
      ? '—' : `${numero(i.acuracidade_financeira_custo)}%`],
    ['Divergência líquida (custo)', moeda(i.divergencia_liquida_custo)],
    ['Divergência absoluta (custo)', moeda(i.divergencia_absoluta_custo)],
  ]);

  tituloSecao(doc, contexto, `Itens apurados (${relatorio.itens.length})`);
  tabela(doc, contexto, {
    colunas: [
      { rotulo: 'Código', largura: 65 },
      { rotulo: 'Descrição', largura: 145 },
      { rotulo: 'Teórico', largura: 55, alinhamento: 'right' },
      { rotulo: 'Contado', largura: 55, alinhamento: 'right' },
      { rotulo: 'Diferença', largura: 55, alinhamento: 'right' },
      { rotulo: 'Impacto (R$)', largura: 70, alinhamento: 'right' },
      { rotulo: 'Classificação', largura: 90 },
    ],
    linhas: relatorio.itens,
    extrator: (item) => [
      item.produto.codigo_produto,
      item.produto.descricao,
      numero(item.teorico.quantidade_teorica_ajustada),
      numero(item.contagens.final),
      numero(item.divergencia.quantidade),
      moeda(item.divergencia.valor_custo),
      item.classificacao,
    ],
    corLinha: (item, indiceColuna) => (indiceColuna === 6 ? CLASSIFICACAO_COR[item.classificacao] : null),
  });

  if (relatorio.justificativas.length) {
    const produtoPorItem = new Map(relatorio.itens.map((item) => [item.id, item.produto]));
    tituloSecao(doc, contexto, `Justificativas (${relatorio.justificativas.length})`);
    tabela(doc, contexto, {
      colunas: [
        { rotulo: 'Produto', largura: 130 },
        { rotulo: 'Motivo', largura: 100 },
        { rotulo: 'Observação', largura: 150 },
        { rotulo: 'Status', largura: 70 },
        { rotulo: 'Autor', largura: 85 },
      ],
      linhas: relatorio.justificativas,
      extrator: (j) => [
        produtoPorItem.get(j.item_resultado_id)?.descricao ?? '—',
        j.motivo?.nome ?? '—',
        j.observacao ?? '—',
        j.status,
        j.usuario?.nome ?? '—',
      ],
    });
  }

  if (relatorio.aprovacoes.length) {
    tituloSecao(doc, contexto, `Aprovações (${relatorio.aprovacoes.length})`);
    tabela(doc, contexto, {
      colunas: [
        { rotulo: 'Etapa', largura: 90 },
        { rotulo: 'Decisão', largura: 90 },
        { rotulo: 'Responsável', largura: 130 },
        { rotulo: 'Decidida em', largura: 110 },
        { rotulo: 'Observação', largura: 115 },
      ],
      linhas: relatorio.aprovacoes,
      extrator: (ap) => [
        ap.etapa, ap.decisao, ap.usuario?.nome ?? '—', dataHora(ap.decidida_em), ap.observacao ?? '—',
      ],
    });
  }

  desenharRodapes(doc);
  doc.end();
  return promessa;
}

/** Exportação em rede — divergências confirmadas de várias auditorias/lojas, uma tabela só. */
export async function divergenciasPdf(linhas, { filtroDescricao } = {}) {
  const doc = novoDocumento();
  const promessa = coletarBuffer(doc);

  const contexto = { titulo: 'Divergências confirmadas — rede', subtitulo: filtroDescricao ?? null };
  novaPaginaComBanda(doc, contexto);

  tituloSecao(doc, contexto, `${linhas.length} divergência(s) confirmada(s)`);
  tabela(doc, contexto, {
    colunas: [
      { rotulo: 'Loja', largura: 95 },
      { rotulo: 'Auditoria', largura: 60 },
      { rotulo: 'Produto', largura: 150 },
      { rotulo: 'Classificação', largura: 75 },
      { rotulo: 'Valor (R$)', largura: 70, alinhamento: 'right' },
      { rotulo: 'Finalizada em', largura: 75 },
    ],
    linhas,
    extrator: (l) => [
      `${l.codigo_loja} — ${l.nome_loja}`,
      l.auditoria_numero,
      `${l.codigo_produto} — ${l.produto_descricao}`,
      l.classificacao,
      moeda(l.valor_divergencia_custo),
      dataHora(l.finalizada_em),
    ],
    corLinha: (l, indiceColuna) => (indiceColuna === 3 ? CLASSIFICACAO_COR[l.classificacao] : null),
  });

  desenharRodapes(doc);
  doc.end();
  return promessa;
}

/** SKU de 5 dígitos de dentro de um EAN-13 válido; qualquer outro código volta como veio. */
function codigoCurto(codigo) {
  const limpo = String(codigo ?? '').trim();
  return /^\d{13}$/.test(limpo) && digitoVerificadorValido(limpo) ? limpo.slice(7, 12) : limpo;
}

/**
 * Divergências de UMA auditoria, uma seção por categoria do produto (a categoria sem nome vai por
 * último). Sem valores em dinheiro: só SKU, descrição e quantidades. Dentro da categoria, a
 * maior diferença vem primeiro.
 */
export async function divergenciasPorCategoriaPdf({ auditoria, itens }) {
  const doc = novoDocumento();
  const promessa = coletarBuffer(doc);

  const contexto = {
    titulo: `Divergências por categoria — ${auditoria.numero}`,
    subtitulo: `${auditoria.loja.codigo_loja} — ${auditoria.loja.nome_loja}`,
  };
  novaPaginaComBanda(doc, contexto);

  const SEM = 'Sem categoria';
  const diferenca = (item) => Number(item.divergencia.quantidade) || 0;
  const grupos = new Map();
  for (const item of itens) {
    const nome = item.produto.categoria ?? SEM;
    if (!grupos.has(nome)) grupos.set(nome, []);
    grupos.get(nome).push(item);
  }
  for (const lista of grupos.values()) lista.sort((a, b) => Math.abs(diferenca(b)) - Math.abs(diferenca(a)));
  const nomes = [...grupos.keys()].sort((a, b) => {
    if (a === SEM) return 1;
    if (b === SEM) return -1;
    return a.localeCompare(b, 'pt-BR');
  });

  const emFalta = (lista) => lista.filter((i) => diferenca(i) < 0).length;
  const emSobra = (lista) => lista.filter((i) => diferenca(i) > 0).length;

  tituloSecao(doc, contexto, 'Resumo');
  tabelaResumo(doc, contexto, [
    ['Auditoria', auditoria.numero],
    ['Loja', `${auditoria.loja.codigo_loja} — ${auditoria.loja.nome_loja}`],
    ['Produtos em divergência', numero(itens.length)],
    ['Produtos em falta', numero(emFalta(itens))],
    ['Produtos em sobra', numero(emSobra(itens))],
    ['Categorias', numero(nomes.length)],
  ]);

  if (!itens.length) {
    doc.font('Helvetica').fontSize(10).fillColor(CORES.texto)
      .text('Nenhum produto em divergência nesta auditoria.', 50, doc.y);
  }

  for (const nome of nomes) {
    const lista = grupos.get(nome);
    tituloSecao(doc, contexto, `${nome} — ${lista.length} produto(s): ${emFalta(lista)} em falta, ${emSobra(lista)} em sobra`);
    tabela(doc, contexto, {
      colunas: [
        { rotulo: 'SKU', largura: 60 },
        { rotulo: 'Descrição', largura: 235 },
        { rotulo: 'Saldo', largura: 65, alinhamento: 'right' },
        { rotulo: 'Lido', largura: 65, alinhamento: 'right' },
        { rotulo: 'Diferença', largura: 70, alinhamento: 'right' },
      ],
      linhas: lista,
      extrator: (item) => [
        codigoCurto(item.produto.codigo_produto),
        item.produto.descricao,
        numero(item.teorico.quantidade_teorica_ajustada),
        numero(item.contagens.final),
        numero(item.divergencia.quantidade),
      ],
      corLinha: (item, i) => (i === 4 ? (diferenca(item) < 0 ? CORES.falta : CORES.sobra) : null),
    });
  }

  desenharRodapes(doc);
  doc.end();
  return promessa;
}

/**
 * Histórico de conformidade de uma loja (seção 32-B) — mesmas duas seções do
 * XLSX (`historicoConformidadeXlsx`): evolução anual e recorte por categoria.
 */
export async function historicoConformidadePdf({ loja, anos, categorias }) {
  const doc = novoDocumento();
  const promessa = coletarBuffer(doc);

  const contexto = {
    titulo: 'Histórico de conformidade',
    subtitulo: `${loja.codigo_loja} — ${loja.nome_loja}`,
  };
  novaPaginaComBanda(doc, contexto);

  tituloSecao(doc, contexto, 'Evolução anual');
  tabela(doc, contexto, {
    colunas: [
      { rotulo: 'Ano', largura: 45, alinhamento: 'right' },
      { rotulo: 'Conformidade (unid., %)', largura: 90, alinhamento: 'right' },
      { rotulo: 'Financeira (%)', largura: 80, alinhamento: 'right' },
      { rotulo: 'Auditorias', largura: 65, alinhamento: 'right' },
      { rotulo: 'SKUs auditados', largura: 80, alinhamento: 'right' },
      { rotulo: 'Divergentes', largura: 70, alinhamento: 'right' },
      { rotulo: 'Divergência (R$)', largura: 85, alinhamento: 'right' },
    ],
    linhas: anos,
    extrator: (a) => [
      String(a.ano),
      numero(a.conformidade),
      numero(a.financeira),
      numero(a.auditorias),
      numero(a.total_skus),
      numero(a.divergentes),
      moeda(a.divergencia),
    ],
  });

  if (categorias.length) {
    tituloSecao(doc, contexto, 'Conformidade por categoria');
    tabela(doc, contexto, {
      colunas: [
        { rotulo: 'Categoria', largura: 220 },
        { rotulo: 'Ano', largura: 60, alinhamento: 'right' },
        { rotulo: 'Conformidade (unid., %)', largura: 110, alinhamento: 'right' },
        { rotulo: 'Itens auditados', largura: 105, alinhamento: 'right' },
      ],
      linhas: categorias,
      extrator: (c) => [c.categoria, String(c.ano), numero(c.conformidade), numero(c.total_itens)],
    });
  }

  desenharRodapes(doc);
  doc.end();
  return promessa;
}

export default { relatorioAuditoriaPdf, divergenciasPdf, divergenciasPorCategoriaPdf, historicoConformidadePdf };
