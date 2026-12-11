import { el } from '../../utils/dom.js';
import { abrirSeletorAoClicar } from './campos.js';

/**
 * Campo de intervalo de datas compacto — dois `<input type="date">` nativos
 * dentro de UM grupo visual (borda única, travessão entre eles), em vez de
 * dois campos `campoTexto` separados com rótulo próprio cada um. Continua
 * sendo dois inputs de verdade (o navegador cuida de parsing/exibição de
 * data, sem biblioteca nova) — só a moldura em volta é uma peça só.
 *
 * Contrato próximo do resto de `campos.js`, mas `input` vira `{ de, ate }`
 * (dois elementos) e `valor()`/`definir()` trabalham com
 * `{ de, ate }` em vez de uma string — quem chama (`DashboardPage.js`)
 * continua montando `periodo_inicio`/`periodo_fim` a partir disso, sem
 * mudar o contrato que vai para a API.
 */

let contador = 0;
const proximoId = (prefixo) => `${prefixo}-${(contador += 1)}`;

export function campoIntervaloData({ rotulo, nome, de = '', ate = '' }) {
  const idDe = proximoId(`${nome}-de`);
  const idAte = proximoId(`${nome}-ate`);

  const inputDe = el('input', {
    id: idDe, name: `${nome}_de`, type: 'date', class: 'campo campo-intervalo__input', value: de,
    'aria-label': `${rotulo} — de`,
  });
  const inputAte = el('input', {
    id: idAte, name: `${nome}_ate`, type: 'date', class: 'campo campo-intervalo__input', value: ate,
    'aria-label': `${rotulo} — até`,
  });

  abrirSeletorAoClicar(inputDe);
  abrirSeletorAoClicar(inputAte);

  const erro = el('span', { class: 'campo-erro', hidden: true, role: 'alert' });

  const elemento = el('div', { class: 'campo-grupo' }, [
    el('label', { class: 'rotulo', for: idDe }, rotulo),
    el('div', { class: 'campo-intervalo' }, [
      inputDe,
      el('span', { class: 'campo-intervalo__separador', 'aria-hidden': 'true' }, '—'),
      inputAte,
    ]),
    erro,
  ]);

  return {
    elemento,
    input: { de: inputDe, ate: inputAte },
    valor: () => ({ de: inputDe.value, ate: inputAte.value }),
    definir: ({ de: d, ate: a } = {}) => {
      inputDe.value = d ?? '';
      inputAte.value = a ?? '';
    },
    definirErro: (mensagem) => {
      erro.textContent = mensagem ?? '';
      erro.hidden = !mensagem;
      inputDe.setAttribute('aria-invalid', mensagem ? 'true' : 'false');
      inputAte.setAttribute('aria-invalid', mensagem ? 'true' : 'false');
    },
  };
}

export default { campoIntervaloData };
