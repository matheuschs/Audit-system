import { el } from '../../utils/dom.js';
import { campoArea, campoCheckbox, campoSelecao, campoTexto } from '../../components/ui/campos.js';
import { icone } from '../../components/ui/icones.js';
import { campoLojaBusca } from '../dashboard/campoLojaBusca.js';
import { editorDeSetores, rotuloCurtoSetor } from './novaAuditoriaSetores.js';
import { data as formatarData } from '../../utils/format.js';

/**
 * Os 4 passos do wizard de Nova Auditoria — os 3 primeiros validados como
 * mockup em `/mockups/auditorias/nova` (aprovado); o passo "Equipe" veio
 * depois, quando `POST /auditorias` passou a aceitar `auditores`.
 *
 * Equipe no cadastro é o que faz a auditoria nascer AGENDADA: loja + data já
 * vêm do passo 1, e com ao menos um auditor o backend agenda na criação
 * (`auditoriaService.criar`). Sem auditor ela nasce RASCUNHO — ainda dá para
 * importar o saldo, só não dá para iniciar a contagem. Quem cria já entra
 * como gestor automaticamente (efeito do backend, não campo de formulário).
 *
 * Diferença da versão de mockup: cada passo aqui devolve também os OBJETOS
 * de campo (`{elemento, input, valor(), definirErro()}`), não só o elemento
 * visual — é o que permite `AuditoriaNovaPage.js` aplicar
 * `erro.detalhes[{campo,mensagem}]` da API em qualquer campo, de qualquer
 * passo, exatamente como a versão anterior (formulário único) já fazia com
 * `aplicarErrosDaApi`. Sem isso, um erro de validação do backend não teria
 * onde aparecer.
 */

export const PASSOS = ['Dados gerais', 'Escopo', 'Equipe', 'Confirmação'];

/** Passo 1 — os campos que o backend REALMENTE exige ou aceita na criação:
 * loja, tipo, categoria (só se cíclica), data e hora previstas.
 * @param {object[]} lojas [{id, codigo_loja, nome_loja}]
 * @param {{valor,rotulo}[]} tipos os 4 tipos reais
 * @param {string[]} categorias nomes de categoria de produto DA LOJA ESCOLHIDA
 *        (catálogo de produtos é por loja — `GET /produtos/categorias?loja_id=`)
 * @param {() => void} aoMudarLoja chamado quando a loja muda, ANTES de
 *        `aoMudar()` — a página busca as categorias da nova loja e redesenha
 *        este passo inteiro, então nenhum outro efeito deste campo precisa
 *        rodar aqui.
 */
export function passoDadosGerais(estado, aoMudar, { lojas, tipos, categorias, aoMudarLoja }) {
  const campos = {};

  // Pesquisável pelo código ou pelo nome, com o canal (LJ/VD) ao lado de cada loja.
  campos.loja_id = campoLojaBusca({
    valor: estado.loja_id, lojas, obrigatorio: true,
  });
  campos.tipo = campoSelecao({
    rotulo: 'Tipo de auditoria', nome: 'tipo', valor: estado.tipo,
    opcoes: tipos,
  });

  // O campo de categoria só existe no DOM quando o tipo é CICLICA — o backend
  // PROÍBE mandar `categorias` para os outros três tipos, então nem faz
  // sentido o campo captar um valor que seria rejeitado.
  const areaCategoria = el('div', { class: 'campo-grupo' });
  function montarCategoria() {
    areaCategoria.replaceChildren();
    delete campos.categorias;
    if (estado.tipo !== 'CICLICA') return;
    campos.categorias = campoSelecao({
      rotulo: 'Categoria', nome: 'categorias', obrigatorio: true,
      valor: estado.categorias?.[0] ?? '',
      vazio: categorias.length ? 'Selecione a categoria' : 'Nenhuma categoria cadastrada',
      opcoes: categorias.map((c) => ({ valor: c, rotulo: c })),
      dica: 'Auditoria cíclica audita só os produtos desta categoria.',
    });
    campos.categorias.input.addEventListener('change', () => {
      estado.categorias = campos.categorias.valor() ? [campos.categorias.valor()] : [];
      aoMudar();
    });
    areaCategoria.append(campos.categorias.elemento);
  }
  montarCategoria();

  campos.data_prevista = campoTexto({
    rotulo: 'Data prevista', nome: 'data_prevista', tipo: 'date',
    obrigatorio: true, valor: estado.data_prevista,
  });
  // Sem horário previsto (04/11/2026): os horários de início e término são
  // registrados sozinhos, quando cada etapa acontece.

  campos.loja_id.input.addEventListener('change', () => {
    estado.loja_id = campos.loja_id.valor();
    aoMudarLoja();
  });
  campos.tipo.input.addEventListener('change', () => {
    estado.tipo = campos.tipo.valor();
    // Trocar de tipo esvazia a categoria escolhida — só faz sentido para
    // CICLICA, e um valor "fantasma" de um tipo anterior não deve sobreviver
    // à troca (o backend rejeitaria `categorias` presente com outro tipo).
    if (estado.tipo !== 'CICLICA') estado.categorias = [];
    montarCategoria();
    aoMudar();
  });
  campos.data_prevista.input.addEventListener('change', () => {
    estado.data_prevista = campos.data_prevista.valor(); aoMudar();
  });

  const elemento = el('div', { class: 'formulario__grade' }, [
    campos.loja_id.elemento, campos.tipo.elemento,
    campos.data_prevista.elemento, areaCategoria,
  ]);

  return { elemento, campos };
}

/** Passo 2 — descrição curta, setores (opcionais) e observações mais longas.
 * Nenhum destes é obrigatório no backend. */
export function passoEscopo(estado, aoMudar, { comRack = false } = {}) {
  const campos = {};

  campos.descricao = campoTexto({
    rotulo: 'Descrição', nome: 'descricao', valor: estado.descricao,
    dica: 'Opcional. Ex.: "Inventário trimestral".',
  });
  // Toda auditoria é contada por setores (não há "loja inteira"); cadastrá-los
  // agora é opcional — a equipe também cria setores no dia.
  const areaSetores = el('div', { class: 'campo-grupo' }, [
    el('span', { class: 'rotulo' }, 'Setores (opcional)'),
    el('span', { class: 'campo-dica' },
      'Dê um nome a cada setor, como quiser (ex.: "Corredor 3 · prateleira A"). Qualquer pessoa da equipe bipa em qualquer setor.'),
    editorDeSetores(estado, aoMudar, { comRack }),
  ]);
  campos.observacoes = campoArea({
    rotulo: 'Observações', nome: 'observacoes', linhas: 4, valor: estado.observacoes,
    dica: 'Opcional. Contexto adicional para quem for conduzir a auditoria.',
  });

  campos.descricao.input.addEventListener('input', () => { estado.descricao = campos.descricao.valor(); aoMudar(); });
  campos.observacoes.input.addEventListener('input', () => {
    estado.observacoes = campos.observacoes.valor(); aoMudar();
  });

  const elemento = el('div', { class: 'pilha' }, [
    campos.descricao.elemento, areaSetores, campos.observacoes.elemento,
  ]);

  return { elemento, campos };
}

/** Padrão do "Eu mesmo conduzo a contagem" (RN-71): marcado só enquanto ninguém mais foi escolhido. */
export function conduzirSozinhoPorPadrao(podeConduzir) {
  return Boolean(podeConduzir);
}

/**
 * Grava os auditores escolhidos. Ao escolher o primeiro outro auditor a caixa "Eu mesmo conduzo"
 * desmarca (quem monta uma equipe não entra nela como auditor sem querer); a pessoa pode remarcar.
 */
export function aoEscolherAuditores(estado, auditores) {
  const jaHaviaOutro = estado.auditores.length > 0;
  estado.auditores = auditores;
  if (!jaHaviaOutro && auditores.length > 0) estado.conduzir_sozinho = false;
}

/**
 * Passo 3 — auditores da equipe. Lista de caixas de seleção com busca por
 * nome/e-mail: a lista de usuários ativos pode passar de cem, e um `<select
 * multiple>` esconde quem já está marcado.
 *
 * @param {object[]} usuarios usuários ativos (`GET /usuarios?ativo=true`),
 *        já sem os Gestores de Loja — esse perfil só participa como
 *        Responsável da loja, nunca como auditor (backend recusa).
 * @param {string|null} usuarioAtualId quem está criando: já entra como
 *        gestor; marcar a si mesmo como auditor é permitido mas raro, então
 *        só aparece em último na lista.
 */
export function passoEquipe(estado, aoMudar, { usuarios, usuarioAtualId, podeConduzir = false }) {
  // Setores livres: a equipe é uma só — qualquer auditor bipa em qualquer setor.
  const campos = {};
  const marcados = new Set(estado.auditores.map(String));

  // Uma pessoa só pode conduzir e contar (RN-71): quem tem permissão de contar se inclui por aqui,
  // e some da lista abaixo para não aparecer duas vezes.
  const euConduzo = podeConduzir ? campoCheckbox({
    rotulo: 'Eu mesmo conduzo a contagem', nome: 'conduzir_sozinho', valor: Boolean(estado.conduzir_sozinho),
    dica: 'Você entra na equipe como auditor. Dá para incluir outras pessoas também.',
  }) : null;
  if (euConduzo) {
    euConduzo.input.addEventListener('change', () => {
      estado.conduzir_sozinho = euConduzo.valor();
      atualizarContador();
      aoMudar();
    });
  }

  const busca = campoTexto({
    rotulo: 'Buscar auditor', nome: 'busca_auditor', tipo: 'search',
    dica: 'Filtre por nome ou e-mail. Os marcados continuam marcados ao filtrar.',
  });

  const ordenados = usuarios.filter((u) => !podeConduzir || String(u.id) !== String(usuarioAtualId)).sort((a, b) => {
    const aEu = String(a.id) === String(usuarioAtualId);
    const bEu = String(b.id) === String(usuarioAtualId);
    if (aEu !== bEu) return aEu ? 1 : -1;
    return a.nome.localeCompare(b.nome, 'pt-BR');
  });

  const contador = el('p', { class: 'sub', 'aria-live': 'polite' });
  const atualizarContador = () => {
    const n = marcados.size + (estado.conduzir_sozinho ? 1 : 0);
    contador.textContent = n === 0
      ? 'Ninguém vai contar ainda. Sem quem conte a auditoria nasce como rascunho.'
      : `${n} ${n === 1 ? 'pessoa conta' : 'pessoas contam'} — a auditoria já nasce agendada.`;
  };

  const linhas = ordenados.map((u) => {
    const caixa = campoCheckbox({
      rotulo: u.nome, nome: `auditor_${u.id}`, valor: marcados.has(String(u.id)),
      dica: u.email,
    });
    caixa.input.addEventListener('change', () => {
      if (caixa.valor()) marcados.add(String(u.id));
      else marcados.delete(String(u.id));
      aoEscolherAuditores(estado, [...marcados]);
      euConduzo?.definir(estado.conduzir_sozinho);
      atualizarContador();
      aoMudar();
    });
    return { usuario: u, elemento: caixa.elemento };
  });

  const lista = el('div', { class: 'aud-equipe__lista', role: 'group', 'aria-label': 'Auditores' },
    linhas.map((l) => l.elemento));
  const vazio = el('p', { class: 'sub', hidden: true }, 'Nenhum usuário corresponde à busca.');

  const filtrar = () => {
    const termo = busca.valor().trim().toLowerCase();
    let visiveis = 0;
    for (const { usuario, elemento } of linhas) {
      const casa = !termo
        || usuario.nome.toLowerCase().includes(termo)
        || String(usuario.email ?? '').toLowerCase().includes(termo);
      elemento.hidden = !casa;
      if (casa) visiveis += 1;
    }
    vazio.hidden = visiveis > 0;
  };
  busca.input.addEventListener('input', filtrar);

  // `campos.auditores` existe para `aplicarErrosDaApi` ter onde pendurar um
  // erro de validação do campo `auditores` (ex.: id inválido).
  campos.auditores = {
    elemento: lista, input: busca.input, valor: () => estado.auditores,
    definirErro: (msg) => { contador.textContent = msg ?? ''; if (!msg) atualizarContador(); },
  };

  atualizarContador();

  const elemento = el('div', { class: 'pilha pilha--compacta' }, [
    euConduzo?.elemento,
    usuarios.length
      ? busca.elemento
      : el('p', { class: 'aviso aviso--atencao' },
        'Não foi possível carregar os usuários. Você pode criar a auditoria e montar a equipe na tela de detalhe.'),
    contador,
    lista,
    vazio,
  ]);

  return { elemento, campos };
}

/** Passo 4 — revisão final, mesmo conteúdo do painel lateral em formato de
 * leitura, mais o aviso sobre equipe e agendamento. */
export function passoConfirmacao(estado, lojas, tipos, usuarios = []) {
  const loja = lojas.find((l) => l.id === estado.loja_id);
  const tipo = tipos.find((t) => t.valor === estado.tipo);

  const itens = [
    ['Loja', loja ? `${loja.nome_loja} (${loja.codigo_loja})` : '—'],
    ['Tipo', tipo?.rotulo ?? '—'],
    ...(estado.tipo === 'CICLICA' && estado.categorias?.length
      ? [['Categoria', estado.categorias.join(', ')]] : []),
    ['Data prevista', estado.data_prevista ? formatarData(estado.data_prevista) : '—'],
    ['Setores', estado.setores.length
      ? estado.setores.map((s) => rotuloCurtoSetor(s)).join(', ')
      : 'Nenhum agora — a equipe cria no dia'],
    ['Auditores', nomesDosAuditores(estado, usuarios, { comigo: estado.conduzir_sozinho }) || '—'],
    ['Descrição', estado.descricao || '—'],
    ['Observações', estado.observacoes || '—'],
  ];
  const comEquipe = estado.auditores.length > 0 || Boolean(estado.conduzir_sozinho);

  return el('div', { class: 'pilha' }, [
    el('dl', { class: 'resumo aud-confirmacao' },
      itens.flatMap(([rotulo, valor]) => [
        el('dt', {}, rotulo),
        el('dd', {}, valor),
      ])),
    el('div', { class: 'aviso aviso--neutro aud-confirmacao__aviso' }, [
      icone('usuarios', { tamanho: 18 }),
      el('div', {}, comEquipe
        ? [
            el('strong', {}, 'A auditoria já nasce agendada.'),
            el('p', { class: 'sub' },
              'Loja, data e equipe estão definidas. Depois de criar, importe o saldo de ' +
              'estoque e inicie a contagem na tela de detalhe. Você entra como gestor responsável.'),
          ]
        : [
            el('strong', {}, 'Sem quem conte, a auditoria nasce como rascunho.'),
            el('p', { class: 'sub' },
              'Você entra como gestor responsável e já pode importar o saldo de estoque. ' +
              'Para iniciar a contagem, inclua ao menos uma pessoa que conte na equipe (pode ser você), pela tela de detalhe.'),
          ]),
    ]),
  ]);
}

/** Nomes dos auditores marcados, na ordem da lista; ids sem usuário carregado são ignorados. */
export function nomesDosAuditores(estado, usuarios, { comigo = false } = {}) {
  const porId = new Map(usuarios.map((u) => [String(u.id), u.nome]));
  const nomes = estado.auditores.map((id) => porId.get(String(id))).filter(Boolean);
  return [...(comigo ? ['Você'] : []), ...nomes].join(', ');
}

export default { PASSOS, passoDadosGerais, passoEscopo, passoEquipe, passoConfirmacao, nomesDosAuditores };
