import { el } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import { dataHora, inteiro } from '../../utils/format.js';
import { agruparPorPapel } from './papeisEquipe.js';

/**
 * Conteúdo do drawer "Gerenciar equipe" — T12.
 *
 * Reaproveita o card "Equipe e participantes" que já existia na T11 para a
 * ação rápida (ver quem está na equipe); o drawer é para a operação de
 * gerenciar em si: progresso por pessoa, reatribuir área, adicionar em
 * sequência sem fechar e reabrir a cada participante.
 *
 * NÃO oferece "trocar papel" de um participante já existente: o backend
 * (`ON CONFLICT (auditoria_id, usuario_id, papel)`) faz upsert por
 * usuário+papel — reenviar com papel diferente cria um SEGUNDO vínculo ativo
 * em vez de atualizar o primeiro. Trocar papel continua exigindo remover e
 * adicionar de novo.
 *
 * Progresso por pessoa vem de `GET .../contagem/auditores` — fonte
 * DIFERENTE de `participantes[]` (sem `papel`/`area`, indexada por
 * `usuario.id`), casada aqui. Só existe para quem já bipou algo.
 *
 * A lista é dividida por papel (Gestor → Responsável da loja → Auditor →
 * Observador), cada grupo com cabeçalho e separador próprios.
 */

function iniciais(nome) {
  return nome.split(' ').slice(0, 2).map((n) => n[0]).join('').toUpperCase();
}

export function detalheEquipeLista({
  participantes, progressoPorAuditor, areas, usaAreas, podeGerenciar, statusPermiteEdicao, aoRemover, aoReatribuirArea,
}) {
  const progressoPorUsuario = new Map(progressoPorAuditor.map((p) => [p.usuario.id, p]));
  const grupos = agruparPorPapel(participantes);

  if (!grupos.length) {
    return el('p', { class: 'sub' }, 'Nenhum participante ainda.');
  }

  const cartao = (p, rotulo) => {
    const progresso = progressoPorUsuario.get(p.usuario.id);

    return el('div', { class: 'eq-cartao' }, [
      el('div', { class: 'eq-cartao__topo' }, [
        el('span', { class: 'eq-avatar', 'aria-hidden': 'true' }, iniciais(p.usuario.nome)),
        el('div', { class: 'eq-cartao__id' }, [
          el('strong', {}, p.usuario.nome),
          el('span', { class: 'sub' }, p.usuario.email ?? ''),
        ]),
        el('span', { class: `selo eq-selo-papel--${p.papel.toLowerCase()}` }, rotulo),
      ]),

      usaAreas
        ? el('div', { class: 'eq-cartao__area' }, [
            icone('loja', { tamanho: 13 }),
            podeGerenciar && statusPermiteEdicao
              ? el('select', {
                  class: 'campo eq-area-select', 'aria-label': `Área de ${p.usuario.nome}`,
                  onchange: (evento) => aoReatribuirArea(p, evento.currentTarget.value || null),
                }, [
                  el('option', { value: '', selected: !p.area }, 'Todas as áreas'),
                  ...areas.map((a) => el('option', { value: a.id, selected: p.area?.id === a.id }, a.nome)),
                ])
              : el('span', { class: 'sub' }, p.area?.nome ?? 'Todas as áreas'),
          ])
        : null,

      progresso
        ? el('div', { class: 'eq-cartao__progresso' }, [
            el('div', { class: 'eq-cartao__numeros' }, [
              el('div', {}, [el('strong', {}, inteiro(progresso.skus)), el('span', { class: 'sub' }, 'SKUs')]),
              el('div', {}, [el('strong', {}, inteiro(progresso.total_scans)), el('span', { class: 'sub' }, 'Leituras')]),
            ]),
            el('span', { class: 'sub' }, `Última leitura ${dataHora(progresso.ultima_leitura_em)}`),
          ])
        : el('p', { class: 'sub eq-cartao__sem-progresso' }, 'Ainda não registrou contagem.'),

      podeGerenciar && statusPermiteEdicao
        ? el('button', {
            class: 'btn btn--secundario btn--pequeno eq-cartao__remover', type: 'button',
            onclick: () => aoRemover(p),
          }, [icone('alerta', { tamanho: 14 }), ' Remover'])
        : null,
    ]);
  };

  return el('div', { class: 'eq-grupos' }, grupos.map((g) =>
    el('section', { class: `eq-grupo eq-grupo--${g.papel.toLowerCase()}`, 'aria-label': g.plural }, [
      el('h3', { class: 'eq-grupo__titulo' }, [
        el('span', {}, g.plural),
        el('span', { class: 'eq-grupo__contagem' }, inteiro(g.membros.length)),
      ]),
      el('div', { class: 'eq-lista' }, g.membros.map((p) => cartao(p, g.rotulo))),
    ])));
}

export default { detalheEquipeLista };
