import { abrirModal } from '../../components/ui/Modal.js';
import { campoTexto } from '../../components/ui/campos.js';
import { el, limpar } from '../../utils/dom.js';
import { inteiro } from '../../utils/format.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import toast from '../../components/ui/Toast.js';

/**
 * Apagar TODO o histórico de auditorias (RN-68) — só o Administrador.
 *
 * Apaga todas as auditorias, em qualquer status, com tudo o que pende delas. É irreversível, e por
 * isso a confirmação pede o TOTAL de auditorias digitado: é o número que a pessoa acabou de ler e
 * que dimensiona o estrago. Como demora, o servidor apaga em segundo plano e a tela acompanha.
 */
export async function abrirApagarHistorico({ aoApagar }) {
  let resumo;
  try {
    resumo = await auditorias.resumoHistorico();
  } catch (erro) {
    toast.erro(mensagemDoErro(erro, 'Não foi possível ver o tamanho do histórico.'));
    return;
  }
  if (resumo.apagando) {
    toast.aviso('Já há uma exclusão do histórico em andamento.');
    return;
  }
  if (!resumo.auditorias) {
    toast.info('Não há auditorias para apagar.');
    return;
  }

  const total = inteiro(resumo.auditorias);
  const campo = campoTexto({
    rotulo: `Para confirmar, digite o total de auditorias (${total})`,
    nome: 'total',
    autocomplete: 'off',
    inputmode: 'numeric',
  });
  const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });
  const andamento = el('p', { class: 'aviso', role: 'status', hidden: true });

  const item = (n, rotulo) => el('li', {}, [el('strong', {}, inteiro(n)), ` ${rotulo}`]);

  const { botoes, fechar } = abrirModal({
    titulo: 'Apagar todo o histórico de auditorias',
    largura: '38rem',
    conteudo: el('div', { class: 'pilha' }, [
      el('p', { class: 'aviso aviso--erro' }, [
        el('strong', {}, `Isto apaga as ${total} auditorias do sistema, de TODAS as lojas. `),
        'Não dá para desfazer.',
      ]),
      el('ul', { class: 'lista-simples' }, [
        item(resumo.finalizadas, 'finalizadas'),
        item(resumo.canceladas, 'canceladas'),
        item(resumo.em_andamento, 'em andamento (a contagem delas se perde)'),
        item(resumo.leituras, 'leituras bipadas'),
        item(resumo.saldos_importados, 'saldos importados'),
      ]),
      el('p', { class: 'texto-suave' },
        'Saem junto: saldo, resultado das divergências, indicadores, equipes, setores, evidências e '
        + 'notificações das auditorias. O catálogo de produtos, as lojas e os usuários não mudam. A trilha '
        + 'do sistema fica e registra quem apagou e quanto. Pode levar alguns minutos, e o sistema fica lento enquanto isso.'),
      campo.elemento,
      alerta,
      andamento,
    ]),
    acoes: [
      { rotulo: 'Cancelar' },
      {
        rotulo: `Apagar ${total} auditorias`, classe: 'btn--perigo', desabilitado: true, fechaAoConcluir: false,
        executar: async () => {
          alerta.hidden = true;
          try {
            await auditorias.apagarHistorico(Number(campo.valor().replace(/\D/g, '')));
          } catch (erro) {
            alerta.textContent = mensagemDoErro(erro, 'Não foi possível iniciar a exclusão.');
            alerta.hidden = false;
            return;
          }
          campo.elemento.hidden = true;
          botoes.forEach((b) => { b.disabled = true; });
          botoes[1].hidden = true;
          andamento.hidden = false;
          acompanhar({ andamento, alerta, botoes, fechar, aoApagar });
        },
      },
    ],
  });

  const botaoApagar = botoes[1];
  campo.elemento.addEventListener('input', () => {
    botaoApagar.disabled = campo.valor().replace(/\D/g, '') !== String(resumo.auditorias);
  });
}

/** Pergunta ao servidor a cada poucos segundos até a exclusão terminar. */
function acompanhar({ andamento, alerta, botoes, fechar, aoApagar }) {
  const inicio = Date.now();
  const tique = async () => {
    const segundos = Math.round((Date.now() - inicio) / 1000);
    andamento.textContent = `Apagando… ${segundos}s. Não feche esta janela nem desligue o sistema.`;
    try {
      const r = await auditorias.resumoHistorico();
      if (r.apagando) { setTimeout(tique, 3000); return; }
      if (r.erro) {
        limpar(andamento);
        andamento.hidden = true;
        alerta.textContent = `A exclusão falhou e nada foi apagado: ${r.erro}`;
        alerta.hidden = false;
        botoes[0].disabled = false;
        return;
      }
      const apagadas = r.resultado?.auditorias_apagadas ?? 0;
      toast.sucesso(`${inteiro(apagadas)} auditoria(s) apagada(s).`);
      aoApagar?.();
      fechar(true);
    } catch {
      setTimeout(tique, 5000); // o servidor pode estar ocupado: tenta de novo
    }
  };
  tique();
}
