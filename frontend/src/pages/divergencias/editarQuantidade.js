import { abrirModal } from '../../components/ui/Modal.js';
import { campoArea } from '../../components/ui/campos.js';
import { el } from '../../utils/dom.js';
import { moeda, numero } from '../../utils/format.js';
import { resultado as resultadoApi } from '../../services/api/resultadoApi.js';
import toast from '../../components/ui/Toast.js';
import { mensagemDoErro } from '../../services/erros.js';
import { editorSetoresRecontagem } from './editorSetoresRecontagem.js';

/**
 * Recontagem por edição: o pop-up "Editar quantidade (recontagem)".
 *
 * É o mesmo nas telas de Divergências e de Mapeamento (23/11/2026): a pessoa diz em quais
 * setores achou o produto e quanto havia em cada um; a quantidade final do SKU é a soma. As
 * leituras continuam como estão, a edição fica registrada (quem, quando, de quanto para
 * quanto e por quê) e a auditoria é recalculada na hora.
 */

/** Status em que a quantidade pode ser editada: o mesmo do servidor (`STATUS_AJUSTE_QUANTIDADE`). */
export const STATUS_AJUSTE = ['CONTAGEM_FINALIZADA', 'EM_RECONTAGEM', 'EM_ANALISE'];

/** O que foi bipado (a contagem que prevaleceu), antes de qualquer edição. */
export function quantidadeLida(l) {
  const n = l.contagens.numero_final;
  const lida = n ? (l.contagens[`c${n}`] ?? l.contagens.extras?.[n]) : null;
  return lida ?? l.contagens.c1 ?? '0';
}

// "-43" já é óbvio (falta), mas "3" de sobra exige notar a AUSÊNCIA do sinal — um passo de
// leitura a mais que "+3" não pede. Só o texto formatado ganha o prefixo.
export function comSinal(valorNumerico, textoFormatado) {
  return Number(valorNumerico) > 0 ? `+${textoFormatado}` : textoFormatado;
}

/**
 * @param {object} opcoes
 * @param {string} opcoes.auditoriaId
 * @param {object} opcoes.linha detalhe do item (`GET /resultado/itens/:produtoId`) ou linha da
 *        lista de divergências: precisa de `produto`, `teorico`, `valores`, `contagens`.
 * @param {(item: object) => void|Promise<void>} [opcoes.aoSalvar] depois de salvar e fechar
 * @param {() => void} [opcoes.aoVerCalculo] quando informado, mostra "Ver cálculo completo →"
 */
export async function abrirEdicaoDeQuantidade({ auditoriaId, linha, aoSalvar, aoVerCalculo }) {
  // A recontagem diz em quais setores achou o produto: setores contados na contagem normal,
  // cada um com a quantidade achada ali. A quantidade final do SKU é a soma.
  let setores;
  try {
    ({ data: setores } = await resultadoApi.setoresContados(auditoriaId, linha.produto.id));
  } catch (erro) {
    toast.erro(mensagemDoErro(erro, 'Não foi possível carregar os setores da contagem.'));
    return;
  }
  if (!setores.length) {
    toast.erro('Nenhum setor teve leituras nesta contagem, então não há onde indicar a recontagem.');
    return;
  }

  const lida = quantidadeLida(linha);
  const teorico = Number(linha.teorico.quantidade_teorica_ajustada);
  const custo = Number(linha.valores?.custo_unitario);
  const previa = el('p', { class: 'aviso', role: 'status' });
  // O que a edição faria com a divergência, antes de salvar.
  const atualizarPrevia = () => {
    const nova = editor.valor().reduce((t, l) => t + (Number(l.quantidade) || 0), 0);
    const dif = Math.round((nova - teorico) * 10_000) / 10_000;
    previa.textContent = `Nova quantidade ${numero(nova)} · divergência `
      + `${dif === 0 ? '0 (conforme)' : comSinal(dif, numero(dif))}`
      + `${dif !== 0 && Number.isFinite(custo) ? ` · impacto ${moeda(dif * custo)}` : ''}`;
  };
  const editor = editorSetoresRecontagem({ setores, aoMudar: atualizarPrevia });
  atualizarPrevia();
  const motivo = campoArea({
    rotulo: 'Motivo (opcional)', nome: 'motivo', linhas: 2,
    dica: 'Ex.: recontado na prateleira, caixa fechada não bipada.',
  });

  const salvar = async ({ fechar }) => {
    if (editor.validar()) return;
    try {
      const { item } = await resultadoApi.ajustarQuantidade(auditoriaId, linha.produto.id, {
        setores: editor.valor(), ...(motivo.valor() ? { motivo: motivo.valor() } : {}),
      });
      toast.sucesso(`${linha.produto.codigo_produto}: quantidade ${numero(item.contagens.final)}, `
        + `divergência ${comSinal(item.divergencia.quantidade, numero(item.divergencia.quantidade))}.`);
      fechar();
      await aoSalvar?.(item);
    } catch (erro) {
      editor.definirErro(mensagemDoErro(erro, 'Não foi possível salvar a quantidade.'));
    }
  };

  const verCalculo = aoVerCalculo
    ? el('button', {
      class: 'btn btn--secundario btn--pequeno', type: 'button',
      onclick: () => { modal.fechar(); aoVerCalculo(); },
    }, 'Ver cálculo completo →')
    : null;

  const modal = abrirModal({
    titulo: 'Editar quantidade (recontagem)',
    descricao: `${linha.produto.codigo_produto} — ${linha.produto.descricao}`,
    largura: '40rem',
    conteudo: el('form', {
      class: 'formulario',
      onsubmit: (e) => { e.preventDefault(); },
    }, [
      el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '.75rem', flexWrap: 'wrap' } }, [
        el('p', { class: 'sub', style: { margin: '0' } },
          `Saldo: ${numero(linha.teorico.quantidade_teorica_ajustada)} · Lido na contagem: ${numero(lida)}`
          + `${linha.contagens.ajustada !== null && linha.contagens.ajustada !== undefined
            ? ` · Já editado para ${numero(linha.contagens.ajustada)}` : ''}`),
        verCalculo,
      ].filter(Boolean)),
      editor.elemento,
      previa,
      motivo.elemento,
      el('p', { class: 'sub' },
        'As leituras não mudam: a edição fica registrada ao lado delas e a divergência é recalculada.'),
    ]),
    acoes: [
      { rotulo: 'Cancelar' },
      { rotulo: 'Salvar', classe: 'btn--primario', fechaAoConcluir: false, executar: salvar },
    ],
  });
}

export default { abrirEdicaoDeQuantidade, quantidadeLida, comSinal, STATUS_AJUSTE };
