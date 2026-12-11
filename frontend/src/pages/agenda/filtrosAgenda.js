import { campoSelecao } from '../../components/ui/campos.js';
import { abrirDrawer } from '../../components/ui/Drawer.js';
import { icone } from '../../components/ui/icones.js';
import { el } from '../../utils/dom.js';
import { rotuloSituacao, rotuloTipo } from '../../utils/format.js';

const OPCOES_TIPO = ['GERAL', 'PARCIAL', 'CICLICA', 'DIRIGIDA']
  .map((valor) => ({ valor, rotulo: rotuloTipo(valor) }));

const OPCOES_SITUACAO = ['AGENDADA', 'EM_ANDAMENTO', 'ATRASADA', 'CONCLUIDA', 'CANCELADA']
  .map((valor) => ({ valor, rotulo: rotuloSituacao(valor) }));

const CHAVES = ['loja_id', 'auditor_id', 'gestor_id', 'situacao', 'tipo'];

/**
 * Filtros da Agenda — botão "Filtros" na toolbar que abre um drawer, não mais
 * uma barra sempre visível: numa tela pensada para caber sem rolagem, uma
 * barra permanente custava uma linha inteira de altura mesmo quando ninguém
 * estava filtrando nada. O botão mostra a contagem ativa ("Filtros (3)"), o
 * mesmo número que `barraFiltros` mostrava por extenso antes.
 *
 * As opções de Loja/Auditor/Gestor vêm SEMPRE de `/agenda/opcoes` (nunca de
 * `lojasApi`/`usuariosApi`) — DIRETORIA e GESTOR_LOJA não têm
 * `loja.listar`/`usuario.listar`, e a lista já vem derivada do escopo do
 * próprio token (RN-35): um Gestor de Loja nunca vê, nem consegue selecionar,
 * uma loja que não é a dele — não porque o campo esconda a opção, mas porque
 * ela nunca chega a existir na lista.
 */
export function filtrosAgenda({ filtros, opcoes, aoAplicar, aoLimpar }) {
  const loja = campoSelecao({
    rotulo: 'Loja', nome: 'loja_id', vazio: 'Todas as lojas', valor: filtros.loja_id,
    opcoes: opcoes.lojas.map((l) => ({ valor: l.id, rotulo: `${l.codigo_loja} — ${l.nome_loja}` })),
  });
  const auditor = campoSelecao({
    rotulo: 'Auditor', nome: 'auditor_id', vazio: 'Todos os auditores', valor: filtros.auditor_id,
    opcoes: opcoes.auditores.map((u) => ({ valor: u.id, rotulo: u.nome })),
  });
  const gestor = campoSelecao({
    rotulo: 'Gestor', nome: 'gestor_id', vazio: 'Todos os gestores', valor: filtros.gestor_id,
    opcoes: opcoes.gestores.map((u) => ({ valor: u.id, rotulo: u.nome })),
  });
  const situacao = campoSelecao({
    rotulo: 'Situação', nome: 'situacao', vazio: 'Todas as situações',
    valor: filtros.situacao, opcoes: OPCOES_SITUACAO,
  });
  const tipo = campoSelecao({
    rotulo: 'Tipo', nome: 'tipo', vazio: 'Todos os tipos', valor: filtros.tipo, opcoes: OPCOES_TIPO,
  });

  const campos = { loja_id: loja, auditor_id: auditor, gestor_id: gestor, situacao, tipo };
  for (const [chave, campo] of Object.entries(campos)) {
    campo.input.addEventListener('change', () => aoAplicar(chave, campo.valor()));
  }

  // Só entra o campo que este perfil consegue de fato preencher: um select
  // com uma única opção ("Todas as lojas" + a própria loja do Gestor de Loja)
  // ocupa espaço sem oferecer escolha nenhuma.
  const visiveis = [];
  if (opcoes.lojas.length > 1) visiveis.push(loja.elemento);
  if (opcoes.auditores.length > 1) visiveis.push(auditor.elemento);
  if (opcoes.gestores.length > 1) visiveis.push(gestor.elemento);
  visiveis.push(situacao.elemento, tipo.elemento);

  const contador = () => CHAVES.map((k) => filtros[k]).filter((v) => v !== '' && v != null).length;

  const rotuloBotao = () => {
    const n = contador();
    return n > 0 ? `Filtros (${n})` : 'Filtros';
  };

  const rotuloEl = el('span', {}, rotuloBotao());
  const botao = el('button', {
    class: 'btn btn--secundario', type: 'button',
    onclick: () => abrirDrawerFiltros(),
  }, [icone('filtrar', { tamanho: 16 }), rotuloEl]);

  function atualizar() {
    const n = contador();
    botao.classList.toggle('btn--filtros-ativos', n > 0);
    rotuloEl.textContent = rotuloBotao();
  }

  /**
   * "Aplicar" só FECHA o painel — cada campo já aplica no próprio `change`
   * (acima), então não existe um estado de rascunho para confirmar aqui. O
   * botão continua existindo porque é o fim natural do fluxo ("terminei de
   * filtrar"), não porque falta uma ação de commit.
   */
  function abrirDrawerFiltros() {
    const corpo = el('div', { class: 'pilha filtros-drawer' }, visiveis);

    abrirDrawer({
      titulo: 'Filtros',
      conteudo: corpo,
      acoes: [
        {
          rotulo: 'Limpar filtros',
          classe: 'btn--secundario',
          fechaAoConcluir: false,
          executar: () => {
            aoLimpar();
            atualizar();
          },
        },
        { rotulo: 'Aplicar', classe: 'btn--primario', valor: null },
      ],
    });
  }

  return { elemento: botao, atualizar, campos };
}

export default { filtrosAgenda };
