import { el } from '../../utils/dom.js';
import { numero, percentual } from '../../utils/format.js';

/**
 * Contexto da divergência que está sendo justificada: qual produto, em que
 * loja/auditoria, e a conta que produziu a diferença.
 *
 * Por que a conta aparece inteira (esperado, contado, diferença) e não só a
 * diferença: uma divergência sem o caminho até ela não é auditável, é só uma
 * afirmação — é a mesma regra que `resultado.serializer.js` aplica ao mandar
 * snapshot, entradas, saídas e cada contagem sempre juntos.
 *
 * A cor NÃO é vermelha por padrão. Vermelho é a semântica de FALTA
 * (`--falta`); uma SOBRA usa `--sobra` (âmbar), porque encontrar estoque a
 * mais não é o mesmo problema que não encontrar. Pintar as duas de vermelho
 * ensinaria a quem trata a divergência que os dois casos são o mesmo caso.
 */

const CLASSIFICACOES = {
  FALTA: { rotulo: 'Falta', tom: 'falta' },
  SOBRA: { rotulo: 'Sobra', tom: 'sobra' },
  NAO_LOCALIZADO: { rotulo: 'Não localizado', tom: 'falta' },
  INESPERADO: { rotulo: 'Inesperado', tom: 'sobra' },
  CONFORME: { rotulo: 'Conforme', tom: 'conforme' },
  CONFORME_APOS_RECONTAGEM: { rotulo: 'Conforme após recontagem', tom: 'conforme' },
};

export function tomDaClassificacao(classificacao) {
  return CLASSIFICACOES[classificacao]?.tom ?? 'neutro';
}

export function rotuloClassificacao(classificacao) {
  return CLASSIFICACOES[classificacao]?.rotulo ?? classificacao;
}

/**
 * "-12" já se lê como falta, mas "3" de sobra exige notar a AUSÊNCIA do sinal
 * — um passo de leitura a mais que "+3" não pede. Só o texto ganha o prefixo;
 * o valor que decide a cor continua o número cru.
 */
function comSinal(valorNumerico, textoFormatado) {
  return Number(valorNumerico) > 0 ? `+${textoFormatado}` : textoFormatado;
}

/**
 * Contexto de auditoria/loja — aceita o shape real de
 * `auditoriaService.serializar` (`{ numero, loja: { nome_loja, estado } }`),
 * não um formato próprio: quem chama já tem esse objeto carregado, e recriar
 * o formato aqui só criaria dois shapes para a mesma coisa.
 */
function identificacao(item, auditoria) {
  const { produto } = item;
  return el('div', { class: 'trat-produto' }, [
    el('div', { class: 'trat-produto__texto' }, [
      el('p', { class: 'trat-produto__nome' }, produto.descricao),
      el('p', { class: 'trat-produto__codigo mono' }, produto.codigo_produto),
      el('p', { class: 'trat-produto__local' }, [
        auditoria.loja.nome_loja,
        auditoria.loja.estado ? ` (${auditoria.loja.estado})` : null,
        el('span', { class: 'trat-produto__sep', 'aria-hidden': 'true' }, '·'),
        auditoria.numero,
      ]),
    ]),
    item.criticidade
      ? el('span', {
          class: `selo selo--${item.criticidade.codigo === 'CRITICA' || item.criticidade.codigo === 'ALTA' ? 'erro' : 'atencao'}`,
          title: `Criticidade ${item.criticidade.nome}`,
        }, `Criticidade ${item.criticidade.nome}`)
      : null,
  ]);
}

/** Uma célula da conta: rótulo em cima, número embaixo, alinhados por baseline. */
function celula(rotulo, valor, { destaque = false, tom = null } = {}) {
  return el('div', {
    class: `trat-conta__celula${destaque ? ' trat-conta__celula--destaque' : ''}`,
    dataset: tom ? { tom } : {},
  }, [
    el('span', { class: 'trat-conta__rotulo' }, rotulo),
    el('span', { class: 'trat-conta__valor mono' }, valor),
  ]);
}

export function resumoDivergencia({ item, auditoria }) {
  const diferenca = item.divergencia.quantidade;
  const tom = tomDaClassificacao(item.classificacao);
  const unidade = item.produto.unidade_medida === 'UN' ? 'unidades' : (item.produto.unidade_medida ?? 'unidades');

  return el('section', { class: 'trat-resumo', dataset: { tom } }, [
    identificacao(item, auditoria),

    el('div', { class: 'trat-conta' }, [
      celula('Esperado', `${numero(item.teorico.quantidade_teorica_ajustada)} ${unidade}`),
      celula('Contado', `${numero(item.contagens.final)} ${unidade}`),
      celula(
        rotuloClassificacao(item.classificacao),
        `${comSinal(diferenca, numero(diferenca))} ${unidade}`,
        { destaque: true, tom },
      ),
      celula('Diferença', comSinal(item.divergencia.percentual, percentual(item.divergencia.percentual, { casas: 1 })), { tom }),
    ]),
  ]);
}

export default { resumoDivergencia, tomDaClassificacao, rotuloClassificacao };
