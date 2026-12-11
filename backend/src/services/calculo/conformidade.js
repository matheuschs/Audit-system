import { regressaoLinear } from './tendencia.js';
import { acuracidadeUnidades } from './acuracidade.js';

/**
 * Histórico de conformidade de uma loja — funções puras.
 *
 * Recebe as agregações já feitas pelo banco e devolve a leitura gerencial:
 * pontuação por período, tendência, comparação entre períodos, o que melhorou,
 * o que piorou. Nenhum acesso a banco, nenhuma dependência de `req` — é o
 * núcleo testável do módulo, no mesmo espírito de `acuracidade.js` e
 * `tendencia.js`.
 *
 * **O que é "conformidade" aqui.** É a conformidade por UNIDADES da RN-23
 * (alterada em 01/12/2026) — Σ menor(contado, saldo) ÷ Σ maior(contado, saldo)
 * — agregada por período, o mesmo número da Central, do dashboard e do e-mail
 * de auditoria finalizada. Não é uma nota de inspeção: este sistema audita
 * estoque físico.
 *
 * **Por que a agregação anual é ponderada e não média de percentuais.** Uma
 * auditoria de 40 mil unidades e outra de 300 não podem pesar igual no ano: a
 * média simples deixaria uma auditoria dirigida minúscula mover o indicador
 * anual da loja inteira. Pondera-se pela base (`unidades_base`) — o mesmo
 * princípio da RN-23, só que com o denominador do ano.
 */

/** Direção de uma variação entre dois períodos. */
export const DIRECAO = Object.freeze({
  MELHORA: 'MELHORA',
  PIORA: 'PIORA',
  ESTAVEL: 'ESTAVEL',
  /** Faltou um dos dois lados para comparar. */
  INDETERMINADA: 'INDETERMINADA',
});

export const TENDENCIA = Object.freeze({
  EVOLUCAO: 'EVOLUCAO',
  DETERIORACAO: 'DETERIORACAO',
  ESTAVEL: 'ESTAVEL',
  INDETERMINADA: 'INDETERMINADA',
});

/**
 * Limiares de significância.
 *
 * Existem para que ruído não vire notícia. Sem eles, uma loja que oscilou
 * 0,4 p.p. por arredondamento apareceria como "em deterioração" no painel do
 * diretor, e o indicador perderia credibilidade no primeiro mês.
 *
 * · `TENDENCIA_PP_ANO` = 2 — a inclinação da regressão é lida por ANO. A
 *   página de evolução por auditoria usa 0,5 p.p. por auditoria; aqui o
 *   horizonte é mais longo e a agregação anual já suaviza o ruído de cada
 *   auditoria, então o sinal precisa ser proporcionalmente maior para contar.
 *
 * · `CATEGORIA_PP` = 3 — categoria tem menos itens que a loja inteira, logo
 *   varia mais por acaso. O limiar é maior de propósito.
 */
export const LIMIAR = Object.freeze({
  TENDENCIA_PP_ANO: 2,
  CATEGORIA_PP: 3,
});

/** Mínimo de períodos com dado para que exista tendência. */
export const MINIMO_PERIODOS = 2;

// ---------------------------------------------------------------------------
// Pontuação
// ---------------------------------------------------------------------------

/** Duas casas — a precisão que a tela mostra; mais que isso é ruído. */
function arredondar(valor) {
  return Math.round(valor * 100) / 100;
}

/**
 * Conformidade de um recorte em UNIDADES (RN-23): Σ menor(contado, saldo) ÷ Σ maior(contado, saldo) × 100.
 *
 * Delega a `acuracidadeUnidades` — a definição única da RN-23 —, só arredondando para a precisão
 * que a tela mostra. Devolve `null` — nunca 0 — quando não houve item auditado: "não teve
 * auditoria" e "auditou e errou tudo" são fatos opostos, e período sem dado não pode virar 0%.
 */
export function pontuacao({ unidadesCorretas, unidadesBase, totalItens }) {
  const total = Number(totalItens ?? 0);
  if (!Number.isFinite(total) || total <= 0) return null;
  const valor = acuracidadeUnidades({
    total_skus: total,
    unidades_corretas: String(unidadesCorretas ?? 0),
    unidades_base: String(unidadesBase ?? 0),
  });
  return valor === null ? null : arredondar(Number(valor));
}

/**
 * Média ponderada de valores já congelados (RN-31).
 *
 * Usada pela acuracidade FINANCEIRA do ano. Ela não é recalculada a partir dos
 * itens de propósito: a base da RN-24 inclui o valor dos itens inesperados,
 * que `auditoria_indicadores` não guarda em coluna própria — recalcular daria
 * um número parecido, mas diferente do que foi congelado no encerramento, e
 * dois números quase iguais para a mesma coisa é pior que um só. Então
 * pondera-se o valor congelado de cada auditoria pelo tamanho dela.
 */
export function mediaPonderada(soma, peso) {
  const p = Number(peso ?? 0);
  if (!Number.isFinite(p) || p <= 0) return null;
  const s = Number(soma ?? 0);
  if (!Number.isFinite(s)) return null;
  return arredondar(s / p);
}

// ---------------------------------------------------------------------------
// Variação e tendência
// ---------------------------------------------------------------------------

/**
 * Classifica a variação entre dois pontos, em pontos percentuais.
 * `null` de qualquer lado é INDETERMINADA — não é estabilidade.
 */
export function classificarVariacao(anterior, atual, limiar = LIMIAR.CATEGORIA_PP) {
  if (anterior === null || anterior === undefined) return DIRECAO.INDETERMINADA;
  if (atual === null || atual === undefined) return DIRECAO.INDETERMINADA;
  const delta = atual - anterior;
  if (Math.abs(delta) < limiar) return DIRECAO.ESTAVEL;
  return delta > 0 ? DIRECAO.MELHORA : DIRECAO.PIORA;
}

/**
 * Tendência da série anual.
 *
 * A regressão roda sobre a ORDEM dos períodos COM DADO, não sobre o ano
 * calendário: uma loja com auditoria em 2022 e 2026 e nada no meio não deve
 * ter a inclinação diluída por dois anos vazios, que não representam
 * desempenho nenhum — representam ausência de auditoria. O buraco aparece na
 * tela como "sem dados", não entra no cálculo.
 *
 * @param {Array<{ano:number, pontuacao:number|null}>} serie ordenada por ano
 */
export function analisarTendencia(serie) {
  const comDado = serie.filter((p) => p.pontuacao !== null && p.pontuacao !== undefined);

  if (comDado.length < MINIMO_PERIODOS) {
    return {
      tendencia: TENDENCIA.INDETERMINADA,
      inclinacao: null,
      delta_total: null,
      periodos_considerados: comDado.length,
      primeiro: comDado[0] ?? null,
      ultimo: comDado.at(-1) ?? null,
      pontos_reta: serie.map(() => null),
    };
  }

  const reta = regressaoLinear(comDado.map((p) => p.pontuacao));
  const primeiro = comDado[0];
  const ultimo = comDado.at(-1);
  const inclinacao = reta ? arredondar(reta.inclinacao) : null;

  let tendencia = TENDENCIA.ESTAVEL;
  if (inclinacao !== null) {
    if (inclinacao > LIMIAR.TENDENCIA_PP_ANO) tendencia = TENDENCIA.EVOLUCAO;
    else if (inclinacao < -LIMIAR.TENDENCIA_PP_ANO) tendencia = TENDENCIA.DETERIORACAO;
  }

  // A reta volta alinhada à série COMPLETA (com os buracos), porque é assim
  // que o gráfico a consome — ponto sem dado não recebe valor de tendência.
  const porAno = new Map();
  comDado.forEach((p, i) => porAno.set(p.ano, reta ? arredondar(reta.pontos[i]) : null));

  return {
    tendencia,
    inclinacao,
    delta_total: arredondar(ultimo.pontuacao - primeiro.pontuacao),
    periodos_considerados: comDado.length,
    primeiro,
    ultimo,
    pontos_reta: serie.map((p) => (porAno.has(p.ano) ? porAno.get(p.ano) : null)),
  };
}

/**
 * Comparação período a período — os "2024 → 2025, +5 p.p." pedidos.
 * Compara períodos CONSECUTIVOS COM DADO, pulando os vazios.
 */
export function compararPeriodos(serie, limiar = LIMIAR.TENDENCIA_PP_ANO) {
  const comDado = serie.filter((p) => p.pontuacao !== null && p.pontuacao !== undefined);
  const pares = [];
  for (let i = 1; i < comDado.length; i += 1) {
    const de = comDado[i - 1];
    const para = comDado[i];
    pares.push({
      de: de.ano,
      para: para.ano,
      pontuacao_de: de.pontuacao,
      pontuacao_para: para.pontuacao,
      delta: arredondar(para.pontuacao - de.pontuacao),
      direcao: classificarVariacao(de.pontuacao, para.pontuacao, limiar),
      // Períodos não adjacentes no calendário: a tela avisa, em vez de fingir
      // que 2022 → 2026 é uma variação de um ano para o outro.
      consecutivos: para.ano - de.ano === 1,
    });
  }
  return pares;
}

// ---------------------------------------------------------------------------
// Categorias
// ---------------------------------------------------------------------------

/**
 * Evolução por categoria de produto.
 *
 * @param {Array<{categoria:string, ano:number, unidadesCorretas:string|number,
 *                unidadesBase:string|number, totalItens:number,
 *                divergenciaAbsolutaCusto?:string|number}>} linhas
 * @param {number[]} anos  todos os anos do recorte, em ordem — para que uma
 *   categoria sem dado num ano apareça com buraco, não sumida da série
 */
export function analisarCategorias(linhas, anos) {
  const porCategoria = new Map();
  for (const linha of linhas) {
    if (!porCategoria.has(linha.categoria)) porCategoria.set(linha.categoria, new Map());
    porCategoria.get(linha.categoria).set(linha.ano, linha);
  }

  const saida = [];
  for (const [categoria, porAno] of porCategoria) {
    const historico = anos.map((ano) => {
      const linha = porAno.get(ano);
      return {
        ano,
        pontuacao: linha
          ? pontuacao({
            unidadesCorretas: linha.unidadesCorretas,
            unidadesBase: linha.unidadesBase,
            totalItens: linha.totalItens,
          })
          : null,
        total_itens: linha ? Number(linha.totalItens) : null,
        unidades_base: linha ? Number(linha.unidadesBase) : null,
        divergencia_absoluta_custo: linha?.divergenciaAbsolutaCusto ?? null,
      };
    });

    const analise = analisarTendencia(historico);
    saida.push({
      categoria,
      historico,
      pontuacao_atual: analise.ultimo?.pontuacao ?? null,
      pontuacao_inicial: analise.primeiro?.pontuacao ?? null,
      delta: analise.delta_total,
      periodos_com_dado: analise.periodos_considerados,
      direcao: analise.periodos_considerados < MINIMO_PERIODOS
        ? DIRECAO.INDETERMINADA
        : classificarVariacao(
          analise.primeiro.pontuacao,
          analise.ultimo.pontuacao,
          LIMIAR.CATEGORIA_PP,
        ),
    });
  }

  // Pior primeiro: a tela existe para dizer onde agir, e quem está pior
  // precisa ser visto antes de quem está bem. Categoria sem pontuação vai
  // para o fim — ausência de dado não é urgência.
  return saida.sort((a, b) => {
    if (a.pontuacao_atual === null && b.pontuacao_atual === null) {
      return a.categoria.localeCompare(b.categoria, 'pt-BR');
    }
    if (a.pontuacao_atual === null) return 1;
    if (b.pontuacao_atual === null) return -1;
    return a.pontuacao_atual - b.pontuacao_atual;
  });
}

/** Categorias que melhoraram, pioraram e ficaram estáveis. */
export function separarPorDirecao(categorias) {
  return {
    melhorias: categorias
      .filter((c) => c.direcao === DIRECAO.MELHORA)
      .sort((a, b) => b.delta - a.delta),
    deterioracoes: categorias
      .filter((c) => c.direcao === DIRECAO.PIORA)
      .sort((a, b) => a.delta - b.delta),
    estaveis: categorias.filter((c) => c.direcao === DIRECAO.ESTAVEL),
    sem_comparacao: categorias.filter((c) => c.direcao === DIRECAO.INDETERMINADA),
  };
}

export default {
  DIRECAO,
  TENDENCIA,
  LIMIAR,
  MINIMO_PERIODOS,
  pontuacao,
  mediaPonderada,
  classificarVariacao,
  analisarTendencia,
  compararPeriodos,
  analisarCategorias,
  separarPorDirecao,
};
