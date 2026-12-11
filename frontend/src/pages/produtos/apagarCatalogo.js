import { abrirModal } from '../../components/ui/Modal.js';
import { campoTexto } from '../../components/ui/campos.js';
import { el } from '../../utils/dom.js';
import { inteiro } from '../../utils/format.js';
import { produtos } from '../../services/api/cadastroApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import toast from '../../components/ui/Toast.js';

/**
 * Apagar TODAS as SKUs do catálogo (RN-50) — só o Administrador.
 *
 * O catálogo é um só para a rede toda: não existe mais "só esta loja". Por isso
 * a confirmação pede o TOTAL de SKUs digitado, não um "Confirmar": é o número
 * que a pessoa acabou de ler no resumo e que dimensiona o estrago.
 */
export function abrirApagarCatalogo({ totalProdutos, aoApagar }) {
  const total = inteiro(totalProdutos);
  const campo = campoTexto({
    rotulo: `Para confirmar, digite o total de SKUs (${total})`,
    nome: 'total',
    autocomplete: 'off',
    inputmode: 'numeric',
  });
  const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });

  const { botoes } = abrirModal({
    titulo: 'Apagar todas as SKUs do catálogo',
    largura: '36rem',
    conteudo: el('div', { class: 'pilha' }, [
      el('p', { class: 'aviso aviso--erro' }, [
        el('strong', {}, `Isto apaga as ${total} SKUs de TODAS as lojas. `),
        'Antes o catálogo era por loja; agora não existe "só esta loja".',
      ]),
      el('p', { class: 'texto-suave' },
        'O sistema recusa enquanto houver auditoria em andamento. As auditorias já realizadas continuam com '
        + 'seus dados, e a ação fica registrada na trilha do sistema. Depois, a planilha pode ser importada de novo.'),
      campo.elemento,
      alerta,
    ]),
    acoes: [
      { rotulo: 'Cancelar' },
      {
        rotulo: `Apagar ${total} SKUs`, classe: 'btn--perigo', desabilitado: true, fechaAoConcluir: false,
        executar: async ({ fechar }) => {
          alerta.hidden = true;
          try {
            const { produtos: apagados } = await produtos.apagarCatalogo();
            toast.sucesso(`${inteiro(apagados)} SKU(s) apagada(s) do catálogo.`);
            aoApagar?.();
            fechar(true);
          } catch (erro) {
            alerta.textContent = mensagemDoErro(erro, 'Não foi possível apagar as SKUs.');
            alerta.hidden = false;
          }
        },
      },
    ],
  });

  const botaoApagar = botoes[1];
  campo.elemento.addEventListener('input', () => {
    botaoApagar.disabled = campo.valor().replace(/\D/g, '') !== String(totalProdutos);
  });
}
