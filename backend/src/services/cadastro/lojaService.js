import { ACAO_LOG } from '../../config/constants.js';
import { withTransaction } from '../../config/database.js';
import { ConflitoError, NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import lojaRepo from '../../repositories/loja.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import cadastrosBasicosRepo from '../../repositories/cadastrosBasicos.repository.js';
import permissaoService from '../auth/permissaoService.js';
import { cnpjValido, apenasDigitos } from '../../utils/cnpj.js';
import { camposFaltantes, lojaCompleta } from './lojaValidator.js';

/** Regras de negócio de lojas. */

const ROTULO_CAMPO = {
  codigo_loja: 'Código da loja',
  nome_loja: 'Nome da loja',
  cnpj: 'CNPJ',
  regional_id: 'Regional',
  marca_id: 'Marca',
  cidade: 'Cidade',
  estado: 'UF',
  lider_responsavel: 'Responsável da loja',
};

function listarRotulos(campos) {
  return campos.map((c) => ROTULO_CAMPO[c] ?? c).join(', ');
}

export async function listar(filtros, principal) {
  return lojaRepo.listar(
    { ...filtros, limite: filtros.limit },
    {
      // O filtro de escopo é aplicado na query: o usuário não recebe e depois
      // filtra — ele nunca chega a receber a loja fora do seu alcance.
      montarFiltroEscopo: (proximoIndice) =>
        permissaoService.filtroEscopoSql(principal, {
          colunaLoja: 'l.id',
          colunaRegional: 'l.regional_id',
          proximoIndice,
        }),
    },
  );
}

/**
 * Lojas que o PRÓPRIO usuário alcança, sem exigir `loja.listar`.
 *
 * Alimenta os seletores de loja (auditorias, filtros). A pessoa escolhe a
 * loja e só então vê/importa os SKUs dela. Um GESTOR_LOJA (escopo fixo em 1
 * loja) não tem `loja.listar` (RN-35, mesmo motivo documentado em
 * `filtrosAuditorias.js` no frontend) e mesmo assim precisa saber qual é a
 * própria loja — com uma loja só, a tela entra direto no catálogo dela.
 *
 */
export async function minhasLojas(principal, { status } = {}) {
  const montarFiltroEscopo = (proximoIndice) =>
    permissaoService.filtroEscopoSql(principal, {
      colunaLoja: 'l.id',
      colunaRegional: 'l.regional_id',
      proximoIndice,
    });

  // Todas as páginas, não só a primeira: com um teto de 100 a loja nº 101 sumia da
  // aba Produtos (e dos filtros que usam esta lista), e sem ela não dá para importar
  // as SKUs dela. A trava de segurança evita um laço sem fim se o cursor não avançar.
  const lojas = [];
  let cursor;
  for (let pagina = 0; pagina < 50; pagina += 1) {
    // eslint-disable-next-line no-await-in-loop -- cada página depende do cursor da anterior.
    const resposta = await lojaRepo.listar({ limite: 200, status, cursor }, { montarFiltroEscopo });
    lojas.push(...resposta.data);
    cursor = resposta.meta.cursor;
    if (!resposta.meta.tem_mais || !cursor) break;
  }

  return lojas;
}

export async function obter(id, principal) {
  const loja = await lojaRepo.buscarPorId(id);
  if (!loja) throw new NaoEncontradoError('Loja');

  if (!permissaoService.podeAcessarLoja(principal, {
    lojaId: loja.id,
    regionalId: loja.regional_id,
  })) {
    // 404 em vez de 403: confirmar a existência de um recurso fora do escopo
    // já é informação que o usuário não deveria ter.
    throw new NaoEncontradoError('Loja');
  }

  return loja;
}

export async function criar(dados, autor) {
  await validarUnicidade(dados);

  // Status default do repository é 'ATIVA' quando omitido — então uma loja
  // criada sem `status` precisa estar completa tanto quanto uma criada com
  // `status: 'ATIVA'` explícito. Só EM_IMPLANTACAO/INATIVA/ENCERRADA podem
  // nascer incompletas.
  if ((dados.status ?? 'ATIVA') === 'ATIVA') {
    const faltantes = camposFaltantes(dados);
    if (faltantes.length) {
      throw new RegraNegocioError(
        'LOJA_INCOMPLETA_NAO_PODE_ATIVAR',
        `Não é possível cadastrar a loja como Ativa: faltam os campos ${listarRotulos(faltantes)}.`,
        { campos: faltantes },
      );
    }
  }

  return withTransaction(async (client) => {
    const loja = await lojaRepo.criar({ ...dados, autor_id: autor.id }, { client });

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.CRIAR,
        entidade: 'lojas',
        entidadeId: loja.id,
        valoresNovos: dados,
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return loja;
  });
}

/**
 * `origem: 'IMPORTACAO'` — atualização em lote pela importação de planilha.
 * A planilha comercial atualiza dezenas de lojas que nasceram antes do
 * responsável obrigatório (RN-43) e não traz responsável; cobrar o campo aqui
 * bloquearia a atualização inteira por um dado que a planilha nem toca. A
 * regra da importação é: não deixar a loja mais incompleta do que já estava,
 * e não ativar loja incompleta. Pela tela, a regra de sempre continua.
 */
export async function atualizar(id, dados, autor, { origem } = {}) {
  const anterior = await lojaRepo.buscarPorId(id);
  if (!anterior) throw new NaoEncontradoError('Loja');

  await validarUnicidade(dados, id);

  // Estado final mesclado: mesma semântica do COALESCE do repository — um
  // campo omitido em `dados` preserva o valor anterior. Validamos o
  // resultado, não só o que foi enviado, porque é nele que a loja vai viver.
  const mesclado = { ...anterior, ...dados };

  if (origem === 'IMPORTACAO') {
    const faltantes = camposFaltantes(mesclado);
    const jaFaltavam = new Set(camposFaltantes(anterior));
    const ativando = mesclado.status === 'ATIVA' && anterior.status !== 'ATIVA';
    const piorou = faltantes.filter((c) => !jaFaltavam.has(c));
    if (piorou.length || (ativando && faltantes.length)) {
      throw new RegraNegocioError(
        'LOJA_NAO_PODE_FICAR_INCOMPLETA',
        `A loja ficaria sem: ${listarRotulos(piorou.length ? piorou : faltantes)}.`,
        { campos: piorou.length ? piorou : faltantes },
      );
    }
  } else if (mesclado.status === 'ATIVA') {
    const faltantes = camposFaltantes(mesclado);
    if (faltantes.length) {
      throw new RegraNegocioError(
        'LOJA_INCOMPLETA_NAO_PODE_ATIVAR',
        `Não é possível salvar a loja como Ativa: faltam os campos ${listarRotulos(faltantes)}.`,
        { campos: faltantes },
      );
    }
  } else if (lojaCompleta(anterior)) {
    // A loja já era válida antes da edição — editar não pode torná-la
    // incompleta, mesmo que o novo status não seja ATIVA.
    const faltantes = camposFaltantes(mesclado);
    if (faltantes.length) {
      throw new RegraNegocioError(
        'LOJA_NAO_PODE_FICAR_INCOMPLETA',
        `Esta edição removeria informações obrigatórias da loja: ${listarRotulos(faltantes)}.`,
        { campos: faltantes },
      );
    }
  }

  return withTransaction(async (client) => {
    const loja = await lojaRepo.atualizar(id, { ...dados, autor_id: autor.id }, { client });
    if (!loja) throw new NaoEncontradoError('Loja');

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'lojas',
        entidadeId: id,
        valoresAnteriores: recorte(anterior, dados),
        valoresNovos: dados,
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return loja;
  });
}

export async function desativar(id, autor) {
  const loja = await lojaRepo.buscarPorId(id);
  if (!loja) throw new NaoEncontradoError('Loja');

  // Desativar uma loja com auditoria em andamento deixaria a auditoria órfã,
  // sem loja para reportar. O gestor precisa encerrar ou cancelar antes.
  const aberta = await lojaRepo.auditoriaAberta(id);
  if (aberta) {
    throw new RegraNegocioError(
      'LOJA_COM_AUDITORIA_ABERTA',
      `A loja possui a auditoria ${aberta.numero} em andamento (${aberta.status}). ` +
        'Encerre ou cancele a auditoria antes de desativar a loja.',
      { auditoria_id: String(aberta.id), numero: aberta.numero, status: aberta.status },
    );
  }

  await withTransaction(async (client) => {
    const ok = await lojaRepo.desativar(id, autor.id, { client });
    if (!ok) throw new NaoEncontradoError('Loja');

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.EXCLUIR,
        entidade: 'lojas',
        entidadeId: id,
        valoresAnteriores: { codigo_loja: loja.codigo_loja, nome_loja: loja.nome_loja },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );
  });
}

// ---------------------------------------------------------------------------

async function validarUnicidade(dados, idAtual = null) {
  if (dados.cnpj && !cnpjValido(dados.cnpj)) {
    throw new RegraNegocioError('CNPJ_INVALIDO', 'O CNPJ informado não é válido.');
  }

  if (dados.codigo_loja) {
    const existente = await lojaRepo.buscarPorCodigo(dados.codigo_loja);
    if (existente && String(existente.id) !== String(idAtual)) {
      throw new ConflitoError(
        'CODIGO_LOJA_EM_USO',
        `Já existe uma loja com o código ${dados.codigo_loja}.`,
      );
    }
  }

  if (dados.cnpj) {
    const cnpjNormalizado = apenasDigitos(dados.cnpj);
    const existente = await lojaRepo.buscarPorCnpj(cnpjNormalizado);
    if (existente && String(existente.id) !== String(idAtual)) {
      throw new ConflitoError(
        'CNPJ_EM_USO',
        `Já existe uma loja cadastrada com este CNPJ (${existente.codigo_loja}).`,
      );
    }
  }

  if (dados.regional_id) {
    const regional = await cadastrosBasicosRepo.regionais.buscarPorId(dados.regional_id);
    if (!regional) {
      throw new RegraNegocioError('REGIONAL_INEXISTENTE', 'A regional informada não existe.');
    }
    if (!regional.ativo) {
      throw new RegraNegocioError(
        'REGIONAL_INATIVA',
        `A regional "${regional.nome}" está inativa e não pode ser usada.`,
      );
    }
  }

  if (dados.marca_id) {
    const marca = await cadastrosBasicosRepo.marcas.buscarPorId(dados.marca_id);
    if (!marca) {
      throw new RegraNegocioError('MARCA_INEXISTENTE', 'A marca informada não existe.');
    }
    if (!marca.ativo) {
      throw new RegraNegocioError(
        'MARCA_INATIVA',
        `A marca "${marca.nome}" está inativa e não pode ser usada.`,
      );
    }
  }
}

function recorte(anterior, novos) {
  const saida = {};
  for (const campo of Object.keys(novos)) {
    if (campo in anterior) saida[campo] = anterior[campo];
  }
  return saida;
}

export default { listar, minhasLojas, obter, criar, atualizar, desativar };
