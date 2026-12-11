import { el } from '../../utils/dom.js';
import { abrirModal, confirmar } from '../../components/ui/Modal.js';
import { campoTexto } from '../../components/ui/campos.js';
import toast from '../../components/ui/Toast.js';
import appStore from '../../core/store.js';
import sessao from '../../services/sessao.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import { STATUS_SETORES_EDITAVEIS, ehLojaVD, rotuloSetor } from '../../utils/setores.js';

/**
 * Criar, editar e remover setor (setores livres, 03/11/2026).
 *
 * Auditor e gestor fazem isso no dia, até a auditoria encerrar. O setor é a
 * RACK/COLUNA (um campo só desde 18/11/2026; o valor é o `nome`) e a linha é
 * opcional. Setores antigos com rack separado continuam aparecendo como eram.
 */

/** O rack só existe na auditoria de loja VD. */
export const usaRack = (auditoria) => ehLojaVD(auditoria?.loja?.canal);

/** Quem pode mexer nos setores desta auditoria, agora. */
export function podeGerirSetores(auditoria) {
  return Boolean(auditoria?.setores_livres)
    && (sessao.pode('auditoria.setor_gerir') || sessao.pode('auditoria.editar'))
    && STATUS_SETORES_EDITAVEIS.includes(auditoria.status);
}

/**
 * Abre o "Adicionar" (ou o "Editar"). Sem `setor`, cria: antes pergunta se é um
 * SETOR (rack/coluna e linha) ou uma CAIXA (só o número). Com `setor`,
 * edita direto o formulário do tipo dele. `aoSalvar(areas)` recebe a lista nova.
 */
export function abrirFormularioSetor({ auditoriaId, setor = null, comRack = false, aoSalvar }) {
  // A fila offline guarda o id do SERVIDOR em cada leitura: um setor criado sem
  // rede teria id local e derrubaria o envio do lote inteiro.
  if (!setor && appStore.get('online') === false) {
    toast.aviso('Sem conexão: para criar um setor é preciso estar on-line. As leituras já feitas continuam guardadas.');
    return;
  }
  const abrir = (tipo) => (tipo === 'CAIXA'
    ? abrirFormularioCaixa({ auditoriaId, setor, aoSalvar })
    : abrirFormularioDeSetor({ auditoriaId, setor, comRack, aoSalvar }));

  if (setor) { abrir(setor.tipo); return; }
  abrirEscolhaDoTipo(abrir);
}

/** O popup do "Adicionar": dois botões, setor ou caixa. */
function abrirEscolhaDoTipo(aoEscolher) {
  const opcao = (tipo, titulo, dica) => el('button', {
    type: 'button',
    class: 'btn btn--secundario escolha-tipo__opcao',
    'data-tipo': tipo,
    onclick: () => { modal.fechar(); aoEscolher(tipo); },
  }, [el('strong', {}, titulo), el('span', { class: 'escolha-tipo__dica' }, dica)]);

  const modal = abrirModal({
    titulo: 'Adicionar',
    descricao: 'O que você vai contar?',
    largura: '28rem',
    conteudo: el('div', { class: 'escolha-tipo' }, [
      opcao('SETOR', 'Setor', 'Com o nome que você quiser.'),
      opcao('CAIXA', 'Caixa', 'Qualquer identificação, sem limite.'),
    ]),
    acoes: [{ rotulo: 'Cancelar' }],
  });
}

/** Caixa: qualquer caractere (letras, números, espaço, hífen…), sem limite de tamanho. */
function abrirFormularioCaixa({ auditoriaId, setor = null, aoSalvar }) {
  const numero = campoTexto({
    rotulo: 'Identificação da caixa',
    nome: 'caixa',
    valor: setor?.nome ?? '',
    obrigatorio: true,
    autocapitalize: 'characters',
    dica: 'Pode usar letras, números, espaço, hífen… (ex.: 5, A12 ou CX-3).',
  });

  const salvar = async ({ fechar }) => {
    const nome = numero.valor();
    if (!nome) { numero.definirErro('Informe a identificação da caixa.'); return; }
    numero.definirErro(null);
    try {
      const resposta = setor
        ? await auditorias.editarSetor(auditoriaId, setor.id, { nome })
        : await auditorias.criarArea(auditoriaId, { nome, tipo: 'CAIXA' });
      toast.sucesso(setor ? 'Caixa atualizada.' : `Caixa ${nome} criada.`);
      fechar();
      aoSalvar?.(resposta?.data ?? []);
    } catch (erro) {
      numero.definirErro(mensagemDoErro(erro, 'Não foi possível salvar a caixa.'));
    }
  };

  const modal = abrirModal({
    titulo: setor ? 'Editar caixa' : 'Adicionar caixa',
    descricao: 'Qualquer pessoa da equipe pode bipar em qualquer caixa.',
    conteudo: el('form', {
      class: 'formulario',
      onsubmit: (e) => { e.preventDefault(); modal.botoes[1]?.click(); },
    }, [numero.elemento]),
    acoes: [
      { rotulo: 'Cancelar' },
      { rotulo: setor ? 'Salvar' : 'Adicionar', classe: 'btn--primario', fechaAoConcluir: false, executar: salvar },
    ],
  });
  numero.input.focus();
}

/**
 * Setor: um campo só, o NOME DO SETOR (24/11/2026). Rack, coluna e linha foram unificados: a pessoa
 * digita o que quiser (qualquer caractere, sem limite de tamanho). Setor antigo que tinha linha ou
 * rack já teve tudo junto no nome pela migration 060.
 */
function abrirFormularioDeSetor({ auditoriaId, setor = null, aoSalvar }) {
  const coluna = campoTexto({
    rotulo: 'Nome do setor',
    nome: 'nome_setor',
    valor: setor?.nome ?? '',
    obrigatorio: true,
    dica: 'Qualquer nome: "Corredor 3", "Vitrine · prateleira A"…',
  });

  const salvar = async ({ fechar }) => {
    const nome = coluna.valor();
    if (!nome) { coluna.definirErro('Informe o nome do setor.'); return; }
    coluna.definirErro(null);
    const dados = { nome };
    try {
      const resposta = setor
        ? await auditorias.editarSetor(auditoriaId, setor.id, dados)
        : await auditorias.criarArea(auditoriaId, dados);
      toast.sucesso(setor ? 'Setor atualizado.' : `Setor ${rotuloSetor({ ...dados })} criado.`);
      fechar();
      aoSalvar?.(resposta?.data ?? []);
    } catch (erro) {
      coluna.definirErro(mensagemDoErro(erro, 'Não foi possível salvar o setor.'));
    }
  };

  const modal = abrirModal({
    titulo: setor ? 'Editar setor' : 'Adicionar setor',
    descricao: 'Qualquer pessoa da equipe pode bipar em qualquer setor.',
    conteudo: el('form', {
      class: 'formulario',
      onsubmit: (e) => { e.preventDefault(); modal.botoes[1]?.click(); },
    }, [coluna.elemento]),
    acoes: [
      { rotulo: 'Cancelar' },
      { rotulo: setor ? 'Salvar' : 'Adicionar', classe: 'btn--primario', fechaAoConcluir: false, executar: salvar },
    ],
  });
  coluna.input.focus();
}

/**
 * Apaga o setor ou a caixa depois de confirmar (RN-64). Tudo que foi bipado nele sai junto, e a
 * confirmação avisa disso quando há leitura. Não tem como desfazer.
 */
export async function removerSetor({ auditoriaId, setor, aoSalvar }) {
  const caixa = setor.tipo === 'CAIXA';
  const comLeituras = Number(setor.skus_contados) > 0 || (setor.auditores ?? []).length > 0;
  const ok = await confirmar({
    titulo: caixa ? 'Apagar caixa' : 'Apagar setor',
    mensagem: `Apagar ${caixa ? 'a' : 'o setor'} ${rotuloSetor(setor)}?`
      + (comLeituras
        ? ` Tudo o que foi bipado ${caixa ? 'nela' : 'nele'} será apagado junto e isso não pode ser desfeito.`
        : ' Ninguém bipou aqui ainda.'),
    rotuloConfirmar: 'Apagar',
    perigo: true,
  });
  if (!ok) return;
  try {
    const resposta = await auditorias.removerArea(auditoriaId, setor.id);
    toast.sucesso(caixa ? 'Caixa apagada.' : 'Setor apagado.');
    aoSalvar?.(resposta?.data ?? []);
  } catch (erro) {
    toast.erro(mensagemDoErro(erro, 'Não foi possível apagar.'));
  }
}

export default { podeGerirSetores, abrirFormularioSetor, removerSetor, usaRack };
