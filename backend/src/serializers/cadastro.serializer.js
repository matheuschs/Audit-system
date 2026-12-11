import { formatarCnpj } from '../utils/cnpj.js';
import { CAMPOS_TEXTO, CAMPOS_BOOLEANOS, CAMPOS_COORDENADA } from '../utils/camposExtrasLoja.js';

/** Whitelist explícita do que sai da API — nunca spread do registro do banco. */

/** Campos comerciais/PDV (migration 1700000039). NUMERIC chega do pg como texto. */
function serializarExtrasLoja(l) {
  const saida = {};
  for (const campo of Object.keys(CAMPOS_TEXTO)) saida[campo] = l[campo] ?? null;
  for (const campo of CAMPOS_BOOLEANOS) saida[campo] = l[campo] ?? null;
  for (const campo of Object.keys(CAMPOS_COORDENADA)) saida[campo] = l[campo] == null ? null : Number(l[campo]);
  return saida;
}

export function serializarLoja(l) {
  if (!l) return null;
  return {
    id: String(l.id),
    codigo_loja: l.codigo_loja,
    nome_loja: l.nome_loja,
    nome_fantasia: l.nome_fantasia ?? null,
    cnpj: l.cnpj ?? null,
    cnpj_formatado: l.cnpj ? formatarCnpj(l.cnpj) : null,
    regional: l.regional_id
      ? { id: String(l.regional_id), codigo: l.regional_codigo ?? null, nome: l.regional_nome ?? null }
      : null,
    marca: l.marca_id
      ? { id: String(l.marca_id), codigo: l.marca_codigo ?? null, nome: l.marca_nome ?? null }
      : null,
    estado: l.estado ?? null,
    cidade: l.cidade ?? null,
    endereco: l.endereco ?? null,
    cep: l.cep ?? null,
    tipo_loja: l.tipo_loja,
    status: l.status,
    timezone: l.timezone,
    observacoes: l.observacoes ?? null,
    prefixos_ean: l.prefixos_ean ?? [],
    ...serializarExtrasLoja(l),
    created_at: l.created_at,
    updated_at: l.updated_at,
    // Só quem calculou manda (hoje `GET /lojas/minha`, para a tela de
    // Produtos mostrar o tamanho do catálogo de cada loja). Condicional para
    // não inventar um `total_produtos: null` nas outras rotas de loja, que
    // não contam produto nenhum.
    ...(l.total_produtos !== undefined ? { total_produtos: l.total_produtos } : {}),
  };
}

export function serializarProduto(p) {
  if (!p) return null;
  return {
    id: String(p.id),
    codigo_produto: p.codigo_produto,
    descricao: p.descricao,
    descricao_reduzida: p.descricao_reduzida ?? null,
    unidade_medida: p.unidade_medida,
    categoria: p.categoria ?? null,
    subcategoria: p.subcategoria ?? null,
    fabricante: p.fabricante ?? null,
    foto_url: p.foto_url ?? null,
    controla_serial: p.controla_serial,
    marcado_critico: p.marcado_critico,
    score_risco: p.score_risco ?? null,
    origem_cadastro: p.origem_cadastro,
    ativo: p.ativo,
    codigos_barras: (p.codigos_barras ?? []).map((c) => ({
      id: String(c.id),
      codigo_barras: c.codigo_barras,
      tipo: c.tipo,
      principal: c.principal,
      fator_conversao: c.fator_conversao,
      ...(c.ativo !== undefined ? { ativo: c.ativo } : {}),
    })),
    created_at: p.created_at,
    updated_at: p.updated_at,
  };
}

/**
 * Importação de cadastro de produtos.
 *
 * `arquivo_path` fica FORA da resposta de propósito: é caminho interno do
 * storage e não interessa a tela nenhuma — o que o usuário precisa ver é o
 * nome do arquivo dele e o hash que prova a origem do cadastro.
 */
export function serializarImportacaoProduto(i) {
  if (!i) return null;
  return {
    id: String(i.id),
    arquivo_nome: i.arquivo_nome,
    arquivo_hash: i.arquivo_hash,
    arquivo_bytes: Number(i.arquivo_bytes),
    formato: i.formato,
    status: i.status,
    total_linhas: i.total_linhas,
    linhas_novas: i.linhas_novas,
    linhas_existentes: i.linhas_existentes,
    linhas_erro: i.linhas_erro,
    produtos_criados: i.produtos_criados,
    codigos_barras_criados: i.codigos_barras_criados,
    resumo: i.resumo ?? null,
    created_at: i.created_at,
    aplicada_em: i.aplicada_em ?? null,
  };
}

/**
 * Importação de cadastro de lojas.
 *
 * `arquivo_path` fica FORA da resposta de propósito, mesmo raciocínio de
 * `serializarImportacaoProduto`: é caminho interno do storage — o que o
 * usuário precisa ver é o nome do arquivo dele e o hash que prova a origem
 * do cadastro.
 */
export function serializarImportacaoLoja(i) {
  if (!i) return null;
  return {
    id: String(i.id),
    arquivo_nome: i.arquivo_nome,
    arquivo_hash: i.arquivo_hash,
    arquivo_bytes: Number(i.arquivo_bytes),
    formato: i.formato,
    status: i.status,
    mapeamento: i.mapeamento ?? null,
    total_linhas: i.total_linhas,
    criados: i.criados,
    atualizados: i.atualizados ?? 0,
    ignorados: i.ignorados,
    falhas: i.falhas,
    resultado: i.resultado ?? null,
    created_at: i.created_at,
    concluida_em: i.concluida_em ?? null,
    expira_em: i.expira_em,
  };
}

export function serializarBasico(b) {
  if (!b) return null;
  return {
    id: String(b.id),
    codigo: b.codigo,
    nome: b.nome,
    ativo: b.ativo,
    // Só regional tem a coluna (`email`, contato do gestor regional) —
    // marca não passa por aqui com essa chave no objeto.
    ...(b.email !== undefined ? { email: b.email } : {}),
    // UF (Nordeste) e gestor: também só da regional.
    ...(b.uf !== undefined ? { uf: b.uf } : {}),
    ...(b.gestor_usuario_id !== undefined ? {
      gestor: b.gestor_usuario_id
        ? { id: String(b.gestor_usuario_id), nome: b.gestor_nome ?? null, email: b.gestor_email ?? null }
        : null,
    } : {}),
    created_at: b.created_at,
    updated_at: b.updated_at,
  };
}

export function serializarCriticidade(c) {
  if (!c) return null;
  return {
    id: String(c.id),
    codigo: c.codigo,
    nome: c.nome,
    cor_hex: c.cor_hex,
    base_calculo: c.base_calculo,
    valor_min: c.valor_min,
    valor_max: c.valor_max ?? null,
    ordem: c.ordem,
    exige_justificativa: c.exige_justificativa,
    exige_evidencia: c.exige_evidencia,
    exige_terceira_contagem: c.exige_terceira_contagem,
    escopo_tipo: c.escopo_tipo,
    escopo_id: c.escopo_id === null || c.escopo_id === undefined ? null : String(c.escopo_id),
    ativo: c.ativo,
  };
}

export function serializarMotivo(m) {
  if (!m) return null;
  return {
    id: String(m.id),
    codigo: m.codigo,
    nome: m.nome,
    descricao: m.descricao ?? null,
    tipo_aplicavel: m.tipo_aplicavel,
    categoria: m.categoria ?? null,
    exige_observacao: m.exige_observacao,
    exige_evidencia: m.exige_evidencia,
    ordem: m.ordem,
    ativo: m.ativo,
  };
}

/** Motivo de devolução/reprovação de etapa (T32) — domínio à parte de `serializarMotivo`. */
export function serializarMotivoDevolucao(m) {
  if (!m) return null;
  return {
    id: String(m.id),
    codigo: m.codigo,
    nome: m.nome,
    descricao: m.descricao ?? null,
    aplicavel_a: m.aplicavel_a,
    ordem: m.ordem,
    ativo: m.ativo,
  };
}

export function serializarConfiguracao(c) {
  if (!c) return null;
  return {
    id: String(c.id),
    chave: c.chave,
    valor: c.valor,
    tipo_dado: c.tipo_dado,
    descricao: c.descricao ?? null,
    editavel: c.editavel,
    escopo_tipo: c.escopo_tipo,
    escopo_id: c.escopo_id === null || c.escopo_id === undefined ? null : String(c.escopo_id),
    updated_at: c.updated_at,
  };
}

/** Aplica um serializer sobre a página paginada. */
export function pagina(resultado, serializer) {
  return { data: resultado.data.map(serializer), meta: resultado.meta };
}

export default {
  serializarLoja,
  serializarProduto,
  serializarImportacaoProduto,
  serializarImportacaoLoja,
  serializarBasico,
  serializarCriticidade,
  serializarMotivo,
  serializarMotivoDevolucao,
  serializarConfiguracao,
  pagina,
};
