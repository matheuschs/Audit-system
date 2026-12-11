/**
 * Contagem visual: o limite de itens por foto passa a valer de verdade, e
 * sobe de 10 para 50 (decisão do usuário em 03/11/2026).
 *
 * ## O defeito que isto corrige
 *
 * O parâmetro `visual_count.max_itens_por_foto` já existia, com padrão 10, e
 * já aparecia na tela de Configurações com rótulo e unidade — mas NENHUMA
 * linha do backend o lia. O 10 estava fixo em cinco lugares (dois CHECKs
 * aqui, o schema da resposta da IA, o texto do prompt e duas validações no
 * serviço). Mudar o valor na tela não surtia efeito nenhum: a configuração
 * prometia um controle que não existia.
 *
 * ## O teto do banco e o limite de negócio são coisas diferentes
 *
 * O CHECK passa a aceitar 0–100 e deixa de ser o limite de negócio: ele é só
 * a sanidade da coluna, a barreira contra valor absurdo gravado por um
 * caminho que escape da validação. Quem decide quantos itens cabem numa foto
 * é o parâmetro — por rede, por regional, por loja ou por auditoria, como
 * todos os outros, e congelado no início da auditoria (RN-06), de modo que
 * mudar o parâmetro no meio de uma contagem não muda a regra daquela.
 *
 * Os 100 dão folga para ajustar o parâmetro depois sem nova migration. Acima
 * disso, o caminho honesto não é um número maior: é fotografar em partes, que
 * o fluxo já suporta somando várias capturas na mesma SKU.
 *
 * ## Nota sobre precisão
 *
 * Contar muitos itens idênticos numa imagem é justamente onde um modelo de
 * visão erra mais, e erra com confiança alta. Por isso o valor confirmado
 * pelo auditor continua gravado ao lado do que a IA sugeriu: é essa diferença
 * que mostra, com dados da operação, se 50 é um teto realista para cada tipo
 * de produto.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE auditoria_contagem_ia_analises
      DROP CONSTRAINT ia_analise_quantidade_detectada_valida,
      DROP CONSTRAINT ia_analise_quantidade_confirmada_valida;

    ALTER TABLE auditoria_contagem_ia_analises
      ADD CONSTRAINT ia_analise_quantidade_detectada_valida
        CHECK (ai_detected_quantity IS NULL OR ai_detected_quantity BETWEEN 0 AND 100),
      ADD CONSTRAINT ia_analise_quantidade_confirmada_valida
        CHECK (confirmed_quantity IS NULL OR confirmed_quantity BETWEEN 0 AND 100);

    -- Sobe o padrão de quem ainda está no valor antigo. Quem já tiver
    -- ajustado o parâmetro na mão mantém a escolha.
    UPDATE configuracoes
       SET valor = '50'
     WHERE chave = 'visual_count.max_itens_por_foto'
       AND valor = '10';
  `);
}

export async function down(pgm) {
  pgm.sql(`
    UPDATE configuracoes
       SET valor = '10'
     WHERE chave = 'visual_count.max_itens_por_foto'
       AND valor = '50';

    -- Volta ao teto antigo. Linhas acima de 10 impediriam o CHECK de ser
    -- recriado, então elas são aparadas primeiro — o histórico da IA é
    -- imutável por trigger, e reverter esta migration é operação de
    -- exceção, não rotina.
    UPDATE auditoria_contagem_ia_analises SET ai_detected_quantity = 10 WHERE ai_detected_quantity > 10;
    UPDATE auditoria_contagem_ia_analises SET confirmed_quantity  = 10 WHERE confirmed_quantity  > 10;

    ALTER TABLE auditoria_contagem_ia_analises
      DROP CONSTRAINT ia_analise_quantidade_detectada_valida,
      DROP CONSTRAINT ia_analise_quantidade_confirmada_valida;

    ALTER TABLE auditoria_contagem_ia_analises
      ADD CONSTRAINT ia_analise_quantidade_detectada_valida
        CHECK (ai_detected_quantity IS NULL OR ai_detected_quantity BETWEEN 0 AND 10),
      ADD CONSTRAINT ia_analise_quantidade_confirmada_valida
        CHECK (confirmed_quantity IS NULL OR confirmed_quantity BETWEEN 0 AND 10);
  `);
}
