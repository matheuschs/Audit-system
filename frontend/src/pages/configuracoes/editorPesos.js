import { el } from '../../utils/dom.js';
import { abrirModal } from '../../components/ui/Modal.js';
import { mensagemDoErro } from '../../services/erros.js';
import { CAMPOS_PESOS } from './rotulos.js';

/**
 * Editor estruturado para os JSON de pesos conhecidos (`central.saude_loja_pesos`,
 * `score_risco.pesos`): um input por chave do objeto, em vez de textarea com
 * JSON cru. Grava exatamente o mesmo formato que o backend já aceita — só a
 * apresentação muda.
 *
 * Validação de soma = 1 é só no cliente, para feedback imediato; a validação
 * que vale é a do backend (`configService.validarTipo`), que hoje só existe
 * de fato para `score_risco.pesos` — `central.saude_loja_pesos` não é
 * reforçada lá, e isto aqui não tenta compensar essa lacuna de backend.
 */
export function abrirEditorPesos({ chave, titulo, valorAtual, aoSalvar }) {
  const camposNomeados = CAMPOS_PESOS[chave] ?? {};
  const chavesObjeto = Object.keys({ ...camposNomeados, ...valorAtual });

  const inputs = new Map();
  const totalTexto = el('strong', { class: 'pesos-total__valor' });
  const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });

  const atualizarTotal = () => {
    const soma = [...inputs.values()].reduce((acc, input) => acc + (Number(input.value) || 0), 0);
    totalTexto.textContent = `${Math.round(soma)}%`;
    totalTexto.classList.toggle('pesos-total__valor--erro', Math.abs(soma - 100) > 0.1);
  };

  const linhas = chavesObjeto.map((chaveCampo) => {
    const id = `peso-${chaveCampo}`;
    const valorPct = Math.round((valorAtual?.[chaveCampo] ?? 0) * 100);
    const input = el('input', {
      id, type: 'number', class: 'campo campo--curto', min: 0, max: 100, step: 1,
      value: valorPct, oninput: atualizarTotal,
    });
    inputs.set(chaveCampo, input);

    return el('div', { class: 'pesos-linha' }, [
      el('label', { for: id }, camposNomeados[chaveCampo] ?? chaveCampo),
      el('div', { class: 'pesos-linha__campo' }, [input, el('span', {}, '%')]),
    ]);
  });

  atualizarTotal();

  abrirModal({
    titulo,
    largura: '28rem',
    conteudo: el('div', { class: 'formulario' }, [
      alerta,
      el('div', { class: 'pesos-editor' }, linhas),
      el('div', { class: 'pesos-total' }, [el('span', {}, 'Total'), totalTexto]),
    ]),
    acoes: [
      { rotulo: 'Cancelar' },
      {
        rotulo: 'Salvar',
        classe: 'btn--primario',
        fechaAoConcluir: false,
        executar: async ({ fechar }) => {
          const soma = [...inputs.values()].reduce((acc, input) => acc + (Number(input.value) || 0), 0);
          if (Math.abs(soma - 100) > 0.1) {
            alerta.textContent = 'A soma dos pesos precisa ser 100%.';
            alerta.hidden = false;
            return;
          }

          const novoValor = Object.fromEntries(
            [...inputs.entries()].map(([chaveCampo, input]) => [chaveCampo, Number(input.value) / 100]),
          );

          try {
            await aoSalvar(novoValor);
            fechar();
          } catch (erro) {
            alerta.textContent = mensagemDoErro(erro, 'Não foi possível salvar.');
            alerta.hidden = false;
          }
        },
      },
    ],
  });
}

export default abrirEditorPesos;
