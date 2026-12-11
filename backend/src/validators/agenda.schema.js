import { z } from 'zod';
import { idSchema, dataISOSchema as dataISO } from './comum.schema.js';
import { SITUACAO, TIPOS_AUDITORIA } from '../services/calculo/agenda.js';

/**
 * Filtros da Agenda de Auditorias (RN-42).
 *
 * Todo filtro aqui RESTRINGE o que o escopo do usuário já permite — nenhum
 * amplia. `loja_id`/`regional_id`/`auditor_id`/`gestor_id` fora do alcance do
 * principal simplesmente não casam com nenhuma linha (o escopo já filtrou
 * antes); não existe um valor que "destrave" mais dado do que o token
 * autoriza.
 */


// Janela de calendário: cobre a grade mensal inteira (até 6 semanas, ~42
// dias) com folga generosa para navegação, sem permitir "o histórico
// inteiro de uma vez" — nenhuma tela da Agenda pede mais que isso de uma vez.
const JANELA_MAXIMA_DIAS = 93;

function diasEntre(de, ate) {
  const [anoDe, mesDe, diaDe] = de.split('-').map(Number);
  const [anoAte, mesAte, diaAte] = ate.split('-').map(Number);
  const msDe = Date.UTC(anoDe, mesDe - 1, diaDe);
  const msAte = Date.UTC(anoAte, mesAte - 1, diaAte);
  return Math.round((msAte - msDe) / 86_400_000);
}

const filtrosAgenda = {
  loja_id: idSchema.optional(),
  regional_id: idSchema.optional(),
  auditor_id: idSchema.optional(),
  gestor_id: idSchema.optional(),
  situacao: z.enum(Object.values(SITUACAO)).optional(),
  tipo: z.enum(TIPOS_AUDITORIA).optional(),
};

export const eventosAgendaSchema = z
  .object({ de: dataISO, ate: dataISO, ...filtrosAgenda })
  .superRefine((dados, ctx) => {
    const dias = diasEntre(dados.de, dados.ate);
    if (dias < 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ate'],
        message: 'A data final não pode ser anterior à inicial.',
      });
      return;
    }
    if (dias > JANELA_MAXIMA_DIAS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ate'],
        message: `Janela máxima de ${JANELA_MAXIMA_DIAS} dias.`,
      });
    }
  });

export const resumoAgendaSchema = z.object({
  ...filtrosAgenda,
  limite: z.coerce.number().int().min(1).max(20).optional().default(8),
});
