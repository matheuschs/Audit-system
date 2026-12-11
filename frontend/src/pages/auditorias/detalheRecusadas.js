import { abrirModal } from '../../components/ui/Modal.js';
import { campoArea } from '../../components/ui/campos.js';
import { el } from '../../utils/dom.js';
import { dataHora, inteiro } from '../../utils/format.js';
import contagemApi from '../../services/api/contagemApi.js';
import toast from '../../components/ui/Toast.js';
import { mensagemDoErro } from '../../services/erros.js';
import { rotuloSetor } from '../../utils/setores.js';
import {
  MOTIVO_MINIMO, deveRecarregar, mensagemBloqueioDoServidor, mensagemErroDaDecisao, motivoValido,
} from '../../services/offline/politicaRecusadas.js';

/**
 * Cartão "Leituras recusadas" do detalhe da auditoria (RN-70).
 *
 * Só existe quando há leitura ABERTA: o aparelho teve a leitura recusada (setor
 * apagado, contagem fechada...) e subiu para cá em vez de perdê-la. Quem tem
 * `auditoria.analisar` ou `finalizar_contagem` vincula a um setor aberto ou
 * descarta com motivo. Enquanto houver uma, finalizar a contagem fica bloqueado.
 * Só o que o aparelho leu: nada de saldo, custo ou divergência (RN-07).
 */

/** Setores que ainda aceitam leitura. Com setores atribuídos, a área geral não conta. */
export function setoresParaVincular(auditoria) {
  return (auditoria.areas ?? []).filter((s) => s.status !== 'CONCLUIDA' && !(auditoria.setores_atribuidos && s.padrao));
}

/** Busca as abertas; falha de rede ou de permissão apenas esconde o cartão. */
export async function carregarRecusadasAbertas(auditoriaId) {
  try {
    const { data } = await contagemApi.listarLeiturasRecusadas(auditoriaId, { estado: 'ABERTA' });
    return data ?? [];
  } catch {
    return [];
  }
}

export function detalheRecusadas(auditoria, itens, aoMudar) {
  if (!itens.length) return null;
  const setores = setoresParaVincular(auditoria);

  return el('section', {
    class: 'cartao aud-det__card recusadas-det', 'data-passo': 'recusadas', role: 'region', 'aria-label': 'Leituras recusadas',
  }, [
    el('div', { class: 'cartao__cabecalho' }, [
      el('h2', { class: 'cartao__titulo', style: { margin: '0' } }, 'Leituras recusadas'),
      el('span', { class: 'sub' }, `${inteiro(itens.length)} ${itens.length === 1 ? 'aberta' : 'abertas'}`),
    ]),
    el('p', { class: 'aviso aviso--atencao' }, [
      `${mensagemBloqueioDoServidor(itens.length)} `,
      'Decida cada uma para poder finalizar a contagem.',
    ]),
    el('ul', { class: 'lista-simples recusadas-det__lista' }, itens.map((i) => linha(auditoria, i, setores, aoMudar))),
  ]);
}

function linha(auditoria, item, setores, aoMudar) {
  const setorOriginal = item.setor?.nome
    ? `${item.setor.nome}${item.setor.existe === false ? ' (setor apagado)' : ''}`
    : 'sem setor';
  const preferido = item.setor?.existe !== false && item.setor?.id
    && setores.some((s) => String(s.id) === String(item.setor.id)) ? String(item.setor.id) : '';

  const seletor = el('select', { class: 'campo', 'aria-label': `Setor para vincular a leitura ${item.codigo_lido}` }, [
    el('option', { value: '' }, 'Escolha o setor'),
    ...setores.map((s) => el('option', { value: String(s.id) }, rotuloSetor(s))),
  ]);
  seletor.value = preferido;

  const vincular = el('button', {
    class: 'btn btn--primario', type: 'button',
    onclick: async () => {
      if (!seletor.value) { toast.aviso('Escolha o setor para vincular a leitura.'); return; }
      vincular.disabled = true;
      try {
        await contagemApi.vincularLeituraRecusada(auditoria.id, item.id, seletor.value);
        toast.sucesso('Leitura vinculada ao setor.');
        await aoMudar();
      } catch (erro) {
        toast.erro(mensagemErroDaDecisao(erro, 'vincular'));
        if (deveRecarregar(erro)) await aoMudar();
        else vincular.disabled = false;
      }
    },
  }, 'Vincular a setor');

  return el('li', { class: 'recusada-item recusada-item--gestor' }, [
    el('div', { class: 'recusada-item__topo' }, [
      el('strong', { class: 'mono' }, item.codigo_lido),
      el('span', { class: 'sub' }, `Quantidade ${item.quantidade}`),
    ]),
    el('span', { class: 'sub' }, `Bipado por ${item.usuario?.nome ?? 'auditor'} · ${dataHora(item.lido_em)}`),
    el('span', { class: 'sub' }, `Setor original: ${setorOriginal}`),
    el('span', { class: 'sub' }, `Motivo: ${item.mensagem_recusa ?? item.motivo_recusa}`),
    el('div', { class: 'recusada-acoes' }, [
      seletor,
      vincular,
      el('button', {
        class: 'btn btn--secundario', type: 'button',
        onclick: () => abrirDescarte(auditoria, item, aoMudar),
      }, 'Descartar'),
    ]),
  ]);
}

function abrirDescarte(auditoria, item, aoMudar) {
  const motivo = campoArea({
    rotulo: 'Motivo do descarte', nome: 'motivo', linhas: 3, obrigatorio: true,
    dica: `Mínimo de ${MOTIVO_MINIMO} caracteres. Fica registrado na trilha.`,
  });

  abrirModal({
    titulo: 'Descartar leitura recusada',
    descricao: `A leitura ${item.codigo_lido} (quantidade ${item.quantidade}) não entrará na contagem. Confirma?`,
    conteudo: el('div', { class: 'formulario' }, [motivo.elemento]),
    acoes: [
      { rotulo: 'Cancelar' },
      {
        rotulo: 'Descartar leitura', classe: 'btn--perigo', fechaAoConcluir: false,
        executar: async ({ fechar }) => {
          if (!motivoValido(motivo.valor())) {
            motivo.definirErro(`Informe o motivo com pelo menos ${MOTIVO_MINIMO} caracteres.`);
            return;
          }
          motivo.definirErro(null);
          try {
            await contagemApi.descartarLeituraRecusada(auditoria.id, item.id, motivo.valor());
            toast.sucesso('Leitura descartada.');
            fechar();
            await aoMudar();
          } catch (erro) {
            motivo.definirErro(mensagemErroDaDecisao(erro, 'descartar') || mensagemDoErro(erro));
            if (deveRecarregar(erro)) { fechar(); await aoMudar(); }
          }
        },
      },
    ],
  });
}

export default { detalheRecusadas, carregarRecusadasAbertas, setoresParaVincular };
