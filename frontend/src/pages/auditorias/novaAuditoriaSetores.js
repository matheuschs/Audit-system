import { el } from '../../utils/dom.js';
import { campoTexto } from '../../components/ui/campos.js';
import { icone } from '../../components/ui/icones.js';
import { rotuloSetor } from '../../utils/setores.js';

/**
 * Setores no cadastro da auditoria (setores livres, 03/11/2026).
 *
 * Toda auditoria é contada por setores — não há contagem da "loja inteira".
 * O setor tem só o NOME DO SETOR (24/11/2026): livre, com qualquer caractere e sem limite de
 * tamanho. Cadastrar setores aqui é opcional: auditor e gestor também criam setores no dia, na
 * própria auditoria, e qualquer pessoa da equipe bipa em qualquer setor.
 * `estado.setores` tem o formato do payload de `POST /auditorias`: `[{ nome }]`.
 */

const norm = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const chave = (s) => norm(s.nome);

/** Setores repetidos (mesmo nome) — o servidor recusa e é melhor avisar antes. */
export function nomesRepetidos(setores) {
  const vistos = new Set();
  const repetidos = new Set();
  for (const s of setores) {
    const n = chave(s);
    if (vistos.has(n)) repetidos.add(n);
    vistos.add(n);
  }
  return repetidos;
}

/** Falta algo para criar? Devolve a frase ou `null`. Setores são opcionais. */
export function pendenciaDeSetores(estado) {
  // Setores livres (migration 043): nem a lista de setores nem a equipe de
  // cada um são obrigatórias no cadastro. O Gestor adianta o que já conhece
  // e o resto nasce na contagem, criado por quem está na loja.
  if (nomesRepetidos(estado.setores ?? []).size) return 'Há setores repetidos (mesmo nome).';
  return null;
}

const rotulo = (s) => rotuloSetor(s);

/** Resumo lateral: o nome do setor como foi digitado. */
export function rotuloCurtoSetor(s) {
  return rotuloSetor(s);
}

/** Passo "Escopo": lista de setores com um campo, o nome, para acrescentar. */
export function editorDeSetores(estado, aoMudar) {
  const lista = el('ul', { class: 'aud-setores__lista' });
  const aviso = el('p', { class: 'campo-erro', role: 'alert', hidden: true });
  // Rack, coluna e linha viraram um campo só (24/11/2026): o nome do setor, livre e sem limite.
  const novo = campoTexto({
    rotulo: 'Nome do setor', nome: 'novo_setor', placeholder: 'Ex.: Corredor 3 · prateleira A',
  });
  const adicionar = el('button', { type: 'button', class: 'btn btn--primario' }, [
    icone('adicionar', { tamanho: 16 }), 'Adicionar setor',
  ]);

  const desenhar = () => {
    lista.replaceChildren(...estado.setores.map((s, i) => el('li', { class: 'aud-setores__item' }, [
      el('span', { class: 'aud-setores__nome' }, rotulo(s)),
      el('button', {
        type: 'button', class: 'btn btn--secundario aud-setores__remover',
        'aria-label': `Remover o setor ${rotulo(s)}`,
        onclick: () => { estado.setores.splice(i, 1); desenhar(); aoMudar(); },
      }, icone('fechar', { tamanho: 16 })),
    ])));
    if (!estado.setores.length) {
      lista.append(el('li', { class: 'sub' },
        'Nenhum setor ainda. Tudo bem: os setores também podem ser criados no dia, pela equipe.'));
    }
  };

  const incluir = () => {
    const nome = novo.valor().trim();
    if (!nome) return;
    const setor = { nome };
    if (estado.setores.some((s) => chave(s) === chave(setor))) {
      aviso.textContent = 'Já existe um setor com esse nome.';
      aviso.hidden = false;
      return;
    }
    aviso.hidden = true;
    estado.setores.push(setor);
    novo.input.value = '';
    desenhar();
    aoMudar();
    novo.input.focus();
  };
  adicionar.addEventListener('click', incluir);
  novo.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); incluir(); }
  });

  desenhar();
  return el('div', { class: 'pilha pilha--compacta aud-setores' }, [
    el('div', { class: 'aud-setores__novo' }, [novo.elemento, adicionar]),
    aviso,
    lista,
  ]);
}

export default { nomesRepetidos, pendenciaDeSetores, editorDeSetores, rotuloCurtoSetor };
