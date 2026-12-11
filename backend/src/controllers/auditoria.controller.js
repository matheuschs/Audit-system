import auditoriaService from '../services/auditoria/auditoriaService.js';
import cicloVidaService from '../services/auditoria/cicloVidaService.js';
import importacaoService from '../services/importacao/importacaoService.js';
import { gerarModelo } from '../services/importacao/planilhaPadrao.js';
import snapshotRepo from '../repositories/snapshot.repository.js';
import { exigirSaldoVisivel, podeVerSaldo } from '../services/auditoria/saldoVisivel.js';
import historicoAuditoriasService from '../services/auditoria/historicoAuditoriasService.js';
import { dadosValidados } from '../middlewares/validate.js';
import {
  serializarArea,
  serializarAuditoriaPara,
  serializarHistorico,
  serializarImportacao,
  serializarOcorrencia,
  serializarLinhaImportacao,
  serializarParticipante,
  serializarSnapshotItem,
} from '../serializers/auditoria.serializer.js';

function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

// --- cadastro --------------------------------------------------------------

/** Quanto há de histórico hoje (só o Administrador): a tela mostra antes de pedir a confirmação. */
export async function resumoHistorico(req, res) {
  res.json(await historicoAuditoriasService.resumo());
}

/** Apaga TODAS as auditorias (RN-68). Só o Administrador; confirma pelo total digitado. */
export async function apagarHistorico(req, res) {
  res.status(202).json(await historicoAuditoriasService.apagarTudo(
    { confirmarTotal: req.body.confirmar_total },
    { id: req.principal.sub, nome: req.principal.nome, ip: req.ip, userAgent: req.get('user-agent') },
  ));
}

export async function listar(req, res) {
  const resultado = await auditoriaService.listar(dadosValidados(req, 'query'), req.principal);
  res.json({
    data: resultado.data.map((a) =>
      serializarAuditoriaPara(req.principal, a)),
    meta: resultado.meta,
  });
}

export async function obter(req, res) {
  const { id } = dadosValidados(req, 'params');
  const auditoria = await auditoriaService.obter(id, req.principal);
  res.json(
    serializarAuditoriaPara(req.principal, auditoria, { incluirParametros: true }),
  );
}

export async function criar(req, res) {
  const auditoria = await auditoriaService.criar(req.body, autorDe(req), req.principal);
  res.status(201).json(serializarAuditoriaPara(req.principal, auditoria));
}

export async function atualizar(req, res) {
  const { id } = dadosValidados(req, 'params');
  const auditoria = await auditoriaService.atualizar(id, req.body, autorDe(req), req.principal);
  res.json(serializarAuditoriaPara(req.principal, auditoria));
}

export async function historico(req, res) {
  const { id } = dadosValidados(req, 'params');
  const linhas = await auditoriaService.historico(id, req.principal);
  res.json({ data: linhas.map(serializarHistorico) });
}

// --- equipe e áreas --------------------------------------------------------

export async function adicionarParticipante(req, res) {
  const { id } = dadosValidados(req, 'params');
  const lista = await auditoriaService.adicionarParticipante(
    id, req.body, autorDe(req), req.principal,
  );
  res.status(201).json({ data: lista.map(serializarParticipante) });
}

export async function removerParticipante(req, res) {
  const { id, participanteId } = dadosValidados(req, 'params');
  const lista = await auditoriaService.removerParticipante(
    id, participanteId, autorDe(req), req.principal,
  );
  res.json({ data: lista.map(serializarParticipante) });
}

export async function criarArea(req, res) {
  const { id } = dadosValidados(req, 'params');
  const areas = await auditoriaService.criarArea(id, req.body, autorDe(req), req.principal);
  res.status(201).json({ data: areas.map(serializarArea) });
}

export async function iniciarArea(req, res) {
  const { id, areaId } = dadosValidados(req, 'params');
  const areas = await auditoriaService.iniciarArea(id, areaId, autorDe(req), req.principal);
  res.json({ data: areas.map(serializarArea) });
}

export async function concluirArea(req, res) {
  const { id, areaId } = dadosValidados(req, 'params');
  const areas = await auditoriaService.concluirArea(id, areaId, autorDe(req), req.principal);
  res.json({ data: areas.map(serializarArea) });
}

/** GET /auditorias/minhas — tela inicial do Auditor. Sempre as do próprio usuário. */
export async function minhas(req, res) {
  const linhas = await auditoriaService.minhas(req.principal);
  res.json({
    data: linhas.map((a) => ({
      id: String(a.id),
      numero: a.numero,
      tipo: a.tipo,
      status: a.status,
      grupo: a.grupo,
      data_prevista: a.data_prevista,
      hora_inicio_prevista: a.hora_inicio_prevista,
      hora_fim_prevista: a.hora_fim_prevista,
      loja: a.nome_loja,
      setores_atribuidos: a.setores_atribuidos,
      setores_livres: a.setores_livres,
      usa_areas: a.usa_areas,
      meus_setores: a.meus_setores.map((s) => ({
        id: String(s.id), nome: s.nome, linha: s.linha ?? null, rack: s.rack ?? null, tipo: s.tipo ?? 'SETOR',
        minha_parte: s.minha_parte, setor_status: s.setor_status,
      })),
    })),
  });
}

/** Partes dos auditores nos setores (setores atribuídos, migration 041). */
const serializarAtribuicao = (a) => ({
  area_id: String(a.area_id), usuario_id: String(a.usuario_id), nome: a.usuario_nome, status: a.status,
});

export async function definirAuditoresDoSetor(req, res) {
  const { id, areaId } = dadosValidados(req, 'params');
  const lista = await auditoriaService.definirAuditoresDoSetor(
    id, areaId, req.body.usuario_ids, autorDe(req), req.principal,
  );
  res.json({ data: lista.map(serializarAtribuicao) });
}

export async function trocarAuditorDoSetor(req, res) {
  const { id, areaId } = dadosValidados(req, 'params');
  const lista = await auditoriaService.trocarAuditorDoSetor(id, areaId, req.body, autorDe(req), req.principal);
  res.json({ data: lista.map(serializarAtribuicao) });
}

/** O Auditor cria o setor na hora de bipar (migration 043). */
export async function criarSetorNaContagem(req, res) {
  const { id } = dadosValidados(req, 'params');
  const area = await auditoriaService.criarSetorNaContagem(
    id, req.body, autorDe(req), req.principal,
  );
  res.status(201).json(serializarArea(area));
}

/** Os setores que esta loja já usou, para o app oferecer em vez de digitar. */
export async function sugestoesDeSetor(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(await auditoriaService.sugestoesDeSetor(id, req.principal));
}

export async function renomearArea(req, res) {
  const { id, areaId } = dadosValidados(req, 'params');
  const areas = await auditoriaService.renomearArea(
    id, areaId, { nome: req.body.nome, linha: req.body.linha, rack: req.body.rack }, autorDe(req), req.principal,
  );
  res.json({ data: areas.map(serializarArea) });
}

/** DELETE /auditorias/:id/areas/:areaId — setores livres; só setor sem leitura. */
export async function removerArea(req, res) {
  const { id, areaId } = dadosValidados(req, 'params');
  const areas = await auditoriaService.removerArea(id, areaId, autorDe(req), req.principal);
  res.json({ data: areas.map(serializarArea) });
}

export async function reordenarAreas(req, res) {
  const { id } = dadosValidados(req, 'params');
  const areas = await auditoriaService.reordenarAreas(id, req.body.area_ids, autorDe(req), req.principal);
  res.json({ data: areas.map(serializarArea) });
}

// --- ciclo de vida ---------------------------------------------------------

export async function agendar(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(serializarAuditoriaPara(
    req.principal, await cicloVidaService.agendar(id, autorDe(req), req.principal),
  ));
}

export async function iniciar(req, res) {
  const { id } = dadosValidados(req, 'params');
  const auditoria = await cicloVidaService.iniciar(id, autorDe(req), req.principal);
  res.json(serializarAuditoriaPara(req.principal, auditoria, { incluirParametros: true }));
}

export async function cancelar(req, res) {
  const { id } = dadosValidados(req, 'params');
  const auditoria = await cicloVidaService.cancelar(
    id, req.body.motivo, autorDe(req), req.principal,
  );
  res.json(serializarAuditoriaPara(req.principal, auditoria));
}

export async function pendenciasEncerramento(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(await cicloVidaService.pendenciasEncerramento(id, req.principal));
}

// --- importação ------------------------------------------------------------

/** Planilha padrão — a MESMA da importação de SKUs (`planilhaPadrao.js`). */
export async function baixarModeloImportacao(req, res) {
  res.set('Content-Disposition', 'attachment; filename="modelo-planilha-padrao.xlsx"');
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(Buffer.from(await gerarModelo()));
}

export async function enviarArquivo(req, res) {
  const { id } = dadosValidados(req, 'params');
  const resultado = await importacaoService.enviar({
    auditoriaId: id,
    arquivo: req.file,
    autor: autorDe(req),
    principal: req.principal,
  });

  res.status(201).json({
    importacao: serializarImportacao(resultado.importacao),
    colunas: resultado.colunas,
    amostra: resultado.amostra,
    mapeamento_sugerido: resultado.sugestao.mapa,
    colunas_nao_mapeadas: resultado.sugestao.nao_mapeadas,
    campos_obrigatorios_faltando: resultado.sugestao.faltando,
    separador_decimal_sugerido: resultado.separador_decimal_sugerido,
    campos_disponiveis: Object.entries(resultado.campos_disponiveis).map(([campo, def]) => ({
      campo,
      rotulo: def.rotulo,
      obrigatorio: def.obrigatorio,
      tipo: def.tipo,
    })),
  });
}

export async function validarImportacao(req, res) {
  const { id, importacaoId } = dadosValidados(req, 'params');
  const resultado = await importacaoService.validar({
    auditoriaId: id,
    importacaoId,
    mapa: req.body.mapeamento,
    separadorDecimal: req.body.separador_decimal,
    autor: autorDe(req),
    principal: req.principal,
  });

  res.json({
    importacao: serializarImportacao(resultado.importacao),
    pode_aplicar: resultado.pode_aplicar,
    total_linhas: resultado.total_linhas,
    linhas_validas: resultado.linhas_validas,
    linhas_ignoradas_sem_saldo: resultado.linhas_ignoradas_sem_saldo,
    resumo: resultado.resumo,
    produtos_nao_cadastrados: resultado.produtos_nao_cadastrados,
    casados_por_ean: resultado.casados_por_ean,
    politica_produto_desconhecido: resultado.politica_produto_desconhecido,
    primeiras_ocorrencias: resultado.primeiras_ocorrencias,
  });
}

export async function aplicarImportacao(req, res) {
  const { id, importacaoId } = dadosValidados(req, 'params');
  const resultado = await importacaoService.aplicar({
    auditoriaId: id,
    importacaoId,
    autor: autorDe(req),
    principal: req.principal,
  });

  res.json({
    snapshot: {
      id: String(resultado.snapshot.id),
      versao: resultado.snapshot.versao,
      total_skus: resultado.snapshot.total_skus,
      total_quantidade: resultado.snapshot.total_quantidade,
      total_valor_custo: resultado.snapshot.total_valor_custo,
      total_valor_venda: resultado.snapshot.total_valor_venda,
      hash: resultado.snapshot.hash_conteudo,
      gerado_em: resultado.snapshot.gerado_em,
    },
    produtos_criados: resultado.produtos_criados,
    itens_ignorados: resultado.itens_ignorados,
    itens_fora_categoria: resultado.itens_fora_categoria,
    // Saldo depois da contagem: os contadores da apuração feita na importação.
    apuracao: resultado.apuracao ?? null,
  });
}

export async function listarImportacoes(req, res) {
  const { id } = dadosValidados(req, 'params');
  const linhas = await importacaoService.listar(id, req.principal);
  res.json({ data: linhas.map(serializarImportacao) });
}

export async function listarOcorrencias(req, res) {
  const { id, importacaoId } = dadosValidados(req, 'params');
  // `valor_original` é o texto cru da célula: pode ser quantidade, custo ou preço.
  exigirSaldoVisivel(req.principal, await auditoriaService.obter(id, req.principal, { comDetalhes: false }));
  const resultado = await importacaoService.ocorrencias(
    id, importacaoId, dadosValidados(req, 'query'), req.principal,
  );
  res.json({ data: resultado.data.map(serializarOcorrencia), meta: resultado.meta });
}

export async function listarLinhasImportacao(req, res) {
  const { id, importacaoId } = dadosValidados(req, 'params');
  exigirSaldoVisivel(req.principal, await auditoriaService.obter(id, req.principal, { comDetalhes: false }));
  const resultado = await importacaoService.linhas(
    id, importacaoId, dadosValidados(req, 'query'), req.principal,
  );
  res.json({ data: resultado.data.map(serializarLinhaImportacao), meta: resultado.meta });
}

// --- snapshot --------------------------------------------------------------

export async function resumoSnapshot(req, res) {
  const { id } = dadosValidados(req, 'params');
  const auditoria = await auditoriaService.obter(id, req.principal, { comDetalhes: false });
  const snapshot = await snapshotRepo.ultimoDaAuditoria(id);

  if (!snapshot) return res.json({ snapshot: null });

  return res.json({
    snapshot: {
      id: String(snapshot.id),
      versao: snapshot.versao,
      congelado_em: snapshot.congelado_em,
      gerado_em: snapshot.gerado_em,
      hash: snapshot.hash_conteudo,
      total_skus: snapshot.total_skus,
      ...(podeVerSaldo(req.principal, auditoria)
        ? {
            total_quantidade: snapshot.total_quantidade,
            total_valor_custo: snapshot.total_valor_custo,
            total_valor_venda: snapshot.total_valor_venda,
          }
        : { saldo_oculto: true }),
    },
    auditoria: { numero: auditoria.numero, status: auditoria.status },
  });
}

export async function listarSnapshot(req, res) {
  const { id } = dadosValidados(req, 'params');
  exigirSaldoVisivel(req.principal, await auditoriaService.obter(id, req.principal, { comDetalhes: false }));

  const snapshot = await snapshotRepo.ultimoDaAuditoria(id);
  if (!snapshot) return res.json({ data: [], meta: { limit: 0, cursor: null, tem_mais: false } });

  const filtros = dadosValidados(req, 'query');
  const resultado = await snapshotRepo.listarItens(snapshot.id, {
    cursor: filtros.cursor,
    limite: filtros.limit,
    q: filtros.q,
  });

  return res.json({ data: resultado.data.map(serializarSnapshotItem), meta: resultado.meta });
}

export default {
  listar, resumoHistorico, apagarHistorico, obter, criar, atualizar, historico,
  adicionarParticipante, removerParticipante, criarArea, renomearArea, removerArea, reordenarAreas,
  iniciarArea, concluirArea, definirAuditoresDoSetor, trocarAuditorDoSetor, minhas,
  criarSetorNaContagem, sugestoesDeSetor,
  agendar, iniciar, cancelar, pendenciasEncerramento,
  baixarModeloImportacao, enviarArquivo, validarImportacao, aplicarImportacao, listarImportacoes, listarOcorrencias,
  listarLinhasImportacao,
  resumoSnapshot, listarSnapshot,
};
