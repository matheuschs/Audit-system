import { abrirModal } from '../../components/ui/Modal.js';
import { campoArea, campoTexto } from '../../components/ui/campos.js';
import { el } from '../../utils/dom.js';
import { numero } from '../../utils/format.js';
import { resultado as resultadoApi } from '../../services/api/resultadoApi.js';
import toast from '../../components/ui/Toast.js';
import { mensagemDoErro } from '../../services/erros.js';
import { comSinal, quantidadeLida } from './editarQuantidade.js';

/**
 * Edição da quantidade de um SKU na tela de Divergências: só o total, sem setor nem caixa
 * (24/11/2026). A divisão por setor existe apenas no Mapeamento (`editarQuantidade.js`).
 */

/** Lê "12", "12,5" ou "12.5"; null se não for um número válido (zero ou mais). */
export function lerQuantidade(texto) {
  const limpo = String(texto ?? '').trim().replace(',', '.');
  if (limpo === '') return null;
  const n = Math.round(Number(limpo) * 10_000) / 10_000;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Grava o total e devolve o item recalculado. */
export async function gravarQuantidade({ auditoriaId, linha, quantidade, motivo }) {
  const { item } = await resultadoApi.ajustarQuantidade(auditoriaId, linha.produto.id, {
    quantidade, ...(motivo ? { motivo } : {}),
  });
  toast.sucesso(`${linha.produto.codigo_produto}: quantidade ${numero(item.contagens.final)}, `
    + `divergência ${comSinal(item.divergencia.quantidade, numero(item.divergencia.quantidade))}.`);
  return item;
}

export function abrirEdicaoDeQuantidadeTotal({ auditoriaId, linha, aoSalvar }) {
  const campo = campoTexto({
    rotulo: 'Quantidade lida', nome: 'quantidade', valor: String(linha.contagens.final),
    obrigatorio: true, inputmode: 'decimal', autocomplete: 'off',
  });
  const motivo = campoArea({
    rotulo: 'Motivo (opcional)', nome: 'motivo', linhas: 2,
    dica: 'Ex.: recontado na prateleira, caixa fechada não bipada.',
  });

  const salvar = async ({ fechar }) => {
    const quantidade = lerQuantidade(campo.valor());
    if (quantidade === null) {
      campo.definirErro('Informe uma quantidade válida (zero ou mais).');
      return;
    }
    try {
      const item = await gravarQuantidade({ auditoriaId, linha, quantidade, motivo: motivo.valor() });
      fechar();
      await aoSalvar?.(item);
    } catch (erro) {
      campo.definirErro(mensagemDoErro(erro, 'Não foi possível salvar a quantidade.'));
    }
  };

  abrirModal({
    titulo: 'Editar quantidade (recontagem)',
    descricao: `${linha.produto.codigo_produto} — ${linha.produto.descricao}`,
    largura: '30rem',
    conteudo: el('form', { class: 'formulario', onsubmit: (e) => { e.preventDefault(); } }, [
      el('p', { class: 'sub' },
        `Saldo: ${numero(linha.teorico.quantidade_teorica_ajustada)} · Bipado: ${numero(quantidadeLida(linha))}`),
      campo.elemento,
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

export default { abrirEdicaoDeQuantidadeTotal, gravarQuantidade, lerQuantidade };
