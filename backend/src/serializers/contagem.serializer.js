import { camposDoSetor } from './auditoria.serializer.js';

/**
 * Whitelist das rotas de contagem — o lado cego da API (RN-07).
 *
 * A ausência de custo, preço e quantidade esperada aqui não é economia de
 * payload: é a regra que dá valor à contagem. Auditor que vê "deveria ter 12"
 * conta 12, e a auditoria deixa de medir o estoque para medir a sugestão.
 *
 * Só sai daqui: o que foi contado, quando, por quem e o quanto já andou.
 *
 * Ao acrescentar um campo neste arquivo, a pergunta é uma só — *isto revela,
 * direta ou indiretamente, quanto o sistema espera encontrar?* Se a resposta
 * for "mais ou menos", é não. O `blindCountGuard` é a rede embaixo, não a
 * licença para arriscar.
 */

/** Cabeçalho da auditoria reduzido ao que a tela de contagem precisa. */
export function serializarAuditoriaContagem(a) {
  if (!a) return null;
  return {
    id: String(a.id),
    numero: a.numero,
    status: a.status,
    usa_areas: a.usa_areas,
    setores_atribuidos: Boolean(a.setores_atribuidos),
    // Migration 043: libera criar setor durante a contagem e bipar em
    // qualquer um. A tela usa para mostrar (ou não) o botão "Novo setor".
    setores_livres: Boolean(a.setores_livres),
    loja: {
      id: String(a.loja_id),
      codigo_loja: a.codigo_loja,
      nome_loja: a.nome_loja,
    },
    // total_skus é agregado e entra de propósito: é o denominador do
    // progresso (RN-08). Não revela a quantidade de nenhum produto.
    total_skus: a.total_skus ?? null,
  };
}

export function serializarContagem(c) {
  if (!c) return null;
  return {
    id: String(c.id),
    numero: c.numero,
    escopo: c.escopo,
    motivo_geracao: c.motivo_geracao ?? null,
    status: c.status,
    total_itens_previstos: c.total_itens_previstos,
    iniciada_em: c.iniciada_em,
    iniciada_por_nome: c.iniciada_por_nome ?? null,
    finalizada_em: c.finalizada_em ?? null,
    observacao: c.observacao ?? null,
    ...(c.total_scans !== undefined ? { total_scans: c.total_scans } : {}),
  };
}

export function serializarAreaContagem(a) {
  return {
    id: String(a.id),
    codigo: a.codigo,
    nome: a.nome,
    linha: a.linha ?? null,
    rack: a.rack ?? null,
    tipo: a.tipo ?? 'SETOR',
    ordem: a.ordem,
    status: a.status,
    padrao: a.padrao,
    concluida_em: a.concluida_em ?? null,
    ...camposDoSetor(a),
  };
}

/**
 * Área com progresso agregado ("setor" na UI do Auditor, S01) — mesma regra
 * de `serializarAreaContagem`, com os totais que só fazem sentido dentro de
 * uma contagem específica. `total_previsto`/`total_contado` são contagens de
 * SKUs distintos (RN-08), nunca quantidade esperada de produto nenhum.
 */
export function serializarAreaComProgresso(a) {
  return {
    id: String(a.area_id),
    codigo: a.codigo,
    nome: a.nome,
    linha: a.linha ?? null,
    rack: a.rack ?? null,
    tipo: a.tipo ?? 'SETOR',
    ordem: a.ordem,
    status: a.status,
    concluida_em: a.concluida_em ?? null,
    total_previsto: Number(a.total_previsto ?? 0),
    total_contado: Number(a.total_contado ?? 0),
    // Soma das unidades bipadas no setor ("n produtos de m SKUs": n = isto, m = total_contado).
    unidades_contadas: Number(a.unidades_contadas ?? 0),
    ...camposDoSetor(a),
  };
}

/**
 * Uma leitura, como o auditor a vê na lista de "últimas bipagens".
 *
 * `quantidade_aplicada` sai porque é o efeito real da leitura — bipar a caixa
 * fechada soma 12, e esconder isso faria o contador na tela parecer errado.
 */
export function serializarLeitura(s) {
  return {
    id: String(s.id),
    client_uuid: s.client_uuid,
    codigo_lido: s.codigo_lido,
    tipo_entrada: s.tipo_entrada,
    quantidade: s.quantidade,
    fator_conversao: s.fator_conversao,
    quantidade_aplicada: s.quantidade_aplicada,
    status: s.status,
    lido_em: s.lido_em,
    registrado_em: s.registrado_em,
    estorna_scan_id: s.estorna_scan_id ? String(s.estorna_scan_id) : null,
    area_id: s.area_id ? String(s.area_id) : null,
    produto: s.produto_id
      ? {
          id: String(s.produto_id),
          codigo_produto: s.codigo_produto ?? null,
          descricao: s.descricao ?? null,
          unidade_medida: s.unidade_medida ?? null,
        }
      : null,
    ...(s.usuario_nome ? { usuario_nome: s.usuario_nome } : {}),
    // Quem bipou e em que setor (03/11/2026). `usuario_gestor` marca a
    // leitura feita pelo gestor da auditoria.
    usuario_id: s.usuario_id ? String(s.usuario_id) : null,
    ...(s.usuario_gestor !== undefined ? { usuario_gestor: Boolean(s.usuario_gestor) } : {}),
    ...(s.area_nome !== undefined ? { area_nome: s.area_nome, area_linha: s.area_linha ?? null, area_rack: s.area_rack ?? null, area_tipo: s.area_tipo ?? 'SETOR' } : {}),
  };
}

/** Item contado — o total do produto nesta contagem, nunca o do sistema. */
export function serializarItemContado(i) {
  return {
    id: String(i.id),
    produto: {
      id: String(i.produto_id),
      codigo_produto: i.codigo_produto,
      descricao: i.descricao,
      unidade_medida: i.unidade_medida ?? null,
    },
    area: {
      id: String(i.area_id),
      codigo: i.area_codigo ?? null,
      nome: i.area_nome ?? null,
    },
    quantidade: i.quantidade,
    total_scans: i.total_scans,
    // Produto que não estava no saldo importado. O auditor precisa saber, e
    // isso não revela quantidade nenhuma — só que o item não era esperado.
    inesperado: i.esperado_nesta_contagem === false,
    primeira_leitura_em: i.primeira_leitura_em ?? null,
    ultima_leitura_em: i.ultima_leitura_em ?? null,
  };
}

/** Pendência agrupada por código (RN-10). */
export function serializarPendencia(p) {
  return {
    codigo_lido: p.codigo_lido,
    total_leituras: p.total_leituras,
    quantidade: p.quantidade,
    primeiro_scan_id: String(p.primeiro_scan_id),
    primeira_leitura_em: p.primeira_leitura_em,
    ultima_leitura_em: p.ultima_leitura_em,
    auditores: p.auditores ?? [],
    fotos: p.fotos ?? [],
    notas: p.notas ?? [],
  };
}

export function serializarAuditorDaContagem(r) {
  return {
    usuario: { id: String(r.usuario_id), nome: r.usuario_nome },
    total_scans: r.total_scans,
    skus: r.skus,
    ultima_leitura_em: r.ultima_leitura_em,
  };
}

/** Item do catálogo offline — sem custo, sem preço, sem saldo. */
export function serializarItemCatalogo(p) {
  return {
    id: String(p.id),
    codigo_produto: p.codigo_produto,
    descricao: p.descricao,
    descricao_reduzida: p.descricao_reduzida ?? null,
    unidade_medida: p.unidade_medida,
    foto_url: p.foto_url ?? null,
    codigos_barras: (p.codigos_barras ?? []).map((c) => ({
      codigo: c.codigo,
      fator: c.fator,
    })),
  };
}

export default {
  serializarAuditoriaContagem,
  serializarContagem,
  serializarAreaContagem,
  serializarAreaComProgresso,
  serializarLeitura,
  serializarItemContado,
  serializarPendencia,
  serializarAuditorDaContagem,
  serializarItemCatalogo,
};
