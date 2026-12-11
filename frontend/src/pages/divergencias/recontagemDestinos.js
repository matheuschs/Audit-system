import { abrirModal } from '../../components/ui/Modal.js';
import { campoCheckbox } from '../../components/ui/campos.js';
import { el } from '../../utils/dom.js';
import { inteiro } from '../../utils/format.js';

/**
 * Passo extra de "Gerar recontagem" nas auditorias com setores atribuídos:
 * mostra para onde cada produto vai e deixa o Gestor direcionar os que nunca
 * foram bipados (que não têm setor de origem). Devolve `destinos` para o
 * `POST /recontagem`, ou `null` se ele desistir.
 *
 * Os produtos bipados voltam sozinhos para quem contou o setor (decisão do
 * produto); só os "sem setor" pedem escolha — sem escolha vão a todos.
 */

/** `destinos` para os produtos sem setor, ou `undefined` se todos os setores servem. */
export function montarDestinos(semSetor, areaIdsEscolhidos, todosOsSetores) {
  if (!semSetor.length || areaIdsEscolhidos.length === todosOsSetores.length) return undefined;
  return semSetor.map((p) => ({ produto_id: p.produto_id, area_ids: areaIdsEscolhidos }));
}

export function escolherDestinos(previa) {
  return new Promise((resolver) => {
    const caixas = previa.setores.map((s) => ({
      setor: s,
      campo: campoCheckbox({ rotulo: s.nome, nome: `dest_${s.area_id}`, valor: true }),
    }));
    const aviso = el('p', { class: 'campo-erro', role: 'alert', hidden: true });

    const resumo = el('ul', { class: 'lista-simples' }, previa.setores.map((s) => el('li', {}, [
      el('strong', {}, s.nome),
      el('span', { class: 'sub' }, ` · ${inteiro(s.total)} produto(s) bipado(s) aqui · ${
        s.auditores.map((a) => a.nome).join(', ') || 'sem auditor'}`),
    ])));

    const blocoSemSetor = previa.sem_setor.length ? el('div', { class: 'pilha pilha--compacta' }, [
      el('p', {}, [
        el('strong', {}, `${inteiro(previa.sem_setor.length)} produto(s) não foram bipados em nenhum setor. `),
        'Em quais setores recontá-los?',
      ]),
      el('ul', { class: 'lista-simples' }, previa.sem_setor.slice(0, 5).map((p) =>
        el('li', {}, `${p.descricao} · ${p.codigo}`))),
      previa.sem_setor.length > 5 ? el('p', { class: 'sub' }, `+${previa.sem_setor.length - 5} outros`) : null,
      ...caixas.map((c) => c.campo.elemento),
      aviso,
    ].filter(Boolean)) : null;

    abrirModal({
      titulo: 'Gerar recontagem',
      descricao: `${inteiro(previa.itens)} produto(s) voltam para nova contagem, cega como a primeira.`,
      conteudo: el('div', { class: 'pilha' }, [
        el('p', { class: 'sub' }, 'Cada produto bipado volta para quem contou o setor dele:'),
        resumo,
        blocoSemSetor,
      ].filter(Boolean)),
      acoes: [
        { rotulo: 'Cancelar', executar: () => resolver(null) },
        {
          rotulo: 'Gerar', classe: 'btn--destaque', fechaAoConcluir: false,
          executar: ({ fechar }) => {
            const escolhidos = caixas.filter((c) => c.campo.valor()).map((c) => c.setor.area_id);
            if (previa.sem_setor.length && !escolhidos.length) {
              aviso.textContent = 'Escolha ao menos um setor.';
              aviso.hidden = false;
              return;
            }
            fechar();
            resolver({ destinos: montarDestinos(previa.sem_setor, escolhidos, previa.setores) });
          },
        },
      ],
    });
  });
}
