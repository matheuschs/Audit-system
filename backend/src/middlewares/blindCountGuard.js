import env from '../config/env.js';
import { getLogger } from '../config/logger.js';
import { AppError } from '../errors/AppError.js';

/**
 * Barreira da contagem cega (RN-07).
 *
 * Inspeciona recursivamente TODA resposta das rotas de contagem antes de ela
 * sair. Se aparecer quantidade esperada, custo, preço ou divergência, a
 * resposta não sai como está.
 *
 * Por que um middleware, se os serializadores já são whitelist?
 *
 * Porque a contagem cega é a regra que sustenta a credibilidade da auditoria
 * inteira: um auditor que enxerga "deveria ter 12" conta 12. E um vazamento
 * desses não chega por decisão consciente — chega no dia em que alguém
 * acrescenta um campo a um serializador compartilhado, três meses depois,
 * sem lembrar desta regra. A whitelist é a primeira linha; isto é a segunda.
 *
 * A barreira vale para a ROTA, não para o perfil nem para o status: nenhuma
 * resposta de contagem tem motivo legítimo para carregar esses campos, nem
 * mesmo para o gestor (RN-07 é explícita quanto a isso).
 *
 * Comportamento deliberadamente diferente por ambiente:
 *
 *   · fora de produção, um vazamento derruba a requisição com 500. É a única
 *     forma de o defeito aparecer em teste em vez de aparecer em campo.
 *   · em produção, o campo é removido e o incidente vai para o log com o
 *     caminho exato. Melhor uma tela sem um dado do que uma contagem sem
 *     valor probatório.
 */

/** Campos proibidos por nome exato. */
const PROIBIDOS = new Set([
  'quantidade_snapshot',
  'quantidade_teorica',
  'quantidade_teorica_ajustada',
  'quantidade_esperada',
  'custo_unitario',
  'custo',
  'preco_venda',
  'preco',
  'total_quantidade',
  'total_valor_custo',
  'total_valor_venda',
  'valor_total_custo',
  'valor_total_venda',
  'estoque_minimo',
  'estoque_maximo',
]);

/** Famílias de campos proibidas por prefixo. */
const PREFIXOS_PROIBIDOS = ['divergencia_', 'valor_', 'quantidade_contagem_', 'acuracidade'];

const PROFUNDIDADE_MAXIMA = 12;

export function blindCountGuard(req, res, next) {
  const jsonOriginal = res.json.bind(res);

  res.json = (corpo) => {
    const achados = [];
    varrer(corpo, '', achados, new Set(), 0);

    if (achados.length) {
      const detalhe = {
        rota: req.originalUrl,
        campos: achados.slice(0, 10),
        total: achados.length,
      };

      getLogger().error(detalhe, 'RN-07: campo proibido em resposta de contagem cega');

      if (!env.isProducao) {
        return next(
          new AppError(
            'CONTAGEM_CEGA_VIOLADA',
            'A resposta continha campos que a contagem cega não permite. ' +
              `Campos: ${achados.slice(0, 5).join(', ')}.`,
            500,
            { campos: achados.slice(0, 10) },
          ),
        );
      }

      return jsonOriginal(remover(corpo, 0));
    }

    return jsonOriginal(corpo);
  };

  next();
}

/** Coleta os caminhos proibidos. Devolve os caminhos, não só os nomes. */
function varrer(valor, caminho, achados, vistos, profundidade) {
  if (valor === null || typeof valor !== 'object') return;
  if (profundidade > PROFUNDIDADE_MAXIMA) return;
  if (vistos.has(valor)) return;
  vistos.add(valor);

  if (Array.isArray(valor)) {
    // Só o primeiro elemento importa para localizar o defeito: uma lista de
    // 5 mil itens com o mesmo campo proibido produziria 5 mil linhas de log
    // dizendo a mesma coisa.
    for (let i = 0; i < Math.min(valor.length, 3); i += 1) {
      varrer(valor[i], `${caminho}[${i}]`, achados, vistos, profundidade + 1);
    }
    return;
  }

  for (const [chave, filho] of Object.entries(valor)) {
    const caminhoFilho = caminho ? `${caminho}.${chave}` : chave;
    if (ehProibido(chave)) achados.push(caminhoFilho);
    varrer(filho, caminhoFilho, achados, vistos, profundidade + 1);
  }
}

export function ehProibido(chave) {
  if (PROIBIDOS.has(chave)) return true;
  return PREFIXOS_PROIBIDOS.some((prefixo) => chave.startsWith(prefixo));
}

/**
 * Cópia sem os campos proibidos — usada apenas em produção.
 *
 * Sem conjunto de "já visitados": aqui o objetivo é reproduzir a resposta, e
 * um mesmo objeto referenciado em dois lugares (uma área citada em dois itens,
 * por exemplo) precisa aparecer nos dois. A profundidade máxima é o que
 * protege de ciclo.
 */
function remover(valor, profundidade) {
  if (valor === null || typeof valor !== 'object') return valor;
  if (profundidade > PROFUNDIDADE_MAXIMA) return null;

  if (Array.isArray(valor)) {
    return valor.map((item) => remover(item, profundidade + 1));
  }

  const saida = {};
  for (const [chave, filho] of Object.entries(valor)) {
    if (ehProibido(chave)) continue;
    saida[chave] = remover(filho, profundidade + 1);
  }
  return saida;
}

export default blindCountGuard;
