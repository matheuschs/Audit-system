/**
 * Mapeamento da auditoria — as regras puras da tela (filtro e agrupamento), sem
 * DOM, para testar sem navegador. Os dados são os de `GET /auditorias/:id/mapeamento`:
 * `itens[]` (um por SKU auditado) com `leituras[]` (quem bipou quanto em cada setor).
 */

const NUMERO = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 });

const arredondar = (n) => Math.round(n * 10_000) / 10_000;

export function somar(lista, campo = 'unidades') {
  return arredondar(lista.reduce((total, x) => total + x[campo], 0));
}

/** "+4", "−2" (sinal de menos de verdade) ou "0". */
export function comSinal(n) {
  if (n > 0) return `+${NUMERO.format(n)}`;
  if (n < 0) return `−${NUMERO.format(Math.abs(n))}`;
  return '0';
}

export function iniciais(nome) {
  return nome.split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}

/**
 * O nome do setor como foi digitado (24/11/2026: um campo só); a "coluna" da API é esse nome.
 * Caixa leva "Caixa " (ou "Cx." no rótulo curto). Rack e linha separados, se ainda vierem, são anexados.
 */
export function rotuloDoSetor({ coluna, linha, rack, tipo }, _setoresLivres, { curto = false } = {}) {
  if (tipo === 'CAIXA') return curto ? `Cx. ${coluna}` : `Caixa ${coluna}`;
  const comRack = rack ? `${curto ? `R${rack}` : `Rack ${rack}`} · ${coluna}` : coluna;
  if (!linha) return comRack;
  return curto ? `${comRack} · ${linha}` : `${comRack} · Linha ${linha}`;
}

function agrupar(lista, chave) {
  const mapa = new Map();
  for (const item of lista) {
    const k = chave(item);
    if (!mapa.has(k)) mapa.set(k, []);
    mapa.get(k).push(item);
  }
  return [...mapa.values()];
}

/** Rack, depois coluna ("2" antes de "10"); dentro da coluna, a linha. */
const porSetor = (a, b) => (a.tipo === 'CAIXA') - (b.tipo === 'CAIXA')
  || (a.rack ?? 0) - (b.rack ?? 0)
  || a.coluna.localeCompare(b.coluna, 'pt-BR', { numeric: true })
  || (a.linha ?? '').localeCompare(b.linha ?? '', 'pt-BR', { numeric: true });

/** Cada leitura com o SKU a que pertence, para as visões que cruzam SKUs. */
export function leiturasDosItens(itens) {
  return itens.flatMap((i) => i.leituras.map((l) => ({ ...l, sku: i.sku, descricao: i.descricao })));
}

/** Quem aparece nas leituras, para o filtro de auditor. */
export function auditoresDosItens(itens) {
  const mapa = new Map();
  for (const l of leiturasDosItens(itens)) mapa.set(l.usuario_id, l.auditor);
  return [...mapa.entries()]
    .map(([usuario_id, auditor]) => ({ usuario_id, auditor }))
    .sort((a, b) => a.auditor.localeCompare(b.auditor, 'pt-BR'));
}

/**
 * O que o filtro de coluna compara: tipo + rack + coluna (sem a linha). Caixa 5 e
 * Coluna 5 não se misturam, nem o rack 1 com o rack 2.
 */
export const chaveDaColuna = (l) => `${l.tipo === 'CAIXA' ? 'C' : 'S'}|${l.rack ?? ''}|${l.coluna}`;

/** As colunas (e caixas) onde houve leitura, para o filtro: `{ chave, coluna, rack, tipo }`. */
export function colunasDosItens(itens) {
  const mapa = new Map();
  for (const l of leiturasDosItens(itens)) {
    mapa.set(chaveDaColuna(l), { chave: chaveDaColuna(l), coluna: l.coluna, rack: l.rack ?? null, tipo: l.tipo ?? 'SETOR' });
  }
  return [...mapa.values()].sort(porSetor);
}

/**
 * Aplica a busca (SKU ou descrição) e os filtros de auditor e coluna.
 *
 * Com filtro de auditor ou coluna o resultado é um RECORTE (`parcial`): o SKU
 * só aparece se teve leitura ali, e o total bipado passa a ser o do recorte.
 * Saldo e divergência são do SKU inteiro, então a tela os esconde nesse caso.
 * Sem esses filtros, SKU que ninguém bipou continua na lista — é a falta total.
 */
export function filtrarItens(itens, { q = '', usuarioId = '', coluna = '', divergentes = false } = {}) {
  const termo = q.trim().toLowerCase();
  const parcial = Boolean(usuarioId || coluna);
  const casaTermo = (i) => !termo
    || i.sku.toLowerCase().includes(termo) || i.descricao.toLowerCase().includes(termo);

  const resultado = [];
  for (const item of itens) {
    if (!casaTermo(item)) continue;
    if (divergentes && !item.divergencia) continue; // só quem tem falta ou sobra
    if (!parcial) { resultado.push(item); continue; }

    const leituras = item.leituras.filter((l) => (!usuarioId || l.usuario_id === usuarioId)
      && (!coluna || chaveDaColuna(l) === coluna));
    if (leituras.length) resultado.push({ ...item, leituras, total_bipado: somar(leituras) });
  }
  return { itens: resultado, parcial };
}

/** Setor → o que foi bipado nele e por quem. */
export function visaoPorSetor(itens) {
  return agrupar(leiturasDosItens(itens), (l) => l.area_id)
    .map((leituras) => ({
      chave: leituras[0].area_id,
      tipo: leituras[0].tipo ?? 'SETOR',
      rack: leituras[0].rack ?? null,
      coluna: leituras[0].coluna,
      linha: leituras[0].linha,
      skus: new Set(leituras.map((l) => l.sku)).size,
      unidades: somar(leituras),
      pessoas: agrupar(leituras, (l) => l.usuario_id)
        .map((deles) => ({ usuario_id: deles[0].usuario_id, auditor: deles[0].auditor, unidades: somar(deles) })),
      leituras,
    }))
    .sort(porSetor);
}

/** Auditor → por onde passou e o que bipou. */
export function visaoPorAuditor(itens) {
  return agrupar(leiturasDosItens(itens), (l) => l.usuario_id)
    .map((leituras) => ({
      usuario_id: leituras[0].usuario_id,
      auditor: leituras[0].auditor,
      skus: new Set(leituras.map((l) => l.sku)).size,
      unidades: somar(leituras),
      setores: agrupar(leituras, (l) => l.area_id)
        .map((nele) => ({
          area_id: nele[0].area_id, tipo: nele[0].tipo ?? 'SETOR', rack: nele[0].rack ?? null, coluna: nele[0].coluna, linha: nele[0].linha, unidades: somar(nele),
        }))
        .sort(porSetor),
      leituras,
    }))
    .sort((a, b) => a.auditor.localeCompare(b.auditor, 'pt-BR'));
}
