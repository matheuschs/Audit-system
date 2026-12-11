import OpenAI from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import { z } from 'zod';

import env from '../../config/env.js';
import { getLogger } from '../../config/logger.js';
import { ServicoExternoError } from '../../errors/AppError.js';

/**
 * Único ponto do sistema que fala com o SDK oficial da OpenAI (regra 20-22
 * do briefing). `VisualCountingService` nunca importa `openai` diretamente.
 *
 * A instrução para o modelo (regra 24) é explícita sobre o que NÃO fazer:
 * nunca recebe saldo/contagem anterior/divergência (regra 23, contagem cega
 * também vale para o que a IA enxerga) e nunca deve inferir além do que está
 * fisicamente visível na foto.
 */

/**
 * O schema da resposta depende do limite vigente, então é montado por
 * chamada: `max` fecha a porta no nível do contrato, antes de qualquer
 * validação nossa — o modelo não consegue devolver um número acima do teto.
 *
 * O limite vem do parâmetro `visual_count.max_itens_por_foto` (congelado na
 * auditoria), não de uma constante: é o que permite uma loja de produto
 * pequeno usar um teto diferente da que vende caixa grande.
 */
const montarSchema = (maxItens) => z.object({
  count: z.number().int().min(0).max(maxItens),
  quality: z.enum(['good', 'acceptable', 'poor']),
  confidence: z.enum(['high', 'medium', 'low']),
  retry_recommended: z.boolean(),
  // Texto livre vindo do modelo: tem teto, porque vai para o banco e para a tela.
  reason: z.string().max(300).nullable(),
});

const instrucaoSistema = (maxItens) => `Você conta unidades físicas de um único produto em uma fotografia de auditoria de estoque.

Regras obrigatórias:
- Conte somente as unidades fisicamente visíveis do produto informado.
- Não conte embalagens de outros produtos.
- Não inferir produtos escondidos ou parcialmente ocultos atrás de outros.
- Não inferir unidades fora do enquadramento da fotografia.
- Não usar nenhum texto de estoque, etiqueta de preço ou quantidade esperada — você não recebeu essa informação e não deve supô-la.
- Quantidade máxima esperada nesta imagem: ${maxItens} unidades. Se contar mais que isso, é sinal de que a foto tem mais produtos do que o permitido — reporte o valor real observado, até o teto de ${maxItens}, e recomende nova foto.\n- Quanto mais unidades houver, maior o risco de erro: com muitos itens sobrepostos ou enfileirados em profundidade, prefira recomendar nova foto (em partes) a arriscar um número que não dá para conferir na imagem.

Recomende retry_recommended=true quando notar: produtos sobrepostos, produtos cortados/fora do enquadramento, desfoque, pouca luz, reflexo intenso, objetos escondendo produtos, mais de uma SKU visível, ou quando não for possível determinar a quantidade com segurança. Nesses casos, explique o motivo em "reason" numa frase curta e objetiva, em português, sem termos técnicos.`;

let clienteSingleton = null;

function cliente() {
  if (!env.OPENAI_API_KEY) {
    throw new ServicoExternoError('OPENAI', 'A contagem por foto não está configurada neste ambiente.');
  }
  clienteSingleton ??= new OpenAI({ apiKey: env.OPENAI_API_KEY, timeout: env.OPENAI_TIMEOUT_MS });
  return clienteSingleton;
}

/**
 * @param {object} entrada
 * @param {Buffer} entrada.imagem
 * @param {string} entrada.mimeType
 * @param {string} entrada.codigoProduto
 * @param {string} entrada.nomeProduto
 * @param {number} [entrada.maxItens] teto de itens por foto
 *   (`visual_count.max_itens_por_foto`, congelado na auditoria). Entra no
 *   schema da resposta E no prompt: o primeiro impede o modelo de devolver
 *   um número acima do teto, o segundo o faz pedir nova foto em vez de
 *   chutar quando a cena tem mais do que cabe.
 * @returns {Promise<{count:number, quality:string, confidence:string, retryRecommended:boolean, reason:string|null, modelo:string}>}
 */
export async function analyzeProductCount({ imagem, mimeType, codigoProduto, nomeProduto, maxItens = 10 }) {
  const dataUrl = `data:${mimeType};base64,${imagem.toString('base64')}`;

  let resposta;
  try {
    resposta = await cliente().responses.parse({
      model: env.OPENAI_VISION_MODEL,
      input: [
        { role: 'system', content: instrucaoSistema(maxItens) },
        {
          role: 'user',
          content: [
            {
              type: 'input_text',
              text: `Produto: ${nomeProduto} (código ${codigoProduto}). Conte as unidades visíveis deste produto na imagem.`,
            },
            { type: 'input_image', image_url: dataUrl, detail: 'auto' },
          ],
        },
      ],
      text: { format: zodTextFormat(montarSchema(maxItens), 'contagem_visual') },
    });
  } catch (erro) {
    // Nunca vaza corpo bruto/erro da OpenAI ao chamador (regra 38): o
    // VisualCountingService recebe só um erro de serviço externo genérico.
    getLogger().error({ erro: erro?.message, codigo: erro?.code }, 'falha ao chamar OpenAI Vision');
    throw new ServicoExternoError('OPENAI', 'Não foi possível analisar a imagem.');
  }

  const analisada = resposta.output_parsed;
  if (!analisada) {
    throw new ServicoExternoError('OPENAI', 'A análise da imagem não retornou um resultado válido.');
  }

  return {
    count: analisada.count,
    quality: analisada.quality,
    confidence: analisada.confidence,
    retryRecommended: analisada.retry_recommended,
    reason: analisada.reason,
    modelo: env.OPENAI_VISION_MODEL,
  };
}

export default { analyzeProductCount };
