import { abrirModal } from '../../components/ui/Modal.js';
import { campoArea, campoCheckbox, campoSelecao } from '../../components/ui/campos.js';
import { icone } from '../../components/ui/icones.js';
import { el } from '../../utils/dom.js';
import { inteiro } from '../../utils/format.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import { usuarios as usuariosApi } from '../../services/api/usuariosApi.js';
import { listarTudo } from '../../services/api/listagemCompleta.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import { mensagemDoErro } from '../../services/erros.js';
import { acaoDoSetor, percentualDoSetor } from './detalheSetoresRegras.js';
import {
  abrirFormularioSetor, podeGerirSetores, removerSetor, usaRack,
} from './setorFormulario.js';
import { rotuloSetor } from '../../utils/setores.js';

/**
 * Cartão "Setores" do detalhe da auditoria (setores atribuídos).
 *
 * Substitui o cartão "Áreas de contagem" e o que a equipe mostrava de setor:
 * cada setor com quem o conta, em que pé está e — conforme a fase — a ação que
 * o Gestor pode fazer ali. Antes do início ele ajusta quem conta (a lista
 * inteira); depois do início a divisão é fixa, só se TROCA um auditor, com
 * motivo (falta no dia). O que já foi contado continua valendo.
 */

const ROTULO_PARTE = { PENDENTE: 'Não começou', EM_CONTAGEM: 'Contando', CONCLUIDA: 'Terminou' };
const CLASSE_PARTE = { PENDENTE: 'neutro', EM_CONTAGEM: 'info', CONCLUIDA: 'ok' };

/** Candidatos a auditor: ativos e sem os Gestores de Loja (backend recusa). */
async function carregarUsuarios() {
  const data = await listarTudo(usuariosApi.listar, { ativo: true });
  return data.filter((u) => !u.vinculos?.some((v) => v.perfil === 'GESTOR_LOJA'))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

/**
 * @param {object} a auditoria (GET /auditorias/:id)
 * @param {object[]|null} progresso `GET /contagem/areas` (`areas`), ou `null` sem contagem
 * @param {() => Promise<void>} aoMudar recarrega a tela
 */
export function detalheSetores(a, progresso, aoMudar) {
  const setores = a.areas.filter((s) => !s.padrao);
  const porId = new Map((progresso ?? []).map((l) => [String(l.area_id ?? l.id), l]));
  const podeGerir = podeGerirSetores(a);

  return el('section', { class: 'cartao aud-det__card aud-setores-det', 'data-passo': 'setores' }, [
    el('div', { class: 'cartao__cabecalho' }, [
      el('h2', { class: 'cartao__titulo', style: { margin: '0' } }, 'Setores'),
      el('span', { class: 'sub' }, `${inteiro(setores.length)} ${setores.length === 1 ? 'setor' : 'setores'}`),
      podeGerir
        ? el('button', {
            class: 'btn btn--secundario btn--pequeno', type: 'button',
            onclick: () => abrirFormularioSetor({ auditoriaId: a.id, comRack: usaRack(a), aoSalvar: aoMudar }),
          }, [icone('adicionar', { tamanho: 14 }), ' Adicionar setor'])
        : null,
    ]),
    setores.length
      ? el('ul', { class: 'sd-lista' }, setores.map((s) =>
        linhaDoSetor(a, s, porId.get(String(s.id)), aoMudar, podeGerir)))
      : el('p', { class: 'sub' }, 'Nenhum setor ainda. Auditor e gestor podem criar setores até a auditoria encerrar.'),
  ]);
}

function linhaDoSetor(a, setor, linha, aoMudar, podeGerir) {
  const acao = acaoDoSetor(a, setor, sessao.pode.bind(sessao));
  const pct = percentualDoSetor(linha);
  return el('li', { class: 'sd-setor' }, [
    el('div', { class: 'sd-setor__topo' }, [
      el('strong', {}, rotuloSetor(setor)),
      setor.status === 'CONCLUIDA' ? el('span', { class: 'selo selo--ok' }, 'Concluído') : null,
      podeGerir
        ? el('span', { class: 'sd-setor__acoes' }, [
            el('button', {
              class: 'btn-icone', type: 'button',
              'aria-label': `Editar ${rotuloSetor(setor)}`, title: 'Editar o nome do setor',
              onclick: () => abrirFormularioSetor({
                auditoriaId: a.id, setor, comRack: usaRack(a), aoSalvar: aoMudar,
              }),
            }, icone('editar', { tamanho: 16 })),
            el('button', {
              class: 'btn-icone btn-icone--perigo', type: 'button',
              'aria-label': `Apagar ${rotuloSetor(setor)}`, title: setor.tipo === 'CAIXA' ? 'Apagar caixa' : 'Apagar setor',
              onclick: () => removerSetor({ auditoriaId: a.id, setor, aoSalvar: aoMudar }),
            }, icone('excluir', { tamanho: 16 })),
          ])
        : null,
    ]),
    pct === null ? null : el('div', { class: 'sd-barra', role: 'img', 'aria-label': `${pct}% contado` }, [
      el('span', { class: 'sd-barra__cheia', style: { width: `${pct}%` } }),
      el('span', { class: 'sd-barra__texto' }, `${pct}%`),
    ]),
    el('div', { class: 'sd-chips' }, (setor.auditores ?? []).length
      ? setor.auditores.map((x) => el('span', { class: `selo selo--${CLASSE_PARTE[x.status] ?? 'neutro'}` },
        `${x.nome} · ${ROTULO_PARTE[x.status] ?? x.status}`))
      : [el('span', { class: 'sub' }, 'Ninguém bipou ainda.')]),
    acao ? el('button', {
      class: 'btn btn--secundario btn--pequeno', type: 'button',
      onclick: () => (acao === 'definir' ? abrirDefinir(a, setor, aoMudar) : abrirTroca(a, setor, aoMudar)),
    }, [icone('usuarios', { tamanho: 14 }), acao === 'definir' ? ' Sugerir auditores' : ' Trocar auditor']) : null,
  ].filter(Boolean));
}

/** Antes do início: marca quem conta o setor. */
async function abrirDefinir(a, setor, aoMudar) {
  let usuarios;
  try { usuarios = await carregarUsuarios(); } catch (erro) {
    toast.erro(mensagemDoErro(erro, 'Não foi possível carregar a lista de usuários.'));
    return;
  }
  const marcados = new Set((setor.auditores ?? []).map((x) => String(x.usuario_id)));
  const caixas = usuarios.map((u) => ({
    id: String(u.id),
    campo: campoCheckbox({ rotulo: u.nome, nome: `aud_${u.id}`, valor: marcados.has(String(u.id)), dica: u.email }),
  }));
  const aviso = el('p', { class: 'campo-erro', role: 'alert', hidden: true });

  abrirModal({
    titulo: `Auditores de ${setor.nome}`,
    descricao: 'Um setor pode ter vários auditores. Depois que a contagem começar só será possível trocar.',
    conteudo: el('div', { class: 'pilha pilha--compacta' }, [
      aviso,
      el('div', { class: 'aud-equipe__lista' }, caixas.map((c) => c.campo.elemento)),
    ]),
    acoes: [
      { rotulo: 'Cancelar' },
      {
        rotulo: 'Salvar', classe: 'btn--primario', fechaAoConcluir: false,
        executar: async ({ fechar }) => {
          const ids = caixas.filter((c) => c.campo.valor()).map((c) => c.id);
          if (!ids.length) { aviso.textContent = 'Escolha ao menos um auditor.'; aviso.hidden = false; return; }
          try {
            await auditorias.definirAuditoresDoSetor(a.id, setor.id, ids);
            toast.sucesso(`Auditores de ${setor.nome} atualizados.`);
            fechar();
            await aoMudar();
          } catch (erro) {
            aviso.textContent = mensagemDoErro(erro, 'Não foi possível salvar.');
            aviso.hidden = false;
          }
        },
      },
    ],
  });
}

/** Depois do início: tira um auditor e põe outro, com motivo. */
async function abrirTroca(a, setor, aoMudar) {
  let usuarios;
  try { usuarios = await carregarUsuarios(); } catch (erro) {
    toast.erro(mensagemDoErro(erro, 'Não foi possível carregar a lista de usuários.'));
    return;
  }
  const noSetor = new Set(setor.auditores.map((x) => String(x.usuario_id)));
  const sai = campoSelecao({
    rotulo: 'Quem sai', nome: 'sai', obrigatorio: true, vazio: 'Escolha quem sai do setor',
    opcoes: setor.auditores.filter((x) => x.status !== 'CONCLUIDA')
      .map((x) => ({ valor: x.usuario_id, rotulo: x.nome })),
  });
  const entra = campoSelecao({
    rotulo: 'Quem entra', nome: 'entra', obrigatorio: true, vazio: 'Escolha quem assume',
    opcoes: usuarios.filter((u) => !noSetor.has(String(u.id))).map((u) => ({ valor: u.id, rotulo: u.nome })),
  });
  const motivo = campoArea({
    rotulo: 'Motivo da troca (opcional)', nome: 'motivo', linhas: 3,
    dica: 'Fica registrado. O que já foi contado continua valendo.',
  });

  abrirModal({
    titulo: `Trocar auditor em ${setor.nome}`,
    conteudo: el('div', { class: 'formulario' }, [sai.elemento, entra.elemento, motivo.elemento]),
    acoes: [
      { rotulo: 'Cancelar' },
      {
        rotulo: 'Trocar', classe: 'btn--primario', fechaAoConcluir: false,
        executar: async ({ fechar }) => {
          if (!sai.valor()) { sai.definirErro('Escolha quem sai.'); return; }
          if (!entra.valor()) { entra.definirErro('Escolha quem entra.'); return; }
          try {
            await auditorias.trocarAuditorDoSetor(a.id, setor.id, {
              sai_usuario_id: sai.valor(), entra_usuario_id: entra.valor(),
              ...(motivo.valor().trim() ? { motivo: motivo.valor().trim() } : {}),
            });
            toast.sucesso(`Auditor trocado em ${setor.nome}.`);
            fechar();
            await aoMudar();
          } catch (erro) {
            motivo.definirErro(mensagemDoErro(erro, 'Não foi possível trocar o auditor.'));
          }
        },
      },
    ],
  });
}

export default { detalheSetores };
