import db, { LOJAS } from './db.js';
import contagemApi from '../api/contagemApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import { PREFIXO_EAN_PADRAO, eanDaSku, skuDoEan } from '../../utils/prefixosEan.js';

/**
 * Catálogo local — o que permite bipar sem rede e ainda ver o nome do produto.
 *
 * Sem ele, o auditor offline enxergaria apenas o número do código de barras
 * na tela. Funcionaria (a leitura vai para a fila de qualquer jeito), mas ele
 * perderia a única conferência visual que tem: "bipei o produto certo?".
 *
 * O download é incremental e protegido por ETag: o segundo auditor a abrir a
 * tela no mesmo dia não baixa nada. E o que fica guardado aqui não tem custo,
 * preço nem saldo — o servidor não envia, justamente porque um arquivo no
 * aparelho é o caminho mais curto para o gabarito vazar (RN-07).
 */

const CHAVE_ETAG = 'catalogo.etag';
const CHAVE_TOTAL = 'catalogo.total';
const CHAVE_ATUALIZADO = 'catalogo.atualizado_em';
const CHAVE_CURSOR = 'catalogo.cursor_parcial';
const CHAVE_PREFIXOS = 'catalogo.prefixos_ean';

// Prefixos de EAN da loja, em memória: o resolvedor roda a cada bip e não pode ir ao
// IndexedDB só para ler uma lista de três itens.
let prefixosEmMemoria = null;

let sincronizando = null;

export async function estado() {
  try {
    const [etag, total, atualizadoEm, guardados] = await Promise.all([
      db.meta(CHAVE_ETAG),
      db.meta(CHAVE_TOTAL, 0),
      db.meta(CHAVE_ATUALIZADO),
      db.contar(LOJAS.CATALOGO),
    ]);
    return { disponivel: true, etag, total, atualizado_em: atualizadoEm, guardados };
  } catch {
    return { disponivel: false, etag: null, total: 0, atualizado_em: null, guardados: 0 };
  }
}

/**
 * Baixa o catálogo em páginas, retomando de onde parou.
 *
 * `aoProgredir` recebe {guardados, total} a cada página para a tela poder
 * mostrar o andamento — em uma loja grande isto leva minutos na primeira vez,
 * e uma barra parada faz o auditor achar que travou.
 */
export async function sincronizar(auditoriaId, { aoProgredir, forcar = false } = {}) {
  if (sincronizando) return sincronizando;

  sincronizando = (async () => {
    const etagLocal = forcar ? null : await db.meta(CHAVE_ETAG).catch(() => null);

    // Retomada: um download de dezenas de milhares de produtos na rede de uma
    // loja é interrompido com frequência. Guardar o cursor a cada página evita
    // recomeçar do zero — e a ordem crescente por id do servidor é o que torna
    // a retomada correta, mesmo com produtos cadastrados no meio do caminho.
    let cursor = forcar ? null : await db.meta(CHAVE_CURSOR).catch(() => null);
    let guardados = 0;
    let total = 0;
    let etag = etagLocal;
    const downloadDoZero = !cursor;

    do {
      const pagina = await contagemApi.catalogo(auditoriaId, { cursor, desde: etagLocal });

      // 304: nada mudou no cadastro desde o último download completo.
      if (pagina === null) {
        return { atualizado: false, guardados: await db.contar(LOJAS.CATALOGO) };
      }

      // Download completo novo (outra loja, ou o cadastro mudou): o que estava
      // guardado sai antes. `guardarPagina` só faz `put`, então um código da
      // loja anterior — ou um EAN removido do cadastro — ficava no aparelho e
      // resolvia o bip para o produto errado.
      if (downloadDoZero && !guardados) {
        await db.limpar(LOJAS.CATALOGO);
        await db.limpar(LOJAS.CODIGOS);
      }

      etag = pagina.etag;
      total = pagina.total_produtos ?? total;

      // Os prefixos acompanham o catálogo (e mudam o ETag dele): o aparelho precisa da MESMA
      // regra do servidor para decidir qual produto o bip resolve.
      prefixosEmMemoria = pagina.prefixos_ean ?? [];
      await db.definirMeta(CHAVE_PREFIXOS, prefixosEmMemoria);

      await guardarPagina(pagina.data);
      guardados += pagina.data.length;
      aoProgredir?.({ guardados, total });

      cursor = pagina.meta?.cursor ?? null;
      await db.definirMeta(CHAVE_CURSOR, cursor);
    } while (cursor);

    // O ETag só é gravado no fim: gravá-lo antes faria a próxima abertura
    // receber 304 e assumir que um catálogo pela metade está completo.
    await db.definirMeta(CHAVE_ETAG, etag);
    await db.definirMeta(CHAVE_TOTAL, total);
    await db.definirMeta(CHAVE_ATUALIZADO, new Date().toISOString());
    await db.definirMeta(CHAVE_CURSOR, null);

    return { atualizado: true, guardados, total };
  })()
    .catch((erro) => {
      // Falhar aqui não impede contar: apenas deixa o auditor sem o nome do
      // produto na tela enquanto estiver offline.
      console.warn('[catálogo] sincronização interrompida:', erro?.mensagem ?? erro?.message);
      return { atualizado: false, erro: mensagemDoErro(erro, 'Falha ao baixar o catálogo.') };
    })
    .finally(() => {
      sincronizando = null;
    });

  return sincronizando;
}

async function guardarPagina(itens) {
  if (!itens.length) return;

  await db.guardarVarios(
    LOJAS.CATALOGO,
    itens.map((p) => ({
      id: String(p.id),
      codigo_produto: p.codigo_produto,
      descricao: p.descricao,
      descricao_reduzida: p.descricao_reduzida,
      unidade_medida: p.unidade_medida,
    })),
  );

  // Índice invertido código → produto. Guardar assim, e não com um índice
  // multiEntry, deixa a resolução do bip em uma leitura por chave — que é o
  // que precisa acontecer em milissegundos enquanto o auditor bipa em ritmo.
  const codigos = [];
  for (const p of itens) {
    codigos.push({
      codigo: p.codigo_produto,
      produto_id: String(p.id),
      fator: 1,
      origem: 'CODIGO_PRODUTO',
    });
    for (const c of p.codigos_barras ?? []) {
      codigos.push({
        codigo: c.codigo,
        produto_id: String(p.id),
        fator: Number(c.fator ?? 1),
        origem: 'CODIGO_BARRAS',
      });
    }
  }

  // Códigos de barras por último e com `put`: se um código coincidir com o
  // código de produto de outro item, o de barras prevalece — a mesma ordem
  // de precedência que o servidor aplica (RN-10).
  await db.guardarVarios(
    LOJAS.CODIGOS,
    codigos.sort((a, b) => (a.origem === 'CODIGO_BARRAS' ? 1 : -1)),
  );
}

/**
 * Resolve um código no catálogo local.
 *
 * Devolve `null` quando não encontra — e isso NÃO é erro: a leitura vai para
 * a fila do mesmo jeito e o servidor tenta resolver de novo, com o cadastro
 * atual. Só depois disso ela vira pendência (RN-10).
 */
export async function resolver(codigo) {
  const limpo = String(codigo ?? '').replace(/\s+/g, '').trim();
  if (!limpo) return null;

  const prefixos = await prefixosDaLoja();

  for (const variante of variantes(limpo, prefixos)) {
    try {
      const achado = await db.obter(LOJAS.CODIGOS, variante);
      if (!achado) continue;
      const produto = await db.obter(LOJAS.CATALOGO, achado.produto_id);
      return { ...achado, produto: produto ?? null };
    } catch {
      return null;   // sem cache local: o servidor resolve na sincronização
    }
  }
  return null;
}

/**
 * As mesmas variações que o servidor tenta — espelho de `variantesDeCodigo`
 * em `backend/src/services/contagem/resolvedorCodigo.js` (UPC-A ⇄ EAN-13,
 * EAN-13 ⇄ GTIN-14, UPC-E → UPC-A). Mudar um sem o outro faz o aparelho e o
 * servidor discordarem sobre o mesmo código.
 */
async function prefixosDaLoja() {
  if (prefixosEmMemoria) return prefixosEmMemoria;
  try {
    prefixosEmMemoria = (await db.meta(CHAVE_PREFIXOS, [])) ?? [];
  } catch {
    prefixosEmMemoria = [];
  }
  return prefixosEmMemoria;
}

function variantes(codigo, prefixos = []) {
  const lista = [codigo];
  if (/^\d{12}$/.test(codigo)) lista.push(`0${codigo}`);
  if (/^\d{7}$/.test(codigo)) lista.push(`0${codigo}`);
  if (/^0\d{12}$/.test(codigo)) lista.push(codigo.slice(1));
  if (/^0\d{7}$/.test(codigo)) lista.push(codigo.slice(1));
  if (/^\d{13}$/.test(codigo)) lista.push(`0${codigo}`);
  if (/^0\d{13}$/.test(codigo)) lista.push(codigo.slice(1));
  const upcA = expandirUpcE(codigo);
  if (upcA) lista.push(upcA, `0${upcA}`);

  // SKU embutida no EAN pelo prefixo da loja — por ÚLTIMO: EAN cadastrado e SKU igual ao
  // código lido sempre vencem. Espelho de `variantesDeCodigo` no servidor.
  const sku = skuDoEan(codigo, prefixos);
  if (sku) lista.push(sku);

  // SKU curta digitada → o EAN que a contém (produto cadastrado com o EAN como código).
  if (/^\d{1,5}$/.test(codigo)) {
    for (const prefixo of new Set([...prefixos, PREFIXO_EAN_PADRAO])) {
      const ean = eanDaSku(codigo, prefixo);
      if (ean && !lista.includes(ean)) lista.push(ean);
    }
  }
  return lista;
}

function digitoVerificadorValido(codigo) {
  let acumulado = 0;
  let peso = 3;
  for (let i = codigo.length - 2; i >= 0; i -= 1) {
    acumulado += Number(codigo[i]) * peso;
    peso = peso === 3 ? 1 : 3;
  }
  return (10 - (acumulado % 10)) % 10 === Number(codigo[codigo.length - 1]);
}

/** UPC-E (8 dígitos) → UPC-A (12). Mesma conta de `backend/src/utils/codigoBarras.js`. */
function expandirUpcE(codigo) {
  if (!/^[01]\d{7}$/.test(codigo)) return null;
  const d = codigo.slice(1, 7);
  const ultimo = Number(d[5]);
  let corpo;
  if (ultimo <= 2) corpo = `${d[0]}${d[1]}${d[5]}0000${d[2]}${d[3]}${d[4]}`;
  else if (ultimo === 3) corpo = `${d[0]}${d[1]}${d[2]}00000${d[3]}${d[4]}`;
  else if (ultimo === 4) corpo = `${d[0]}${d[1]}${d[2]}${d[3]}00000${d[4]}`;
  else corpo = `${d[0]}${d[1]}${d[2]}${d[3]}${d[4]}0000${d[5]}`;
  const upcA = `${codigo[0]}${corpo}${codigo[7]}`;
  return digitoVerificadorValido(upcA) ? upcA : null;
}

export async function limparCache() {
  await db.limpar(LOJAS.CATALOGO);
  await db.limpar(LOJAS.CODIGOS);
  await db.definirMeta(CHAVE_ETAG, null);
  await db.definirMeta(CHAVE_CURSOR, null);
}

export default { estado, sincronizar, resolver, limparCache };
