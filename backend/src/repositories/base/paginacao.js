/**
 * Paginação keyset (cursor), não OFFSET.
 *
 * Motivo: `OFFSET 50000` faz o PostgreSQL varrer e descartar 50 mil linhas a
 * cada página. Com auditorias de dezenas de milhares de itens, a última página
 * fica ordens de magnitude mais lenta que a primeira — exatamente o cenário
 * do risco R-09. O cursor compara pela chave e usa o índice.
 */

const LIMITE_PADRAO = 50;
const LIMITE_MAXIMO = 200;

export function normalizarLimite(limite) {
  const n = Number(limite);
  if (!Number.isFinite(n) || n <= 0) return LIMITE_PADRAO;
  return Math.min(Math.trunc(n), LIMITE_MAXIMO);
}

/** Codifica o cursor em base64url para não expor a chave interna na URL. */
export function codificarCursor(valor) {
  if (valor === null || valor === undefined) return null;
  return Buffer.from(JSON.stringify(valor), 'utf8').toString('base64url');
}

export function decodificarCursor(cursor) {
  if (!cursor) return null;
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Monta a resposta paginada a partir de `limite + 1` linhas buscadas:
 * a linha excedente indica que existe próxima página, sem COUNT extra.
 *
 * @param {object[]} linhas   resultado da query (buscar limite+1)
 * @param {number}   limite   limite solicitado
 * @param {(linha:object)=>unknown} chave  extrai o valor do cursor da última linha
 */
export function montarPagina(linhas, limite, chave = (l) => l.id) {
  const temMais = linhas.length > limite;
  const dados = temMais ? linhas.slice(0, limite) : linhas;
  const ultimo = dados.at(-1);
  return {
    data: dados,
    meta: {
      limit: limite,
      cursor: temMais && ultimo ? codificarCursor(chave(ultimo)) : null,
      tem_mais: temMais,
    },
  };
}

/**
 * Construtor incremental de cláusulas WHERE com parâmetros posicionais.
 * Evita o erro clássico de desalinhar $1/$2 ao montar filtros condicionais.
 */
export class Filtros {
  constructor(parametrosIniciais = []) {
    this.condicoes = [];
    this.parametros = [...parametrosIniciais];
  }

  /** Adiciona `sql` (com um `?` por parâmetro) apenas se `valor` for útil. */
  seDefinido(valor, sql, transformar = (v) => v) {
    if (valor === undefined || valor === null || valor === '') return this;
    return this.sempre(sql, transformar(valor));
  }

  /**
   * `sempre('loja_id = ?', 17)` → `loja_id = $3`, com o valor no lugar certo.
   * A numeração deriva de quantos parâmetros já existem, então filtros
   * condicionais nunca desalinham os placeholders.
   */
  sempre(sql, ...valores) {
    let indice = this.parametros.length;
    const substituido = sql.replace(/\?/g, () => `$${++indice}`);
    if (indice - this.parametros.length !== valores.length) {
      throw new Error(
        `Filtros: ${indice - this.parametros.length} placeholder(s) para ${valores.length} valor(es) em "${sql}"`,
      );
    }
    this.condicoes.push(substituido);
    this.parametros.push(...valores);
    return this;
  }

  /** Próximo índice livre — para montar LIMIT/cursor fora das condições. */
  proximoIndice() {
    return this.parametros.length + 1;
  }

  adicionarParametro(valor) {
    this.parametros.push(valor);
    return this.parametros.length;
  }

  get where() {
    return this.condicoes.length ? `WHERE ${this.condicoes.join(' AND ')}` : '';
  }
}
