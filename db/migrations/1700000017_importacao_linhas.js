/**
 * Prévia paginável de todas as linhas de uma importação de saldo (Fase 8+).
 *
 * `auditoria_importacao_erros` já existe, mas é uma tabela de OCORRÊNCIA (uma
 * linha do arquivo pode gerar várias — código vazio, aviso de custo zerado
 * etc.) e é deliberadamente capada em 2000 registros: serve para amostrar
 * erro, não para listar o arquivo inteiro. Sem uma tabela por LINHA (uma por
 * linha do arquivo, sempre), não existe como paginar/buscar/filtrar/ordenar
 * a prévia completa antes do gestor confirmar a importação — o array
 * calculado em `validar()` era descartado depois de contado.
 *
 * Sem FK para `produtos`: a resolução de produto só acontece em `aplicar()`;
 * esta tabela é a prévia PRÉ-resolução, populada e substituída por inteiro a
 * cada chamada de `validar()` (mesmo padrão de `substituirOcorrencias`).
 *
 * `situacao` resume as ocorrências da linha: ERRO se houver qualquer
 * ocorrência de severidade ERRO, senão AVISO se houver alguma, senão OK.
 * `validarLinha` retorna assim que encontra o primeiro ERRO nos checks de
 * quantidade/custo/preço, mas `COLUNAS_A_MENOS` (aviso) é registrado ANTES
 * de qualquer verificação — então uma linha pode ter aviso e erro juntos
 * (ex.: coluna faltando que também deixou o código do produto vazio). ERRO
 * sempre vence na coluna `situacao` nesse caso.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE auditoria_importacao_linhas (
      id             BIGSERIAL PRIMARY KEY,
      importacao_id  BIGINT NOT NULL REFERENCES auditoria_importacoes(id) ON DELETE CASCADE,
      linha_numero   INTEGER NOT NULL,
      codigo_produto VARCHAR(50),
      descricao      VARCHAR(255),
      quantidade     NUMERIC(18,4),
      custo_unitario NUMERIC(18,6),
      preco_venda    NUMERIC(18,6),
      situacao       VARCHAR(10) NOT NULL DEFAULT 'OK',
      -- [{codigo, mensagem, severidade, coluna}] — todas as ocorrências desta linha.
      mensagens      JSONB,
      -- Colunas do arquivo que não foram mapeadas, igual a snapshot_itens.dados_extras.
      dados_extras   JSONB,
      CONSTRAINT importacao_linha_situacao_valida CHECK (situacao IN ('OK','AVISO','ERRO'))
    );

    CREATE INDEX importacao_linhas_idx ON auditoria_importacao_linhas (importacao_id, linha_numero);
    CREATE INDEX importacao_linhas_situacao_idx ON auditoria_importacao_linhas (importacao_id, situacao);
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS auditoria_importacao_linhas;
  `);
}
