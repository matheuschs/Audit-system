import { CHAVES } from '../../config/parametros.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import contagemRepo from '../../repositories/contagem.repository.js';
import configService from '../config/configService.js';
import setoresService from '../auditoria/setoresService.js';
import { ordenarListaCega } from '../auditoria/recontagemService.js';
import contagemService from './contagemService.js';

/**
 * "O que eu recontar?" — a lista da recontagem para o auditor.
 *
 * Sem ela, quem recontava só via "0 de N SKUs" e tinha de adivinhar quais
 * produtos eram. Sai o produto e o setor onde procurá-lo, MAIS NADA (RN-17):
 * nem saldo, nem o que ele mesmo contou antes, nem por que o item foi
 * recontado. O único dado de andamento é `contado` (já bipado nesta rodada).
 *
 * No modelo de setores atribuídos cada auditor recebe só os itens dos SEUS
 * setores — é o que a recontagem roteada por setor promete. Ordem
 * embaralhada quando o parâmetro pede (R-12): percorrer a loja na mesma
 * sequência da primeira vez repete o erro no mesmo lugar.
 */
export async function listar(auditoriaId, principal) {
  const { auditoria, contagem } = await contagemService.contexto(
    auditoriaId, principal, { exigirAtiva: false },
  );

  // Só existe lista na 2ª contagem em diante (a 1ª conta a loja toda).
  if (!contagem || Number(contagem.numero) < 2) {
    return { contagem: contagem ? { id: contagem.id, numero: contagem.numero } : null, setores: [] };
  }

  const areas = await auditoriaRepo.listarAreas(auditoriaId);
  const atribuidos = setoresService.ehSetorAtribuido(auditoria);
  const visiveis = atribuidos
    ? setoresService.montarSetores(
      auditoria, areas, await auditoriaRepo.listarAtribuicoes(auditoriaId),
      { usuarioId: principal.sub, veTodos: await setoresService.veTodosOsSetores(auditoria, principal) },
    )
    : areas;

  const linhas = await contagemRepo.listarARecontar(contagem.id, { areaIds: visiveis.map((a) => a.id) });
  const embaralhar = await configService.resolverBooleano(
    CHAVES.CONTAGEM_EMBARALHAR_RECONTAGEM,
    { auditoriaId, lojaId: auditoria.loja_id, regionalId: auditoria.regional_id },
    true,
  );

  const setores = visiveis
    .map((area) => {
      const doSetor = linhas.filter((l) => String(l.area_id) === String(area.id));
      const ordem = ordenarListaCega(doSetor.map((l) => String(l.produto_id)), {
        embaralhar, semente: Number(contagem.id) + Number(area.id),
      });
      const porProduto = new Map(doSetor.map((l) => [String(l.produto_id), l]));
      const itens = ordem.map((id) => {
        const l = porProduto.get(id);
        return { produto_id: id, codigo: l.codigo_produto, descricao: l.descricao, contado: l.contado };
      });
      return {
        id: String(area.id),
        nome: area.nome,
        minha_parte: area.minha_parte ?? null,
        total: itens.length,
        contados: itens.filter((i) => i.contado).length,
        itens,
      };
    })
    // Setor sem item nesta rodada não aparece: nada a recontar nele.
    .filter((s) => s.total > 0);

  return { contagem: { id: contagem.id, numero: contagem.numero }, setores };
}

export default { listar };
