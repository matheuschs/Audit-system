import { Router } from 'express';

import controller from '../controllers/desempenho.controller.js';
import authorize, { exigirPerfil } from '../middlewares/authorize.js';
import validate from '../middlewares/validate.js';
import asyncHandler from '../utils/asyncHandler.js';
import { PERFIS, PERM } from '../config/constants.js';
import {
  definirMetaSchema,
  meuResumoSchema,
  paramsAuditorSchema,
  paramsEquipeSchema,
  paramsGestorSchema,
  registrarFeedbackSchema,
  paramsUsuarioSchema,
  atividadeSchema,
  errosDaPessoaSchema,
} from '../validators/desempenho.schema.js';

/**
 * "Meu Desempenho" e o Dashboard do Gestor (Fase 9, seções 2-4, 16-19, 24,
 * 26, 29, 31, 32).
 *
 * `GET /meu` nunca aceita um identificador de outro usuário — lê
 * exclusivamente `req.principal`, e é assim que a seção 33 ("nunca permitir
 * acesso alterando ?auditor_id=123") é cumprida por ausência de parâmetro,
 * não por checagem.
 *
 * As demais rotas SÃO sobre outra pessoa — ações do GESTOR, não do auditor
 * — e por isso pedem `desempenho.equipe_visualizar` /
 * `desempenho.meta_gerenciar` / `desempenho.feedback_registrar`, nunca
 * `desempenho.visualizar`. Um AUDITOR não tem nenhuma das três. O escopo
 * (RN-35) do alvo é checado dentro do service, nunca só pela permissão —
 * ver `desempenhoService.garantirAuditorNoEscopo`.
 *
 * "Meu Desempenho" (`GET /meu`) é EXCLUSIVO do perfil AUDITOR — a única
 * rota do sistema que precisa de `exigirPerfil`, não só `authorize`:
 * `permissaoService.temPermissao` dá bypass automático de QUALQUER
 * permissão para quem tem o perfil ADMIN (`ehAdmin`, de propósito, em todo
 * o resto do sistema), o que deixaria o ADMIN vendo "minha jornada de
 * contagem" mesmo nunca contando nada. `exigirPerfil` checa o perfil
 * vinculado direto, sem esse atalho — é o mecanismo que já existia para
 * isto (nunca usado até agora), não um sistema paralelo novo.
 */

const router = Router();

router.get(
  '/desempenho/meu',
  exigirPerfil(PERFIS.AUDITOR),
  authorize(PERM.DESEMPENHO_VISUALIZAR),
  validate(meuResumoSchema, 'query'),
  asyncHandler(controller.meuResumo),
);

// Home do perfil AUDITOR (8 KPIs sem gráfico + próximas auditorias + resumo
// do acesso) — mesmo guard duplo de `/meu` acima, mesmo schema (sem
// `auditor_id`, mesma garantia anti-IDOR).
router.get(
  '/desempenho/meu/home',
  exigirPerfil(PERFIS.AUDITOR),
  authorize(PERM.DESEMPENHO_VISUALIZAR),
  validate(meuResumoSchema, 'query'),
  asyncHandler(controller.meuResumoHome),
);

router.post(
  '/desempenho/metas',
  authorize(PERM.DESEMPENHO_META_GERENCIAR),
  validate(definirMetaSchema),
  asyncHandler(controller.definirMeta),
);

router.post(
  '/desempenho/feedback',
  authorize(PERM.DESEMPENHO_FEEDBACK_REGISTRAR),
  validate(registrarFeedbackSchema),
  asyncHandler(controller.registrarFeedback),
);

router.get(
  '/desempenho/equipe',
  authorize(PERM.DESEMPENHO_EQUIPE_VISUALIZAR),
  validate(meuResumoSchema, 'query'),
  asyncHandler(controller.resumoEquipe),
);

// Rota específica ANTES da paramétrica não é um problema aqui — "/equipe"
// não bate no padrão `:auditorId` (que exige um id numérico), mas a ordem
// abaixo é a mesma prudência de `main.js` no frontend.
//
// Aceita QUALQUER uma das duas permissões (nunca as duas exigidas juntas):
// `equipe_visualizar` é como o GESTOR chega a alguém da própria equipe;
// `organizacao_visualizar` é como a Diretoria/Admin chega, DEPOIS de navegar
// gestor → equipe (nunca direto). A Diretoria propositalmente NÃO tem
// `equipe_visualizar` — essa permissão também controla o link de menu da
// lista plana "Desempenho da Equipe", que a Diretoria nunca pode ver.
router.get(
  '/desempenho/equipe/:auditorId',
  authorize([PERM.DESEMPENHO_EQUIPE_VISUALIZAR, PERM.DESEMPENHO_ORGANIZACAO_VISUALIZAR]),
  validate(paramsAuditorSchema, 'params'),
  validate(meuResumoSchema, 'query'),
  asyncHandler(controller.resumoDoAuditor),
);

/**
 * Navegação organizacional (Diretoria/Admin — correção de hierarquia de
 * acesso): Gestor de Auditoria → Equipe → Auditor → Desempenho. Permissão
 * própria (`desempenho.organizacao_visualizar`), separada de
 * `desempenho.equipe_visualizar` — um GESTOR_AUDITORIA/GESTOR_LOJA (que TEM
 * `equipe_visualizar` para a própria equipe) não deve conseguir navegar a
 * equipe de OUTRO gestor só por isso.
 */
// Lista única de auditores e gestores com nota 0–100 e selo (aba Equipes, 01/12/2026).
router.get(
  '/desempenho/organizacao/pessoas',
  authorize(PERM.DESEMPENHO_ORGANIZACAO_VISUALIZAR),
  validate(meuResumoSchema, 'query'),
  asyncHandler(controller.listarPessoas),
);

router.get(
  '/desempenho/organizacao/pessoas/:usuarioId/atividade',
  authorize(PERM.DESEMPENHO_ORGANIZACAO_VISUALIZAR),
  validate(paramsUsuarioSchema, 'params'),
  validate(atividadeSchema, 'query'),
  asyncHandler(controller.atividadeDaPessoa),
);

router.get(
  '/desempenho/organizacao/pessoas/:usuarioId',
  authorize(PERM.DESEMPENHO_ORGANIZACAO_VISUALIZAR),
  validate(paramsUsuarioSchema, 'params'),
  validate(meuResumoSchema, 'query'),
  asyncHandler(controller.perfilDaPessoa),
);

router.get(
  '/desempenho/organizacao/pessoas/:usuarioId/erros',
  authorize(PERM.DESEMPENHO_ORGANIZACAO_VISUALIZAR),
  validate(paramsUsuarioSchema, 'params'),
  validate(errosDaPessoaSchema, 'query'),
  asyncHandler(controller.errosDaPessoa),
);

router.get(
  '/desempenho/organizacao/gestores',
  authorize(PERM.DESEMPENHO_ORGANIZACAO_VISUALIZAR),
  validate(meuResumoSchema, 'query'),
  asyncHandler(controller.listarGestores),
);

router.get(
  '/desempenho/organizacao/gestores/:gestorId/equipes',
  authorize(PERM.DESEMPENHO_ORGANIZACAO_VISUALIZAR),
  validate(paramsGestorSchema, 'params'),
  asyncHandler(controller.listarEquipesDoGestor),
);

router.get(
  '/desempenho/organizacao/gestores/:gestorId/equipes/:tipo/:equipeId',
  authorize(PERM.DESEMPENHO_ORGANIZACAO_VISUALIZAR),
  validate(paramsEquipeSchema, 'params'),
  validate(meuResumoSchema, 'query'),
  asyncHandler(controller.resumoDaEquipe),
);

export default router;
