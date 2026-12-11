import { igual } from '../../utils/decimal.js';

/**
 * Qual contagem vale (RN-18 e RN-20) — função pura.
 *
 * Esta é a decisão mais delicada da apuração: ela define se uma divergência é
 * **confirmada** (e vira perda contabilizada) ou se ainda há dúvida entre o
 * que o sistema diz e o que os auditores encontraram.
 *
 * A regra por trás das três linhas da RN-18: recontar existe para separar erro
 * de contagem de divergência real. Se a segunda contagem bate com o sistema, a
 * primeira errou. Se bate com a primeira, o sistema é que está errado — e aí a
 * divergência é fato. Se não bate com nenhuma das duas, ninguém sabe ainda, e
 * quem decide é uma terceira contagem, não um critério de desempate escolhido
 * pelo programador.
 *
 * As comparações usam igualdade decimal exata, nunca `===` de string nem
 * `Number()`: '12' e '12.0000' são o mesmo valor, e 12,0001 e 12,0002 não são.
 */

export const CONSENSO = Object.freeze({
  UNANIME: 'UNANIME',
  MAIORIA: 'MAIORIA',
  SEM_CONSENSO: 'SEM_CONSENSO',
});

/**
 * @param {object} entrada
 * @param {string} entrada.teorica       quantidade teórica ajustada
 * @param {Array<{numero: number, quantidade: string|null}>} entrada.contagens
 *        na ordem em que aconteceram; `quantidade` nula = produto fora do
 *        escopo daquela contagem (recontagem é parcial)
 * @returns {{
 *   quantidade_final: string,
 *   contagem_final_numero: number|null,
 *   consenso: string|null,
 *   conforme_apos_recontagem: boolean,
 *   exige_terceira: boolean,
 *   requer_validacao_manual: boolean
 * }}
 */
export function resolverContagens({ teorica, contagens = [] }) {
  const validas = contagens
    .filter((c) => c.quantidade !== null && c.quantidade !== undefined)
    .sort((a, b) => a.numero - b.numero);

  if (!validas.length) {
    // Nunca contado: o resultado é zero encontrado, e não "sem informação".
    // Um item do snapshot que ninguém bipou é exatamente o não localizado.
    return vazio();
  }

  const primeira = validas[0];

  if (validas.length === 1) {
    return {
      quantidade_final: primeira.quantidade,
      contagem_final_numero: primeira.numero,
      consenso: CONSENSO.UNANIME,
      conforme_apos_recontagem: false,
      exige_terceira: false,
      requer_validacao_manual: false,
    };
  }

  const base = { conforme_apos_recontagem: false, exige_terceira: false, requer_validacao_manual: false };

  if (validas.length === 2) {
    const [c1, c2] = validas;

    // A segunda bate com o sistema: a primeira contagem errou (RN-18, linha 1).
    if (igual(c2.quantidade, teorica)) {
      return {
        ...base,
        quantidade_final: c2.quantidade,
        contagem_final_numero: c2.numero,
        consenso: CONSENSO.UNANIME,
        conforme_apos_recontagem: !igual(c1.quantidade, teorica),
      };
    }

    // As duas contagens concordam entre si: a divergência é real (RN-18, linha 2).
    if (igual(c2.quantidade, c1.quantidade)) {
      return {
        ...base,
        quantidade_final: c2.quantidade,
        contagem_final_numero: c2.numero,
        consenso: CONSENSO.UNANIME,
      };
    }

    // Três números diferentes entre sistema, 1ª e 2ª: ninguém sabe ainda.
    // O valor da 2ª fica como provisório para o relatório não ficar vazio,
    // mas `exige_terceira` diz que ele não é conclusão (RN-18, linha 3).
    return {
      ...base,
      quantidade_final: c2.quantidade,
      contagem_final_numero: c2.numero,
      consenso: CONSENSO.SEM_CONSENSO,
      exige_terceira: true,
    };
  }

  // Três ou mais contagens (RN-20).
  const apurado = apurarMaioria(validas);

  return {
    ...base,
    ...apurado,
    conforme_apos_recontagem:
      apurado.consenso !== CONSENSO.SEM_CONSENSO
      && igual(apurado.quantidade_final, teorica)
      && !igual(primeira.quantidade, teorica),
    // Item sem consenso entre três contagens não encerra a auditoria sozinho:
    // um gestor confirma explicitamente qual valor vale (RN-20/RN-30).
    requer_validacao_manual: apurado.consenso === CONSENSO.SEM_CONSENSO,
  };
}

/**
 * Duas contagens iguais entre as três: esse valor prevalece.
 * As três diferentes: prevalece a última, e um gestor precisa confirmar.
 */
function apurarMaioria(validas) {
  const grupos = new Map();
  for (const contagem of validas) {
    const chave = [...grupos.keys()].find((k) => igual(k, contagem.quantidade))
      ?? contagem.quantidade;
    const grupo = grupos.get(chave) ?? [];
    grupo.push(contagem);
    grupos.set(chave, grupo);
  }

  const maior = [...grupos.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  const [valor, ocorrencias] = maior;

  if (ocorrencias.length === 1) {
    const ultima = validas.at(-1);
    return {
      quantidade_final: ultima.quantidade,
      contagem_final_numero: ultima.numero,
      consenso: CONSENSO.SEM_CONSENSO,
    };
  }

  return {
    quantidade_final: valor,
    // A contagem mais recente que confirmou o valor vencedor: é a
    // confirmação mais forte que existe para ele.
    contagem_final_numero: ocorrencias.at(-1).numero,
    consenso: ocorrencias.length === validas.length ? CONSENSO.UNANIME : CONSENSO.MAIORIA,
  };
}

function vazio() {
  return {
    quantidade_final: '0',
    contagem_final_numero: null,
    consenso: null,
    conforme_apos_recontagem: false,
    exige_terceira: false,
    requer_validacao_manual: false,
  };
}

export default { CONSENSO, resolverContagens };
