import desempenhoRepo from '../../repositories/desempenho.repository.js';
import erroRepo from '../../repositories/erroContagem.repository.js';
import usuarioRepo from '../../repositories/usuario.repository.js';
import equipeService from './equipeService.js';
import avaliacaoService from './avaliacaoService.js';
import { agregarResumo } from './desempenhoService.js';
import { NaoEncontradoError } from '../../errors/AppError.js';
import { resolverPeriodo } from '../calculo/periodo.js';
import { PERFIL_AUDITOR, PERFIL_GESTOR } from '../calculo/avaliacaoDesempenho.js';

/**
 * Página da pessoa (aba Equipes → clicar no auditor ou gestor, Admin/Diretoria).
 *
 * Junta, para UMA pessoa, o que a aba Equipes já calcula (nota, selo, critérios, evolução) com o
 * desempenho completo e os ERROS de contagem. O gestor de auditoria também é auditor: ele tem
 * duas leituras (`gestor` e `auditor`), cada uma com a própria nota. A nota como auditor usa só
 * as contagens dele, com os mesmos critérios e a mesma média de grupo dos auditores.
 *
 * Erros que são DA PESSOA: estorno, código não encontrado e ajuste na recontagem. As divergências
 * são da auditoria inteira e entram só como contexto (`erroContagem.repository.js`).
 */

const n = (v) => Number(v ?? 0);
const inteiro = (v) => new Intl.NumberFormat('pt-BR').format(Math.round(n(v)));
const decimal = (v, casas = 1) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas }).format(n(v));
const horasMin = (seg) => {
  const min = Math.round(n(seg) / 60);
  return `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`;
};

const ROTULO_TIPO = Object.freeze({
  estorno: 'Bip estornado',
  nao_pendente: 'Código não encontrado',
  nao_resolvido: 'Código não encontrado',
  nao_descartado: 'Código não encontrado',
  ajuste: 'Ajuste na recontagem',
});
const FAMILIA = (tipo) => (tipo.startsWith('nao_') ? 'nao' : tipo);

function detalheDoErro(l) {
  const un = (v) => `${Math.abs(n(v)) === 1 ? '1 un.' : `${inteiro(Math.abs(n(v)))} un.`}`;
  switch (l.tipo) {
    case 'estorno':
      return `${l.motivo ? `Motivo: ${l.motivo} ` : ''}(−${un(l.quantidade)})`.trim();
    case 'nao_pendente':
      return 'Pendente: ainda sem produto vinculado.';
    case 'nao_descartado':
      return `Descartado${l.motivo ? `: ${l.motivo}` : '.'}`;
    case 'nao_resolvido':
      return `Resolvido: vinculado a "${l.produto_nome ?? 'produto'}".`;
    default: {
      const dif = n(l.nova) - n(l.anterior);
      const sinal = dif >= 0 ? '+' : '−';
      return `Quantidade ${inteiro(l.anterior)} → ${inteiro(l.nova)} (${sinal}${un(dif)})${l.motivo ? ` — ${l.motivo}` : ''}`;
    }
  }
}

function linhaDeErro(l) {
  const setor = l.setor_codigo ? `Setor ${l.setor_codigo}` : null;
  return {
    familia: FAMILIA(l.tipo),
    tipo_rotulo: ROTULO_TIPO[l.tipo] ?? l.tipo,
    quando: l.quando,
    auditoria: l.auditoria_numero,
    setor,
    objeto: l.produto_nome ?? l.codigo_lido ?? '—',
    detalhe: detalheDoErro(l),
  };
}

/** Erros da pessoa como auditor: totais, por auditoria e (na rota própria) a lista. */
async function errosDoAuditor(usuarioId, periodo, bips) {
  const [totais, divergencias, porAuditoria, lista] = await Promise.all([
    erroRepo.totaisDeErros(usuarioId, periodo),
    erroRepo.divergenciasDasAuditorias(usuarioId, periodo),
    erroRepo.errosPorAuditoria(usuarioId, periodo),
    erroRepo.listarErros(usuarioId, periodo, { limite: 30 }),
  ]);
  const por = Object.fromEntries(totais.map((t) => [t.tipo, t]));
  const total = (tipo) => n(por[tipo]?.total);
  const naoTotal = total('nao_pendente') + total('nao_resolvido') + total('nao_descartado');

  return {
    estornos: { total: total('estorno'), bips, percentual: bips > 0 ? (total('estorno') / bips) * 100 : null },
    nao_encontrados: {
      total: naoTotal, pendentes: total('nao_pendente'), resolvidos: total('nao_resolvido'), descartados: total('nao_descartado'),
    },
    ajustes: {
      total: total('ajuste'), produtos: n(por.ajuste?.produtos), a_mais: n(por.ajuste?.a_mais), a_menos: n(por.ajuste?.a_menos),
    },
    divergencias: {
      total: n(divergencias.total), faltas: n(divergencias.faltas), sobras: n(divergencias.sobras),
      criticas: n(divergencias.criticas), auditorias: n(divergencias.auditorias),
    },
    por_auditoria: porAuditoria.map((r) => ({
      auditoria_id: String(r.id),
      auditoria: r.numero,
      loja: [r.codigo_loja, r.nome_loja].filter(Boolean).join(' · '),
      estornos: n(r.estornos),
      nao_encontrados: n(r.nao_encontrados),
      ajustes: n(r.ajustes),
      divergencias: n(r.divergencias),
    })),
    lista: lista.slice(0, 30).map(linhaDeErro),
    tem_mais: lista.length > 30,
  };
}

/** Os mesmos números de "Meu Desempenho", só os que importam para ler a pessoa. */
function desempenhoDoAuditor(linhas) {
  const r = agregarResumo(linhas);
  const ativoTotal = linhas.reduce((s, l) => s + n(l.segundos_ativo), 0);
  return [
    { rotulo: 'Auditorias no período', valor: inteiro(r.auditorias.total) },
    { rotulo: 'Finalizadas', valor: inteiro(r.auditorias.concluidas) },
    { rotulo: 'Em andamento', valor: inteiro(r.auditorias.em_andamento) },
    { rotulo: 'Atrasadas', valor: inteiro(r.auditorias.atrasadas) },
    { rotulo: 'Bips no período', valor: inteiro(r.produtividade.scans) },
    { rotulo: 'Horas ativas', valor: ativoTotal > 0 ? horasMin(ativoTotal) : '—' },
    {
      rotulo: 'Produtividade',
      valor: r.produtividade.itens_por_hora == null ? '—' : `${decimal(r.produtividade.itens_por_hora, 0)} bips/h`,
    },
    {
      rotulo: 'Acuracidade (unidades)',
      valor: r.nao_conformidades.acuracidade_sku_media == null ? '—' : `${decimal(r.nao_conformidades.acuracidade_sku_media)}%`,
    },
  ];
}

const resumoDaAvaliacao = (p) => ({
  nota: p.nota, selo: p.selo, variacao: p.variacao, auditorias: p.auditorias,
  motivo: p.motivo, historico: p.historico, criterios: p.criterios,
});

export async function perfilDaPessoa(principal, usuarioId, filtros = {}) {
  const usuario = await usuarioRepo.buscarPorId(usuarioId);
  if (!usuario) throw new NaoEncontradoError('Usuário');

  const periodo = resolverPeriodo(filtros.periodo ?? '30d', filtros);
  const lista = await avaliacaoService.listarPessoas(principal, filtros);
  const meus = lista.pessoas.filter((p) => p.id === String(usuarioId));
  const comoAuditor = meus.find((p) => p.perfil === PERFIL_AUDITOR) ?? null;
  const comoGestor = meus.find((p) => p.perfil === PERFIL_GESTOR) ?? null;

  const resposta = {
    usuario: { id: String(usuario.id), nome: usuario.nome },
    periodo: { tipo: filtros.periodo ?? '30d', inicio: periodo.inicio, fim: periodo.fim },
    selos: lista.selos,
    minimo_auditorias: lista.minimo_auditorias,
    regional: (comoGestor ?? comoAuditor)?.regional ?? null,
    auditor: null,
    gestor: null,
  };

  if (comoAuditor) {
    const escopo = equipeService.escopoDoGestor(principal);
    const linhas = (await desempenhoRepo.participacoesDoEscopo(escopo, periodo))
      .filter((l) => Number(l.usuario_id) === Number(usuarioId));
    const bips = await desempenhoRepo.totalBipado(Number(usuarioId), periodo);
    resposta.auditor = {
      ...resumoDaAvaliacao(comoAuditor),
      erros: await errosDoAuditor(Number(usuarioId), periodo, bips),
      desempenho: desempenhoDoAuditor(linhas),
    };
  }

  if (comoGestor) {
    const [linha] = await desempenhoRepo.avaliacaoPorGestor([Number(usuarioId)], periodo);
    const idsEquipe = (linha?.auditor_ids ?? []).map(String).filter((id) => id !== String(usuarioId));
    const erros = await erroRepo.errosPorAuditores(idsEquipe.map(Number), periodo);
    const errosPorId = new Map(erros.map((e) => [String(e.usuario_id), e]));
    const equipe = lista.pessoas
      .filter((p) => p.perfil === PERFIL_AUDITOR && idsEquipe.includes(p.id))
      .map((p) => ({
        id: p.id,
        nome: p.nome,
        nota: p.nota,
        selo: p.selo,
        estornos: n(errosPorId.get(p.id)?.estornos),
        nao_encontrados: n(errosPorId.get(p.id)?.nao_encontrados),
        ajustes: n(errosPorId.get(p.id)?.ajustes),
      }))
      .sort((a, b) => (a.nota ?? 1000) - (b.nota ?? 1000));

    resposta.gestor = {
      ...resumoDaAvaliacao(comoGestor),
      equipe,
      desempenho: [
        { rotulo: 'Auditorias na regional', valor: inteiro(linha?.auditorias) },
        { rotulo: 'Finalizadas', valor: inteiro(linha?.finalizadas) },
        { rotulo: 'Atrasadas', valor: inteiro(linha?.atrasadas) },
        { rotulo: 'Ciclo médio', valor: linha?.ciclo_medio_dias == null ? '—' : `${decimal(linha.ciclo_medio_dias)} dias` },
        { rotulo: 'Conformidade das lojas (unidades)', valor: linha?.acuracidade_media == null ? '—' : `${decimal(linha.acuracidade_media)}%` },
        { rotulo: 'Auditores na equipe', valor: inteiro(idsEquipe.length) },
      ],
    };
  }

  return resposta;
}

/** Página seguinte (ou outro filtro) da lista de erros da pessoa. */
export async function listarErrosDaPessoa(usuarioId, filtros = {}) {
  const usuario = await usuarioRepo.buscarPorId(usuarioId);
  if (!usuario) throw new NaoEncontradoError('Usuário');
  const periodo = resolverPeriodo(filtros.periodo ?? '30d', filtros);
  const limite = filtros.limite ?? 30;
  const linhas = await erroRepo.listarErros(Number(usuarioId), periodo, {
    limite, deslocamento: filtros.deslocamento ?? 0, tipo: filtros.tipo ?? null,
  });
  return { itens: linhas.slice(0, limite).map(linhaDeErro), tem_mais: linhas.length > limite };
}

export default { perfilDaPessoa, listarErrosDaPessoa };
