import { urlAbsoluta } from '../urlPublica.js';

/**
 * Layout único dos e-mails de notificação.
 *
 * Um layout só, alimentado pelos blocos que cada evento declara em
 * `catalogoEventos.js` (`emailBlocos`). Nenhum evento escreve HTML: eles
 * devolvem `{ intro, campos, itens, acao, proximosPassos }` e o desenho mora
 * aqui. Trocar a identidade visual de todos os ~30 e-mails é editar este
 * arquivo.
 *
 * Duas restrições ditam o formato, e nenhuma delas é preferência estética:
 *
 * · Tabela, não flexbox/grid. Outlook renderiza com o motor do Word e ignora
 *   layout moderno; tabela aninhada é o que funciona em todo lugar desde
 *   sempre.
 * · Estilo inline, não `<style>`. Gmail remove folha de estilo em boa parte
 *   dos contextos, e o que sobra sem inline é texto preto sobre branco.
 *
 * A responsividade vem de `max-width` mais larguras percentuais: o corpo
 * encolhe até a largura do celular sem media query, que é o que sobrevive à
 * limpeza dos clientes de e-mail.
 */

const COR = {
  azul: '#1B2B4B',
  azulClaro: '#DDE6FA',
  destaque: '#0B7A6B',
  fundoSuave: '#E9EDF5',
  texto: '#1f2933',
  textoFraco: '#5c6b7a',
  linha: '#e3e8ec',
  fundo: '#f4f6f8',
  branco: '#ffffff',
};

/** A faixa de prioridade é a única cor que muda de e-mail para e-mail. */
const COR_PRIORIDADE = {
  INFORMATIVA: '#25407A',
  ATENCAO: '#D99A2B',
  IMPORTANTE: '#0B7A6B',
  CRITICA: '#C0392B',
};

const ROTULO_PRIORIDADE = {
  INFORMATIVA: 'Informativa',
  ATENCAO: 'Atenção',
  IMPORTANTE: 'Importante',
  CRITICA: 'Crítica',
};

// Só fontes de sistema: Inter remota não carrega na maioria dos clientes.
const FONTE = "Arial, Helvetica, sans-serif";

/** Nenhum dado que entra aqui é confiável como HTML: tudo é texto. */
function escapar(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Campo sem dado não aparece: nada de "Conformidade: null" ou "Impacto: —". */
function campoPreenchido([, valor]) {
  return valor !== null && valor !== undefined && String(valor).trim() !== '' && valor !== '—';
}

function linhaCampo([rotulo, valor]) {
  return `
    <tr>
      <td style="padding:8px 0;border-bottom:1px solid ${COR.linha};font-family:${FONTE};
                 font-size:13px;color:${COR.textoFraco};width:45%;vertical-align:top;">
        ${escapar(rotulo)}
      </td>
      <td style="padding:8px 0;border-bottom:1px solid ${COR.linha};font-family:${FONTE};
                 font-size:13px;color:${COR.texto};font-weight:600;vertical-align:top;">
        ${escapar(valor)}
      </td>
    </tr>`;
}

/**
 * Seções de relatório: título + tabela. `secao = { titulo, colunas?, linhas, direita? }`, com
 * `direita` listando os índices de coluna alinhados à direita (números). Sem `colunas`, a tabela
 * não leva cabeçalho (pares "rótulo / valor"). Célula vazia vira "—".
 */
function blocoSecoes(secoes) {
  return (secoes ?? []).filter((sec) => sec?.linhas?.length).map((sec) => {
    const direita = new Set(sec.direita ?? []);
    const alinhar = (i) => (direita.has(i) ? 'right' : 'left');
    const cabecalho = sec.colunas ? `
      <tr>${sec.colunas.map((c, i) => `
        <th align="${alinhar(i)}" style="padding:7px 8px;background:${COR.fundo};border-bottom:1px solid ${COR.linha};
            font-family:${FONTE};font-size:12px;font-weight:600;color:${COR.textoFraco};
            text-transform:uppercase;letter-spacing:.04em;">${escapar(c)}</th>`).join('')}</tr>` : '';
    const corpo = sec.linhas.map((linha) => `
      <tr>${linha.map((c, i) => `
        <td align="${alinhar(i)}" style="padding:8px;border-bottom:1px solid ${COR.linha};font-family:${FONTE};
            font-size:13px;color:${COR.texto};${i === 0 && !sec.colunas ? `color:${COR.textoFraco};width:45%;` : ''}">${
  escapar(c === null || c === undefined || c === '' ? '—' : c)}</td>`).join('')}</tr>`).join('');
    return `
    <div style="margin:24px 0 8px;padding-bottom:6px;border-bottom:2px solid ${COR.fundoSuave};font-family:${FONTE};
                font-size:13px;font-weight:700;color:${COR.azul};text-transform:uppercase;letter-spacing:.06em;">
      ${escapar(sec.titulo)}</div>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;">
      ${cabecalho}${corpo}
    </table>`;
  }).join('');
}

/** Lista opcional de itens concretos (produtos divergentes, por exemplo). */
function blocoItens(itens) {
  if (!itens?.length) return '';
  const linhas = itens.map((item) => `
    <tr>
      <td style="padding:6px 8px;border-bottom:1px solid ${COR.linha};font-family:${FONTE};
                 font-size:12px;color:${COR.texto};">${escapar(item.descricao ?? item)}</td>
      <td style="padding:6px 8px;border-bottom:1px solid ${COR.linha};font-family:${FONTE};
                 font-size:12px;color:${COR.texto};text-align:right;white-space:nowrap;">
        ${escapar(item.detalhe ?? '')}</td>
    </tr>`).join('');

  return `
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%"
           style="margin:16px 0;border-collapse:collapse;background:${COR.fundo};border-radius:5px;">
      ${linhas}
    </table>`;
}

/**
 * Faixa de resumo: 1 a 3 números/identificações grandes logo abaixo do texto de
 * abertura, para dar para ler o essencial sem rolar até a lista de campos.
 * Tabela com uma célula por item — largura repartida igualmente.
 */
function blocoResumo(resumo, corDestaque) {
  const itens = (resumo ?? []).filter(([, valor]) => valor !== null && valor !== undefined
    && String(valor).trim() !== '');
  if (!itens.length) return '';
  const celulas = itens.map(([rotulo, valor], i) => `
      <td valign="top" style="padding:12px 14px;background:${COR.fundo};border-radius:5px;
                 border-left:3px solid ${i === itens.length - 1 && itens.length > 1 ? corDestaque : COR.azul};
                 width:${Math.floor(100 / itens.length)}%;">
        <div style="font-family:${FONTE};font-size:11px;color:${COR.textoFraco};
                    text-transform:uppercase;letter-spacing:.05em;">${escapar(rotulo)}</div>
        <div style="margin-top:4px;font-family:${FONTE};font-size:20px;font-weight:700;
                    line-height:1.25;color:${COR.azul};">${escapar(valor)}</div>
      </td>`).join('<td style="width:8px;font-size:0;">&nbsp;</td>');
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%"
           style="margin:16px 0 0;border-collapse:separate;"><tr>${celulas}</tr></table>`;
}

function blocoAcao(acao) {
  const url = urlAbsoluta(acao?.url);
  if (!url) return '';
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 8px;">
      <tr>
        <td style="background:${COR.destaque};border-radius:5px;">
          <a href="${escapar(url)}"
             style="display:inline-block;padding:12px 24px;font-family:${FONTE};font-size:14px;
                    font-weight:600;color:${COR.branco};text-decoration:none;">
            ${escapar(acao.texto ?? 'Abrir no sistema')}
          </a>
        </td>
      </tr>
    </table>`;
}

function blocoProximosPassos(texto) {
  if (!texto) return '';
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%"
           style="margin:16px 0 0;border-collapse:collapse;">
      <tr>
        <td style="padding:12px 16px;background:${COR.fundoSuave};border-radius:5px;
                   font-family:${FONTE};font-size:13px;color:${COR.texto};line-height:1.5;">
          <strong style="color:${COR.azul};">Próximos passos:</strong> ${escapar(texto)}
        </td>
      </tr>
    </table>`;
}

/**
 * @param {object} dados
 * @param {string} dados.titulo      linha principal, a mesma que vai para a central
 * @param {string} dados.prioridade  INFORMATIVA | ATENCAO | IMPORTANTE | CRITICA
 * @param {object} dados.blocos      o que `emailBlocos(ctx)` devolveu
 * @param {string} [dados.ocorridoEm] data/hora legível do evento
 * @param {string} [dados.saudacao]   "Olá, Nome." — por destinatário
 */
export function montarEmail({ titulo, prioridade, blocos, ocorridoEm, saudacao }) {
  const corFaixa = COR_PRIORIDADE[prioridade] ?? COR.azul;
  const campos = (blocos?.campos ?? []).filter(campoPreenchido).map(linhaCampo).join('');

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapar(titulo)}</title>
</head>
<body style="margin:0;padding:0;background:${COR.fundo};">
  <!-- Prévia na caixa de entrada, sem aparecer no corpo aberto. -->
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">
    ${escapar(blocos?.intro ?? titulo)}
  </div>

  <table role="presentation" cellpadding="0" cellspacing="0" width="100%"
         style="background:${COR.fundo};padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%"
               style="max-width:600px;background:${COR.branco};border-radius:8px;overflow:hidden;
                      box-shadow:0 1px 3px rgba(27, 43, 75,.12);">

          <tr><td style="height:4px;background:${corFaixa};font-size:0;line-height:0;">&nbsp;</td></tr>

          <tr>
            <td style="padding:20px 28px;background:${COR.azul};">
              <table role="presentation" cellpadding="0" cellspacing="0" width="100%">
                <tr>
                  <td style="font-family:${FONTE};font-size:15px;font-weight:700;color:${COR.branco};
                             letter-spacing:.02em;">
                    <img src="${escapar(urlAbsoluta('/assets/brand/email/logo-branca.png'))}"
                         width="180" height="38" alt="EMPRESA EXEMPLO"
                         style="display:block;border:0;outline:none;color:${COR.branco};
                                font-family:${FONTE};font-size:15px;font-weight:700;">
                    <span style="display:block;margin-top:6px;font-size:12px;font-weight:400;
                                 color:${COR.azulClaro};">Sistema de Auditoria</span>
                  </td>
                  <td style="text-align:right;font-family:${FONTE};font-size:11px;font-weight:600;
                             color:${COR.azulClaro};text-transform:uppercase;letter-spacing:.06em;">
                    ${escapar(ROTULO_PRIORIDADE[prioridade] ?? '')}
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <tr>
            <td style="padding:28px 28px 8px;">
              <h1 style="margin:0 0 4px;font-family:${FONTE};font-size:20px;line-height:1.35;
                         font-weight:700;color:${COR.azul};">
                ${escapar(titulo)}
              </h1>
              ${ocorridoEm ? `<p style="margin:0;font-family:${FONTE};font-size:12px;
                         color:${COR.textoFraco};">${escapar(ocorridoEm)}</p>` : ''}
            </td>
          </tr>

          <tr>
            <td style="padding:12px 28px 0;">
              ${saudacao ? `<p style="margin:0 0 8px;font-family:${FONTE};font-size:14px;
                         line-height:1.6;color:${COR.texto};">${escapar(saudacao)}</p>` : ''}
              <p style="margin:0;font-family:${FONTE};font-size:14px;line-height:1.6;color:${COR.texto};">
                ${escapar(blocos?.intro ?? '')}
              </p>
              ${blocoResumo(blocos?.resumo, corFaixa)}
              ${blocos?.destaque ? `<p style="margin:12px 0 0;padding:12px 14px;background:${COR.fundo};
                         border-left:3px solid ${COR.azul};font-family:${FONTE};font-size:13px;
                         line-height:1.6;color:${COR.texto};white-space:pre-wrap;">${escapar(blocos.destaque)}</p>` : ''}

              ${campos ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%"
                     style="margin:20px 0 0;border-collapse:collapse;">${campos}</table>` : ''}

              ${blocoSecoes(blocos?.secoes)}
              ${blocoItens(blocos?.itens)}
              ${blocoAcao(blocos?.acao)}
              ${blocoProximosPassos(blocos?.proximosPassos)}
            </td>
          </tr>

          <tr>
            <td style="padding:24px 28px 28px;">
              <p style="margin:0;padding-top:16px;border-top:1px solid ${COR.linha};
                        font-family:${FONTE};font-size:11px;line-height:1.6;color:${COR.textoFraco};">
                Mensagem automática do StockLens. Não responda a este e-mail.
                Dúvidas ou problemas? Abra um chamado em
                <a href="https://example.com"
                   style="color:${COR.azul};font-weight:600;">example.com</a>.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Versão em texto puro do mesmo conteúdo.
 *
 * Não é enfeite: parte dos filtros antisspam pontua mal mensagem só-HTML, e
 * leitor de tela em cliente de texto depende disto.
 */
export function montarTexto({ titulo, blocos, saudacao }) {
  const linhas = [titulo, ''];
  if (saudacao) linhas.push(saudacao, '');
  if (blocos?.intro) linhas.push(blocos.intro, '');
  for (const [rotulo, valor] of (blocos?.resumo ?? []).filter(campoPreenchido)) {
    linhas.push(`${rotulo}: ${valor}`);
  }
  if (blocos?.resumo?.length) linhas.push('');
  for (const [rotulo, valor] of (blocos?.campos ?? []).filter(campoPreenchido)) {
    linhas.push(`${rotulo}: ${valor}`);
  }
  for (const sec of (blocos?.secoes ?? []).filter((x) => x?.linhas?.length)) {
    linhas.push('', sec.titulo.toUpperCase());
    for (const l of sec.linhas) linhas.push(`- ${l.map((c) => (c === null || c === undefined || c === '' ? '—' : c)).join(' | ')}`);
  }
  for (const item of blocos?.itens ?? []) {
    linhas.push(`- ${item.descricao ?? item}${item.detalhe ? ` (${item.detalhe})` : ''}`);
  }
  if (blocos?.destaque) linhas.push('', blocos.destaque);
  if (blocos?.acao?.url) linhas.push('', `${blocos.acao.texto}: ${urlAbsoluta(blocos.acao.url)}`);
  if (blocos?.proximosPassos) linhas.push('', `Próximos passos: ${blocos.proximosPassos}`);
  linhas.push(
    '',
    '--',
    'Mensagem automática do StockLens. Não responda a este e-mail.',
    'Dúvidas ou problemas? Abra um chamado em https://example.com',
  );
  return linhas.join('\n');
}

export default { montarEmail, montarTexto };
