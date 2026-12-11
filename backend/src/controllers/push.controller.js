import pushService from '../services/push/pushService.js';
import env from '../config/env.js';
import { dadosValidados } from '../middlewares/validate.js';

/** Push web (Fase 8+) — auto-serviço: cada usuário só gerencia a própria inscrição. */

export async function chavePublica(req, res) {
  res.json({
    habilitado: pushService.habilitado(),
    chave_publica: env.VAPID_PUBLIC_KEY ?? null,
  });
}

export async function inscrever(req, res) {
  const subscription = dadosValidados(req, 'body');
  await pushService.inscrever({
    usuarioId: req.principal.sub,
    subscription,
    userAgent: req.get('user-agent'),
  });
  res.status(201).end();
}

export async function cancelar(req, res) {
  const { endpoint } = dadosValidados(req, 'body');
  await pushService.cancelar({ usuarioId: req.principal.sub, endpoint });
  res.status(204).end();
}

export default { chavePublica, inscrever, cancelar };
