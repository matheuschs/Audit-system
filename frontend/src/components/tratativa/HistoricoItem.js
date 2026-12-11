import { el } from '../../utils/dom.js';
import { dataHora, numero } from '../../utils/format.js';
import { rotuloSetor } from '../../utils/setores.js';

/**
 * "Histórico do item": a história de UM produto na auditoria, numa linha do tempo só, do
 * mais antigo ao mais recente — quem bipou e onde, a recontagem (com os setores onde foi
 * achado), as justificativas e sua avaliação, e as evidências anexadas.
 *
 * Reúne o que o modal de detalhe já carrega (leituras, ajustes, justificativas, evidências);
 * não busca nada novo e não inventa passos: cada linha existe porque aconteceu. Reaproveita o
 * visual da timeline da tratativa (`.trat-timeline`).
 */

/** Tom do marcador: neutro (leitura), atenção (recontagem), ok/erro (decisão). */
const TOM = { leitura: 'neutro', recontagem: 'atencao', justificativa: 'neutro', evidencia: 'neutro' };

function eventosDasLeituras(leituras) {
  const grupos = new Map();
  for (const contagem of leituras ?? []) {
    for (const s of contagem.scans ?? []) {
      const chave = `${contagem.contagem?.numero}|${s.usuario_nome}|${s.area_nome ?? ''}|${s.area_linha ?? ''}|${s.area_rack ?? ''}`;
      if (!grupos.has(chave)) {
        grupos.set(chave, {
          contagem: contagem.contagem?.numero, quem: s.usuario_nome, unidades: 0, leituras: 0,
          primeira: s.registrado_em, ultima: s.registrado_em,
          setor: s.area_nome
            ? rotuloSetor({ nome: s.area_nome, linha: s.area_linha, rack: s.area_rack, tipo: s.area_tipo })
            : null,
        });
      }
      const g = grupos.get(chave);
      g.unidades += Number(s.quantidade_aplicada) || 0;
      g.leituras += 1;
      if (new Date(s.registrado_em) < new Date(g.primeira)) g.primeira = s.registrado_em;
      if (new Date(s.registrado_em) > new Date(g.ultima)) g.ultima = s.registrado_em;
    }
  }
  return [...grupos.values()].map((g) => ({
    tom: TOM.leitura,
    titulo: `Contagem ${g.contagem ?? ''}: bipou ${numero(g.unidades)} un.`.replace('  ', ' '),
    quem: g.quem,
    quando: g.primeira,
    detalhe: [g.setor, g.leituras > 1 ? `${g.leituras} leituras` : null].filter(Boolean).join(' · ') || null,
  }));
}

function eventosDosAjustes(ajustes) {
  return (ajustes ?? []).map((a) => {
    const de = a.quantidade_anterior === null || a.quantidade_anterior === undefined ? '—' : numero(a.quantidade_anterior);
    const onde = a.setores?.length
      ? `achado em ${a.setores.map((x) => `${rotuloSetor(x)} (${numero(x.quantidade)})`).join(' + ')}`
      : null;
    return {
      tom: TOM.recontagem,
      titulo: `Recontagem: quantidade ${de} → ${numero(a.quantidade_nova)}`,
      quem: a.usuario_nome,
      quando: a.created_at,
      detalhe: [onde, a.motivo].filter(Boolean).join(' · ') || null,
    };
  });
}

function eventosDasJustificativas(justificativas) {
  const eventos = [];
  for (const j of justificativas ?? []) {
    eventos.push({
      tom: TOM.justificativa,
      titulo: 'Justificativa enviada',
      quem: j.usuario?.nome ?? '—',
      quando: j.created_at,
      detalhe: [j.motivo?.nome, j.observacao].filter(Boolean).join(' · ') || null,
    });
    if (j.avaliacao) {
      const aprovada = j.status === 'APROVADA';
      eventos.push({
        tom: aprovada ? 'ok' : 'erro',
        titulo: aprovada ? 'Justificativa aprovada' : 'Justificativa reprovada',
        quem: j.avaliacao.por?.nome ?? '—',
        quando: j.avaliacao.em,
        detalhe: j.avaliacao.parecer ?? null,
      });
    }
  }
  return eventos;
}

function eventosDasEvidencias(evidencias) {
  return (evidencias ?? []).filter((e) => !e.excluida).map((e) => ({
    tom: TOM.evidencia,
    titulo: 'Evidência anexada',
    quem: e.enviado_por?.nome ?? '—',
    quando: e.created_at,
    detalhe: e.arquivo_nome ?? null,
  }));
}

/**
 * @param {object} dados
 * @param {object[]} dados.leituras        `leituras` do detalhe do item (por contagem)
 * @param {object[]} dados.ajustes         `ajustes` do detalhe (recontagens por edição)
 * @param {object[]} dados.justificativas  justificativas do item
 * @param {object[]} dados.evidencias      evidências do item
 * @returns {HTMLElement|null} a seção, ou null se não há nada a contar
 */
export function historicoItem({ leituras, ajustes, justificativas, evidencias }) {
  const eventos = [
    ...eventosDasLeituras(leituras),
    ...eventosDosAjustes(ajustes),
    ...eventosDasJustificativas(justificativas),
    ...eventosDasEvidencias(evidencias),
  ].filter((e) => e.quando).sort((a, b) => new Date(a.quando) - new Date(b.quando));

  if (!eventos.length) return null;

  return el('section', { class: 'conta historico-item' }, [
    el('h3', { class: 'conta__titulo' }, 'Histórico do item'),
    el('ol', { class: 'trat-timeline' }, eventos.map((ev) => el('li', {
      class: 'trat-timeline__item', dataset: { tom: ev.tom },
    }, [
      el('span', { class: 'trat-timeline__marco', 'aria-hidden': 'true' }),
      el('div', { class: 'trat-timeline__corpo' }, [
        el('p', { class: 'trat-timeline__titulo' }, [el('strong', {}, ev.titulo), ` · ${ev.quem ?? '—'}`]),
        el('p', { class: 'trat-timeline__quando mono' }, dataHora(ev.quando)),
        ev.detalhe ? el('p', { class: 'trat-timeline__detalhe' }, ev.detalhe) : null,
      ]),
    ]))),
  ]);
}

export default { historicoItem };
