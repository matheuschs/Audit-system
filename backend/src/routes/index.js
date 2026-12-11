import { Router } from 'express';

import authRoutes from './auth.routes.js';
import usuariosRoutes from './usuarios.routes.js';
import auditoriasRoutes from './auditorias.routes.js';
import {
  lojasRouter,
  marcasRouter,
  produtosRouter,
  regionaisRouter,
} from './cadastros.routes.js';
import {
  configuracoesRouter,
  criticidadesRouter,
  motivosRouter,
  motivosDevolucaoRouter,
} from './parametrizacao.routes.js';
import centralRoutes from './central.routes.js';
import agendaRoutes from './agenda.routes.js';
import redeRoutes from './rede.routes.js';
import indicadoresRoutes from './indicadores.routes.js';
import relatoriosRoutes from './relatorios.routes.js';
import notificacoesRoutes from './notificacoes.routes.js';
import pushRoutes from './push.routes.js';
import logsRoutes from './logs.routes.js';
import desempenhoRoutes from './desempenho.routes.js';
import authenticate, { exigirSenhaDefinitiva } from '../middlewares/authenticate.js';
import { limitePadrao } from '../middlewares/rateLimit.js';
import {
  ACAO_LOG,
  ESCOPO,
  MODULOS_LOG,
  PERFIS,
  PERM,
  ROTULO_ACAO_LOG,
} from '../config/constants.js';

const router = Router();

/**
 * Router raiz da API (/api/v1).
 *
 * Regra estrutural: rota conhece apenas o controller — nunca service, nunca SQL.
 */

router.get('/', (req, res) => {
  res.json({ sistema: 'StockLens', versao: 'v1' });
});

router.use('/auth', authRoutes);

// Tudo abaixo exige autenticação.
router.use(authenticate, exigirSenhaDefinitiva, limitePadrao);

/**
 * Fonte única de enums para o frontend — evita listas duplicadas no cliente.
 * Exige login: o catálogo de permissões e o vocabulário da trilha descrevem por
 * dentro o modelo de acesso do sistema, e não há motivo para mostrá-los a quem
 * não se autenticou.
 */
router.get('/meta/enums', (req, res) => {
  res.json({
    perfis: PERFIS,
    escopos: ESCOPO,
    permissoes: Object.values(PERM),
    acoes_log: ACAO_LOG,
    // Vocabulário da trilha de auditoria. Vem daqui pelo mesmo motivo dos
    // demais enums: o filtro por módulo é resolvido no WHERE, e uma cópia
    // no cliente poderia oferecer opção que o servidor não reconhece.
    modulos_log: MODULOS_LOG.map(({ codigo, rotulo }) => ({ codigo, rotulo })),
    rotulos_acao_log: ROTULO_ACAO_LOG,
  });
});

router.use('/usuarios', usuariosRoutes);

router.use('/auditorias', auditoriasRoutes);

router.use('/lojas', lojasRouter);
router.use('/produtos', produtosRouter);
router.use('/regionais', regionaisRouter);
router.use('/marcas', marcasRouter);

router.use('/configuracoes', configuracoesRouter);
router.use('/criticidades', criticidadesRouter);
router.use('/motivos-divergencia', motivosRouter);
router.use('/motivos-devolucao', motivosDevolucaoRouter);

// Central de Auditoria — a leitura consolidada do gestor. Vive ao lado dos
// indicadores porque lê as mesmas tabelas agregadas, com a mesma permissão.
router.use(centralRoutes);

// Agenda de Auditorias — calendário das auditorias programadas (RN-42).
// Permissão própria (`agenda.visualizar`); todos os perfis a têm desde 18/11/2026.
router.use(agendaRoutes);

// Não Conformidades — a tela de rede sobre divergência e tratativa. Define
// os próprios prefixos internamente.
router.use(redeRoutes);

// Já define os prefixos /dashboard e /indicadores internamente — os dois
// vivem juntos porque leem exatamente as mesmas tabelas agregadas.
router.use(indicadoresRoutes);
router.use(relatoriosRoutes);
router.use('/notificacoes', notificacoesRoutes);
router.use('/push', pushRoutes);

// Trilha de auditoria do sistema — só leitura, protegida por `log.visualizar`.
router.use('/logs', logsRoutes);

// "Meu Desempenho" — cada auditor lê só a própria jornada.
router.use(desempenhoRoutes);

export default router;
