import auditoriaRepo from '../../repositories/auditoria.repository.js';
import usuarioRepo from '../../repositories/usuario.repository.js';
import { ORIGEM } from './catalogoEventos.js';
import { CHAVES } from '../../config/parametros.js';
import configService from '../config/configService.js';

/**
 * Traduz as regras de destinatário do catálogo em pessoas de verdade.
 *
 * O catálogo declara a INTENÇÃO ("os gestores participantes", "a diretoria",
 * "quem foi atribuído"); este módulo é o único que sabe consultar o banco para
 * transformar isso numa lista. A separação é o que mantém `catalogoEventos.js`
 * testável sem banco e concentra num arquivo só a pergunta delicada de "quem
 * pode ser avisado disto".
 *
 * Duas garantias que valem para toda origem, sem exceção:
 *
 * · Ninguém é avisado duas vezes do mesmo fato. Um gestor que também é
 *   participante casa com duas regras; a deduplicação por id resolve antes de
 *   qualquer envio (a chave de idempotência é a segunda linha de defesa, não a
 *   primeira).
 * · Só usuário ativo. `listarContatos` filtra `ativo`/`deleted_at`, então uma
 *   pessoa desligada da empresa não recebe e-mail nem WhatsApp mesmo que ainda
 *   conste como participante de uma auditoria antiga.
 */

async function idsDaRegra(regra, contexto, { client } = {}) {
  switch (regra.origem) {
    case ORIGEM.PARTICIPANTES: {
      if (!contexto.auditoria?.id) return [];
      const participantes = await auditoriaRepo.listarParticipantes(
        contexto.auditoria.id, { client },
      );
      return participantes
        .filter((p) => p.ativo && regra.papeis.includes(p.papel))
        .map((p) => p.usuario_id);
    }

    case ORIGEM.PERFIL_DA_LOJA: {
      const usuarios = await usuarioRepo.listarPorPerfilEscopo({
        perfil: regra.perfil,
        lojaId: contexto.loja?.id ?? null,
        regionalId: contexto.loja?.regional_id ?? null,
      }, { client });
      return usuarios.map((u) => u.id);
    }

    case ORIGEM.PERFIL_GLOBAL: {
      // Passa loja/regional quando o evento tem uma: um diretor regional
      // precisa saber de uma divergência crítica da região dele, ainda que não
      // tenha escopo global. Sem loja no contexto, só escopo GLOBAL alcança.
      const usuarios = await usuarioRepo.listarPorPerfilEscopo({
        perfil: regra.perfil,
        lojaId: contexto.loja?.id ?? null,
        regionalId: contexto.loja?.regional_id ?? null,
      }, { client });
      return usuarios.map((u) => u.id);
    }

    case ORIGEM.USUARIO_DO_CONTEXTO: {
      const id = contexto[regra.campo];
      return id ? [id] : [];
    }

    default:
      throw new Error(`Origem de destinatário desconhecida: ${regra.origem}`);
  }
}

/**
 * @returns {Promise<Array<{id, nome, email, telefone}>>} contatos únicos e ativos
 */
/**
 * Tira do conjunto quem provocou o fato — a menos que `notificacao.avisar_autor` esteja
 * ligado — e só quando sobra alguém para avisar. Função pura, testada à parte.
 */
export function semAutor(ids, autorId, avisarAutor = false) {
  if (!avisarAutor && autorId && ids.size > 1) ids.delete(String(autorId));
  return ids;
}

export async function resolver(evento, contexto, { client } = {}) {
  const ids = new Set();

  for (const regra of evento.destinatarios) {
    for (const id of await idsDaRegra(regra, contexto, { client })) {
      ids.add(String(id));
    }
  }

  // Quem provocou o fato não precisa ser avisado do próprio ato: acabou de
  // clicar no botão. Vale só quando o evento tem outros destinatários — se
  // sobrar ninguém, é melhor avisar do que não registrar nada.
  // O parâmetro `notificacao.avisar_autor` (global, desligado por padrão) inverte isso.
  const avisarAutor = await configService.resolverBooleano(CHAVES.NOTIFICACAO_AVISAR_AUTOR, {}, false);
  semAutor(ids, contexto.autor?.id, avisarAutor);

  if (!ids.size) return [];
  return usuarioRepo.listarContatos([...ids], { client });
}

export default { resolver, semAutor };
