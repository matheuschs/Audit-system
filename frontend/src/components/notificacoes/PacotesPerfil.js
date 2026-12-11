import { el } from '../../utils/dom.js';
import { interruptor } from '../ui/interruptor.js';
import { campoSelecao } from '../ui/campos.js';
import notificacaoApi from '../../services/api/notificacaoApi.js';

const PAPEIS_PARTICIPANTE = Object.freeze([
  { valor: 'GESTOR', rotulo: 'Gestor (participante da auditoria)' },
  { valor: 'AUDITOR', rotulo: 'Auditor (participante da auditoria)' },
  { valor: 'RESPONSAVEL_LOJA', rotulo: 'Responsável da loja (participante)' },
  { valor: 'OBSERVADOR', rotulo: 'Observador (participante)' },
]);

const ROTULO_CANAL = Object.freeze({ PUSH: 'Push', WHATSAPP: 'WhatsApp' });

/**
 * Pacote de e-mail por perfil: escolhe-se um perfil (ou papel de participante)
 * e marca-se, evento a evento, o que ele recebe por e-mail. Por baixo são as
 * mesmas regras da aba "Por evento" — nada novo no motor de envio.
 *
 * Desligar o e-mail de uma regra que só tinha e-mail remove a regra (o sistema
 * exige ao menos um canal); a central do usuário continua recebendo sempre.
 */
export function montarPacotes({ dados, perfis, alvoAtual, aoTrocarAlvo, aoRecarregar }) {
  const opcoes = [
    ...perfis.map((p) => ({ valor: `PERFIL:${p.codigo}`, rotulo: `Perfil — ${p.nome}` })),
    ...PAPEIS_PARTICIPANTE.map((p) => ({ valor: `PARTICIPANTE:${p.valor}`, rotulo: p.rotulo })),
  ];
  const escolhido = opcoes.some((o) => o.valor === alvoAtual) ? alvoAtual : opcoes[0]?.valor;
  const [alvoTipo, alvoValor] = (escolhido ?? ':').split(':');

  const seletor = campoSelecao({ rotulo: 'Pacote de', nome: 'pacote', opcoes, valor: escolhido });
  seletor.input.onchange = () => aoTrocarAlvo(seletor.input.value);

  const regraDo = (evento) => evento.regras.find(
    (r) => r.alvoTipo === alvoTipo && r.alvoValor === alvoValor,
  );

  async function definirEmail(evento, regra, ligar) {
    if (ligar) {
      if (regra) await notificacaoApi.atualizarRegra(regra.id, { canalEmail: true });
      else {
        await notificacaoApi.criarRegra({
          tipoCodigo: evento.codigo, alvoTipo, alvoValor,
          canalPush: false, canalEmail: true, canalWhatsapp: false,
        });
      }
    } else if (regra.canais.PUSH || regra.canais.WHATSAPP) {
      await notificacaoApi.atualizarRegra(regra.id, { canalEmail: false });
    } else {
      await notificacaoApi.removerRegra(regra.id);
    }
    await aoRecarregar();
  }

  const todos = dados.grupos.flatMap((g) => g.eventos);
  const comEmail = todos.filter((e) => regraDo(e)?.canais.EMAIL).length;

  const linhas = dados.grupos.flatMap((grupo) => [
    el('tr', { class: 'regras-pacote__grupo' }, el('th', { colspan: 3 }, grupo.grupo)),
    ...grupo.eventos.map((evento) => {
      const regra = regraDo(evento);
      const outros = regra
        ? Object.entries(ROTULO_CANAL).filter(([c]) => regra.canais[c]).map(([, r]) => r).join(', ')
        : '';
      return el('tr', {}, [
        el('td', {}, [
          el('div', {}, evento.nome),
          el('div', { class: 'campo-dica' }, evento.descricaoDisparo),
        ]),
        el('td', {}, interruptor({
          rotulo: '', ligado: Boolean(regra?.canais.EMAIL),
          aoSalvar: (v) => definirEmail(evento, regra, v),
        })),
        el('td', { class: 'campo-dica' }, outros || '—'),
      ]);
    }),
  ]);

  return el('div', { class: 'cartao pilha' }, [
    el('div', {}, [
      seletor.elemento,
      el('p', { class: 'campo-dica' },
        `Este pacote envia e-mail em ${comEmail} de ${todos.length} eventos. `
        + 'Os outros avisos continuam chegando no sino do sistema.'),
    ]),
    el('div', { style: 'overflow-x:auto' }, el('table', { class: 'regras-tabela-alvos' }, [
      el('thead', {}, el('tr', {}, [
        el('th', {}, 'Evento'), el('th', {}, 'E-mail'), el('th', {}, 'Outros canais'),
      ])),
      el('tbody', {}, linhas),
    ])),
  ]);
}

export default montarPacotes;
