import { el } from '../../utils/dom.js';
import { icone } from './icones.js';

/**
 * Modal acessível construído sobre `<dialog>`.
 *
 * Usa o elemento nativo em vez de uma div com overlay: ganha foco preso,
 * Escape para fechar e camada de topo sem gerenciar z-index — comportamentos
 * que costumam ficar pela metade em implementações manuais.
 */
/**
 * `obrigatorio`: o modal só fecha por uma das `acoes` — sem botão de fechar,
 * sem Esc e sem clique fora. Para o passo que não pode ser pulado (a foto do
 * produto sem SKU na contagem).
 *
 * `antesDeFechar`: chamado quando a PESSOA tenta fechar (X, Esc, clique fora ou
 * botão sem `executar`); devolvendo `false` (ou uma Promise de `false`) o modal
 * continua aberto. Serve para avisar de algo preenchido e não salvo. Fechar por
 * código (`fechar()`, ou uma ação com `executar`) não passa por ele.
 */
export function abrirModal({
  titulo, descricao, conteudo, acoes = [], aoFechar, largura = '32rem', obrigatorio = false,
  antesDeFechar,
}) {
  const dialogo = el('dialog', { class: 'modal', style: { maxWidth: largura } });

  const fechar = (resultado) => {
    if (dialogo.open) dialogo.close();
    aoFechar?.(resultado);
  };

  // Caminho das tentativas da pessoa: pode ser barrado por `antesDeFechar`.
  const tentarFechar = async (resultado) => {
    if (antesDeFechar && (await antesDeFechar()) === false) return;
    fechar(resultado);
  };

  // Guardados na ordem de `acoes` para quem abriu o modal poder controlar
  // `disabled` depois (ex.: desabilitar "Salvar" enquanto o formulário segue
  // inválido) sem precisar recriar a estrutura do rodapé.
  const botoes = acoes.map((acao) =>
    el(
      'button',
      {
        type: 'button',
        class: `btn ${acao.classe ?? 'btn--secundario'}`,
        disabled: acao.desabilitado,
        onclick: async (evento) => {
          const botao = evento.currentTarget;
          if (acao.executar) {
            botao.disabled = true;
            try {
              const resultado = await acao.executar({ fechar });
              if (acao.fechaAoConcluir !== false) fechar(resultado);
            } finally {
              botao.disabled = false;
            }
          } else {
            tentarFechar(acao.valor);
          }
        },
      },
      acao.rotulo,
    ),
  );

  const rodape = botoes.length ? el('footer', { class: 'modal__rodape' }, botoes) : null;

  // `filter(Boolean)`: `Node.append(null)` não ignora o nulo — ele vira o TEXTO
  // "null" dentro do modal. Só aparece quando `acoes` vem vazio (rodapé nulo),
  // que era caso inexistente até a importação de SKUs, cujos botões mudam a
  // cada passo e por isso vivem no corpo, não no rodapé fixo.
  dialogo.append(...[
    el('header', { class: 'modal__topo' }, [
      el('div', { class: 'modal__cabecalho' }, [
        el('h2', { class: 'modal__titulo' }, titulo),
        descricao ? el('p', { class: 'modal__descricao' }, descricao) : null,
      ]),
      obrigatorio ? null : el('button', {
        class: 'modal__fechar',
        type: 'button',
        // Rótulo diz o objeto, não só o verbo: fora de contexto, o leitor de
        // tela anuncia "Fechar janela", não um "Fechar" solto.
        'aria-label': 'Fechar janela',
        title: 'Fechar janela',
        onclick: () => tentarFechar(null),
      }, icone('fechar')),
    ]),
    el('div', { class: 'modal__corpo' }, conteudo),
    rodape,
  ].filter(Boolean));

  // Clique fora fecha; clique dentro não. `::backdrop` é o próprio dialog.
  dialogo.addEventListener('click', (evento) => {
    if (evento.target === dialogo && !obrigatorio) tentarFechar(null);
  });
  if (obrigatorio) dialogo.addEventListener('cancel', (evento) => evento.preventDefault());
  else if (antesDeFechar) {
    // Esc: o navegador fecharia sozinho; passa pela mesma pergunta.
    dialogo.addEventListener('cancel', (evento) => {
      evento.preventDefault();
      tentarFechar(null);
    });
  }
  dialogo.addEventListener('close', () => dialogo.remove());

  document.body.append(dialogo);
  dialogo.showModal();

  return { elemento: dialogo, fechar, botoes };
}

/** Confirmação com foco no botão seguro por padrão. */
export function confirmar({ titulo, mensagem, rotuloConfirmar = 'Confirmar', perigo = false }) {
  return new Promise((resolver) => {
    const { botoes } = abrirModal({
      titulo,
      conteudo: el('p', { class: 'modal__mensagem' }, mensagem),
      acoes: [
        { rotulo: 'Cancelar', valor: false },
        {
          rotulo: rotuloConfirmar,
          classe: perigo ? 'btn--perigo' : 'btn--primario',
          valor: true,
        },
      ],
      aoFechar: (resultado) => resolver(resultado === true),
    });
    // O foco nasce no "Cancelar": um Enter sem querer não confirma a ação (e,
    // sem isso, ele nasce no X de fechar).
    botoes[0]?.focus();
  });
}

export default { abrirModal, confirmar };
