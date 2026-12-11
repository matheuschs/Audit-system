import { Router } from 'express';
import { verificarConexao, migrationsAplicadas } from '../config/database.js';

const router = Router();

/** Liveness: o processo está de pé. Não toca no banco. */
router.get('/health', (req, res) => {
  res.json({ status: 'ok', uptime_segundos: Math.round(process.uptime()) });
});

/** Readiness: banco conectado e migrations aplicadas. */
router.get('/health/ready', async (req, res) => {
  const checks = { banco: false, migrations: false };
  try {
    checks.banco = await verificarConexao();
    const m = await migrationsAplicadas();
    checks.migrations = m.ok;
    checks.migrations_total = m.total;
  } catch (erro) {
    checks.erro = erro.message;
  }

  const pronto = checks.banco && checks.migrations;
  res.status(pronto ? 200 : 503).json({ status: pronto ? 'ok' : 'indisponivel', checks });
});

export default router;
