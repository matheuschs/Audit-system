import desempenhoService from '../services/desempenho/desempenhoService.js';
import equipeService from '../services/desempenho/equipeService.js';
import atividadeService from '../services/desempenho/atividadeService.js';
import pessoaService from '../services/desempenho/pessoaService.js';
import avaliacaoService from '../services/desempenho/avaliacaoService.js';
import organizacaoService from '../services/desempenho/organizacaoService.js';
import metaService from '../services/desempenho/metaService.js';
import feedbackService from '../services/desempenho/feedbackService.js';
import auditoriaRepo from '../repositories/auditoria.repository.js';
import usuarioRepo from '../repositories/usuario.repository.js';
import { dadosValidados } from '../middlewares/validate.js';
import { PERFIS } from '../config/constants.js';

/**
 * "Meu Desempenho" (Fase 9, seções 2-4, 16-19, 24, 26). Ver a nota de
 * segurança em `desempenhoService.meuResumo`: o id do auditor nunca vem da
 * requisição na leitura do próprio resumo.
 */

/** Dados do autor da ação, para a trilha de auditoria — mesmo padrão de indicadores.controller.js. */
function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export async function meuResumo(req, res) {
  const filtros = dadosValidados(req, 'query');
  const dados = await desempenhoService.meuResumo(req.principal, filtros);
  res.json(dados);
}

/**
 * Home do perfil AUDITOR (8 KPIs + próximas auditorias + resumo do acesso).
 * Mesma garantia de `meuResumo`: só lê `req.principal`, nunca um id vindo do
 * cliente. As três partes vêm de fontes independentes (resumo agregado,
 * lista de auditorias futuras, nomes dos vínculos) e são buscadas juntas —
 * uma chamada só para a tela inteira, não três idas do frontend ao backend.
 */
export async function meuResumoHome(req, res) {
  const filtros = dadosValidados(req, 'query');
  const usuarioId = Number(req.principal.sub);

  const [resumoHome, proximasAuditorias, vinculos] = await Promise.all([
    desempenhoService.meuResumoHome(req.principal, filtros),
    auditoriaRepo.proximasDoAuditor(usuarioId, { limite: 4 }),
    usuarioRepo.listarVinculos(usuarioId),
  ]);

  const escopoResumo = await usuarioRepo.nomesDosVinculos(vinculos);

  res.json({
    ...resumoHome,
    proximas_auditorias: proximasAuditorias,
    acesso: {
      perfil: PERFIS.AUDITOR,
      permissoes_efetivas: (req.principal.perms ?? []).length,
      escopo_resumo: escopoResumo,
    },
  });
}

export async function definirMeta(req, res) {
  const meta = await metaService.definir(req.body, autorDe(req));
  res.status(201).json(meta);
}

export async function registrarFeedback(req, res) {
  const feedback = await feedbackService.registrar(req.body, autorDe(req));
  res.status(201).json(feedback);
}

export async function resumoEquipe(req, res) {
  const filtros = dadosValidados(req, 'query');
  const dados = await equipeService.resumoEquipe(req.principal, filtros);
  res.json(dados);
}

export async function resumoDoAuditor(req, res) {
  const { auditorId } = dadosValidados(req, 'params');
  const filtros = dadosValidados(req, 'query');
  const dados = await equipeService.resumoDoAuditor(req.principal, auditorId, filtros);
  res.json(dados);
}

/** Aba Equipes (Admin/Diretoria): auditores e gestores com nota, selo e evolução. */
export async function listarPessoas(req, res) {
  const filtros = dadosValidados(req, 'query');
  res.json(await avaliacaoService.listarPessoas(req.principal, filtros));
}

/** O que uma pessoa criou, alterou, apagou e exportou (aba Equipes, Admin/Diretoria). */
export async function atividadeDaPessoa(req, res) {
  const { usuarioId } = dadosValidados(req, 'params');
  const filtros = dadosValidados(req, 'query');
  res.json(await atividadeService.atividadeDaPessoa(usuarioId, filtros));
}

/** Página da pessoa: nota, critérios, desempenho completo e erros de contagem. */
export async function perfilDaPessoa(req, res) {
  const { usuarioId } = dadosValidados(req, 'params');
  const filtros = dadosValidados(req, 'query');
  res.json(await pessoaService.perfilDaPessoa(req.principal, usuarioId, filtros));
}

export async function errosDaPessoa(req, res) {
  const { usuarioId } = dadosValidados(req, 'params');
  const filtros = dadosValidados(req, 'query');
  res.json(await pessoaService.listarErrosDaPessoa(usuarioId, filtros));
}

export async function listarGestores(req, res) {
  const { periodo } = dadosValidados(req, 'query');
  const dados = await organizacaoService.listarGestores(req.principal, { periodo });
  res.json({
    gestores: dados.map((g) => ({
      id: String(g.id),
      nome: g.nome,
      metricas: g.metricas && {
        auditores: g.metricas.auditores,
        em_andamento: g.metricas.em_andamento,
        atrasadas: g.metricas.atrasadas,
        no_prazo_percentual: g.metricas.concluidas_com_inicio > 0
          ? (g.metricas.concluidas_no_prazo / g.metricas.concluidas_com_inicio) * 100
          : null,
        ultima_atividade: g.metricas.ultima_atividade,
      },
    })),
  });
}

export async function listarEquipesDoGestor(req, res) {
  const { gestorId } = dadosValidados(req, 'params');
  const dados = await organizacaoService.listarEquipes(req.principal, gestorId);
  res.json(dados);
}

export async function resumoDaEquipe(req, res) {
  const { gestorId, tipo, equipeId } = dadosValidados(req, 'params');
  const filtros = dadosValidados(req, 'query');
  const dados = await organizacaoService.resumoDaEquipe(req.principal, gestorId, tipo, equipeId, filtros);
  res.json(dados);
}

export default {
  meuResumo, meuResumoHome, definirMeta, registrarFeedback, resumoEquipe, resumoDoAuditor,
  listarGestores, listarEquipesDoGestor, resumoDaEquipe, listarPessoas, atividadeDaPessoa,
  perfilDaPessoa, errosDaPessoa,
};
