import http, { comQuery } from '../http.js';

/**
 * Cliente das rotas de contagem.
 *
 * Nenhuma resposta daqui traz quantidade esperada, custo ou preço — o
 * servidor não envia (RN-07). Se algum dia aparecer, é defeito, não recurso.
 */

export const contagem = {
  /**
   * Painel da contagem. Com `areaId`, as últimas leituras são as do SETOR (de
   * todo mundo que bipa nele, com quem bipou); `meu_total` vem sempre.
   */
  obter: (auditoriaId, { areaId } = {}) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/contagem`, { area_id: areaId })),
  progresso: (auditoriaId) => http.get(`/auditorias/${auditoriaId}/contagem/progresso`),

  /** Progresso por área ("setor" na UI do Auditor) — alimenta `/auditorias/:id/setores`. */
  progressoPorArea: (auditoriaId) => http.get(`/auditorias/${auditoriaId}/contagem/areas`),
  listar: (auditoriaId) => http.get(`/auditorias/${auditoriaId}/contagens`),
  auditores: (auditoriaId) => http.get(`/auditorias/${auditoriaId}/contagem/auditores`),

  /**
   * Envia um lote de bipagens.
   *
   * Responde 207 com a classificação de cada UUID. O chamador limpa da fila
   * o que estiver em `aceitos` ou `duplicados`, e só isso.
   */
  enviarScans: (auditoriaId, corpo, { usuarioEsperado } = {}) =>
    http.post(`/auditorias/${auditoriaId}/contagem/scans`, corpo, { usuarioEsperado }),

  /**
   * Leituras que o servidor recusou em definitivo sobem como pendência do
   * gestor (RN-70). 201 `{ aceitos, duplicados }`; 409 `AUDITORIA_ENCERRADA`.
   */
  enviarLeiturasRecusadas: (auditoriaId, corpo, { usuarioEsperado } = {}) =>
    http.post(`/auditorias/${auditoriaId}/contagem/leituras-recusadas`, corpo, { usuarioEsperado }),

  /** Visão do gestor: `{ abertas, data }`. */
  listarLeiturasRecusadas: (auditoriaId, { estado } = {}) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/contagem/leituras-recusadas`, { estado })),

  vincularLeituraRecusada: (auditoriaId, leituraId, areaId) =>
    http.post(`/auditorias/${auditoriaId}/contagem/leituras-recusadas/${leituraId}/vincular`, { area_id: areaId }),

  descartarLeituraRecusada: (auditoriaId, leituraId, motivo) =>
    http.post(`/auditorias/${auditoriaId}/contagem/leituras-recusadas/${leituraId}/descartar`, { motivo }),

  estornar: (auditoriaId, corpo) =>
    http.post(`/auditorias/${auditoriaId}/contagem/estornar`, corpo),

  /** "Apagar histórico": estorna as leituras de um setor (as minhas, ou as de todos, se gestor). */
  estornarLote: (auditoriaId, corpo) =>
    http.post(`/auditorias/${auditoriaId}/contagem/estornar-lote`, corpo),

  pausar: (auditoriaId, observacao) =>
    http.post(`/auditorias/${auditoriaId}/contagem/pausar`, { observacao }),

  retomar: (auditoriaId) => http.post(`/auditorias/${auditoriaId}/contagem/retomar`),

  /** O que recontar nos MEUS setores (só nome e código; contagem cega). */
  listaRecontagem: (auditoriaId) => http.get(`/auditorias/${auditoriaId}/contagem/recontagem`),

  /** Pausa PESSOAL do auditor (só ele; os colegas seguem contando). */
  pausarEu: (auditoriaId) => http.post(`/auditorias/${auditoriaId}/contagem/minha-pausa`),
  retomarEu: (auditoriaId) => http.delete(`/auditorias/${auditoriaId}/contagem/minha-pausa`),

  itens: (auditoriaId, filtros = {}) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/contagem/meus-itens`, filtros)),

  buscar: (auditoriaId, termo) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/contagem/buscar`, { q: termo })),

  pendencias: (auditoriaId) => http.get(`/auditorias/${auditoriaId}/contagem/pendencias`),

  vincularPendencia: (auditoriaId, scanId, corpo) =>
    http.post(`/auditorias/${auditoriaId}/contagem/pendencias/${scanId}/vincular`, corpo),

  descartarPendencia: (auditoriaId, scanId, corpo) =>
    http.post(`/auditorias/${auditoriaId}/contagem/pendencias/${scanId}/descartar`, corpo),

  /** Foto obrigatória do produto bipado sem SKU — pelo `client_uuid` da leitura. */
  enviarFotoPendencia: (auditoriaId, clientUuid, { blob, observacao }) => {
    const form = new FormData();
    form.append('arquivo', new File([blob], `produto-${clientUuid}.jpg`, { type: blob.type || 'image/jpeg' }));
    if (observacao) form.append('observacao', observacao);
    return http.post(`/auditorias/${auditoriaId}/contagem/scans/${clientUuid}/foto`, form);
  },

  /** Observação e sugestão de produto do auditor, com ou sem foto. */
  enviarNotaPendencia: (auditoriaId, clientUuid, corpo) =>
    http.post(`/auditorias/${auditoriaId}/contagem/scans/${clientUuid}/nota`, corpo),

  /**
   * Encerra a contagem.
   *
   * `scans_pendentes_no_dispositivo` é o número que só o aparelho conhece.
   * Enviá-lo é o que permite ao servidor recusar um encerramento que perderia
   * leituras ainda na fila (RN-14).
   */
  finalizar: (auditoriaId, scansPendentes = 0, { fecharSetoresAbertos = false } = {}) =>
    http.post(`/auditorias/${auditoriaId}/finalizar-contagem`, {
      scans_pendentes_no_dispositivo: scansPendentes,
      ...(fecharSetoresAbertos ? { fechar_setores_abertos: true } : {}),
    }),

  /**
   * Página do catálogo offline. Devolve `null` quando o servidor responde 304
   * — ou seja, quando o que já está no aparelho continua válido.
   */
  catalogo: (auditoriaId, { cursor, desde } = {}) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/contagem/catalogo`, { cursor }), {
      headers: desde ? { 'If-None-Match': desde } : undefined,
    }),

  // --- contagem visual por IA (docs/10-contagem-visual-ia.md) ---------------
  //
  // A análise exige conexão (regra 60 do briefing) — nunca passa pela fila
  // offline de `scanQueue`. `http.post` já detecta `FormData` e deixa o
  // navegador montar o multipart, sem precisar de um cliente à parte.

  /** VC02→VC03: envia a fotografia para análise. */
  analisarFoto: (auditoriaId, formData) =>
    http.post(`/auditorias/${auditoriaId}/contagem/foto/analisar`, formData),

  /** VC04: confirma (ou corrige) a quantidade sugerida pela IA, com a mesma foto como evidência. */
  confirmarFoto: (auditoriaId, analiseId, formData) =>
    http.post(`/auditorias/${auditoriaId}/contagem/foto/${analiseId}/confirmar`, formData),

  /** VC05: fotos já confirmadas desta SKU, nesta contagem/área. */
  acumuladoFoto: (auditoriaId, { codigoProduto, areaId, contagemId }) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/contagem/foto/acumulado`, {
      codigo_produto: codigoProduto, area_id: areaId, contagem_id: contagemId,
    })),

  /** VC05→VC06: lança o total confirmado no motor de contagem (um scan, tipo_entrada=CAMERA). */
  finalizarSkuFoto: (auditoriaId, corpo) =>
    http.post(`/auditorias/${auditoriaId}/contagem/foto/finalizar-sku`, corpo),
};

export default contagem;
