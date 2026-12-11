// Fluxo completo de uma auditoria no StockLens, dirigido só pela interface (Playwright).
//
//   Gestor  : cria a auditoria (loja, setores, equipe) e inicia a contagem
//   Auditor : conta dois setores pelo celular (bipa, termina cada setor)
//   Gestor  : confere a contagem, finaliza a contagem, importa o saldo,
//             faz a recontagem por edição, finaliza a auditoria e baixa a planilha de lançamento
//
// Cenário (saldo × contado):
//   Perfume A     saldo 10 · contado 10 (setor 1)               -> conforme
//   Hidratante B  saldo  6 · contado  5 (4 no setor 1 + 1 no 2) -> falta 1; o GESTOR acha o 6º em Divergências
//   Sabonete C    saldo  3 · contado  2 (setor 2)               -> falta 1; o AUDITOR acha o 3º pelo Mapeamento
//
// Como rodar (ver README.md desta pasta):
//   node --env-file=../.env fluxo-completo.mjs
//
// Variáveis: E2E_URL (padrão http://localhost:8080) · E2E_LOJA (código da loja) ·
//            E2E_VISIVEL=1 (abre o navegador) · E2E_MANTER=1 (não apaga a massa no fim)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { abrirNavegador, BASE, criarMassa } from './apoio.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const carimbo = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const pastaRelatorio = path.join(aqui, 'relatorio', carimbo);
fs.mkdirSync(pastaRelatorio, { recursive: true });

const compacto = (t) => t.replace(/\s+/g, ' ').trim();
const hoje = new Date().toISOString().slice(0, 10);
const TEMPO = 20_000;

const resultados = [];
let contador = 0;
let paginaAtual = null;

/** Roda uma etapa: mede o tempo, tira a captura de tela e, se falhar, para tudo. */
async function etapa(titulo, fn) {
  contador += 1;
  const numero = String(contador).padStart(2, '0');
  const inicio = Date.now();
  process.stdout.write(`  ${numero}. ${titulo} … `);
  try {
    await fn();
    const ms = Date.now() - inicio;
    resultados.push({ numero, titulo, ok: true, ms });
    console.log(`ok (${(ms / 1000).toFixed(1)}s)`);
    await capturar(`${numero}-${titulo}`);
  } catch (erro) {
    const ms = Date.now() - inicio;
    resultados.push({ numero, titulo, ok: false, ms, erro: erro.message.split('\n').slice(0, 6).join(' | ') });
    console.log('FALHOU');
    await capturar(`${numero}-${titulo}-ERRO`);
    throw erro;
  }
}

async function capturar(nome) {
  if (!paginaAtual) return;
  const arquivo = nome.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^\w-]+/g, '_').slice(0, 70);
  try { await paginaAtual.screenshot({ path: path.join(pastaRelatorio, `${arquivo}.png`) }); } catch { /* página fechada */ }
}

/** Espera o texto aparecer na tela (comparando sem quebras de linha nem espaços repetidos). */
async function esperarTexto(pagina, regex, timeout = TEMPO) {
  await pagina.waitForFunction(
    ({ fonte, flags }) => new RegExp(fonte, flags).test(document.body.innerText.replace(/\s+/g, ' ')),
    { fonte: regex.source, flags: regex.flags },
    { timeout },
  ).catch(async () => {
    const visto = compacto(await pagina.locator('body').innerText()).slice(0, 500);
    throw new Error(`Não apareceu ${regex} em ${pagina.url()}. Na tela: "${visto}"`);
  });
}

async function entrar(pagina, usuario) {
  await pagina.goto(`${BASE}/login`);
  await pagina.fill('#email', usuario.email);
  await pagina.fill('#senha', usuario.senha);
  await pagina.click('button[type=submit]');
  await pagina.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: TEMPO });
}

/** Bipa um código pela tela de contagem e espera a fila local esvaziar ("Tudo enviado"). */
async function bipar(auditor, codigo, quantidade) {
  await auditor.fill('input[name=codigo]', codigo);
  await auditor.fill('input[aria-label=Quantidade]', String(quantidade));
  await auditor.click('button[aria-label="Registrar leitura"]');
  await esperarTexto(auditor, /Tudo enviado/);
}

/** Termina o setor; confere na tela de confirmação quantos produtos o setor tem. */
async function terminarSetor(auditor, produtosNoSetor) {
  await auditor.click('a:has-text("Terminei este setor"), a:has-text("Finalizar setor")');
  await esperarTexto(auditor, new RegExp(`PRODUTOS NESTE SETOR\\s*${produtosNoSetor}\\b`, 'i'));
  await auditor.click('button:has-text("Confirmar: terminei")');
  await esperarTexto(auditor, /terminado/i);
}

async function main() {
  console.log(`\nFluxo completo de auditoria — ${BASE}\nRelatório: ${pastaRelatorio}\n`);
  const massa = await criarMassa();
  const navegador = await abrirNavegador();
  let falha = null;

  try {
    const gestor = await massa.usuario('gestor', 'GESTOR_AUDITORIA');
    const auditor = await massa.usuario('auditor', 'AUDITOR');
    const loja = await massa.lojaLivre();
    const [perfume, hidratante, sabonete] = await massa.produtos();
    console.log(`  Massa: loja ${loja.codigo} (${loja.nome}) · 3 produtos · gestor e auditor descartáveis\n`);

    const g = await (await navegador.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
    const a = await (await navegador.newContext({
      viewport: { width: 420, height: 900 }, hasTouch: true, isMobile: true,
    })).newPage();
    for (const pagina of [g, a]) pagina.setDefaultTimeout(TEMPO);
    let auditoriaId;

    // --------------------------------------------------------------- criação (gestor)
    paginaAtual = g;
    await etapa('Gestor entra no sistema', async () => {
      await entrar(g, gestor);
    });

    await etapa('Gestor cria a auditoria (loja, setores e equipe)', async () => {
      await Promise.all([
        g.waitForResponse((r) => /\/api\/v1\/lojas\?/.test(r.url())),
        g.goto(`${BASE}/auditorias/nova`),
      ]);
      await g.waitForSelector('input[name=loja_busca]');
      // A lista de lojas chega de forma assíncrona: digita de novo até ela aparecer.
      for (let t = 0; t < 10; t += 1) {
        await g.fill('input[name=loja_busca]', '');
        await g.fill('input[name=loja_busca]', loja.codigo);
        await g.waitForTimeout(400);
        if (await g.locator('.busca-loja__lista li:not(.busca-loja__vazio)').count()) break;
      }
      await g.click('.busca-loja__lista li:not(.busca-loja__vazio) >> nth=0');
      await g.fill('input[name=data_prevista]', hoje);
      await g.click('button:has-text("Próximo")');

      // O nome do setor é um campo só (24/11/2026): qualquer texto, o que a loja usa.
      for (const nome of ['Coluna 1 · Linha A', 'Coluna 2']) {
        await g.fill('input[name=novo_setor]', nome);
        await g.click('button:has-text("Adicionar setor")');
      }
      const setores = (await g.$$eval('.aud-setores__item', (l) => l.map((x) => x.textContent.trim())));
      assert.equal(setores.length, 2, `esperava 2 setores, vieram ${JSON.stringify(setores)}`);
      await g.click('button:has-text("Próximo")');

      await g.fill('input[name=busca_auditor]', auditor.nome);
      await g.click(`label:has-text("${auditor.nome}")`);
      await esperarTexto(g, /1 auditor marcado — a auditoria já nasce agendada/);
      await g.click('button:has-text("Próximo")');
      await g.click('button:has-text("Criar auditoria")');
      await g.waitForURL(/\/auditorias\/\d+$/);
      auditoriaId = g.url().split('/').pop();
      massa.criados.auditorias.push(auditoriaId);
      await esperarTexto(g, /Agendada/);
    });

    await etapa('Gestor inicia a contagem', async () => {
      await g.click('button:has-text("Iniciar contagem"), a:has-text("Iniciar contagem")');
      await g.click('dialog[open] button:has-text("Iniciar")');
      await esperarTexto(g, /Em contagem/);
    });

    // --------------------------------------------------------------- contagem (auditor)
    paginaAtual = a;
    await etapa('Auditor entra e vê a auditoria em "Minhas auditorias"', async () => {
      await entrar(a, auditor);
      await a.waitForURL(/minhas-auditorias/);
      await esperarTexto(a, /Em contagem/);
      await esperarTexto(a, /Coluna 1 · Linha A/);
    });

    await etapa('Auditor abre o setor "Coluna 1 · Linha A"', async () => {
      await a.click('a:has-text("Começar a contar")');
      await a.waitForURL(/\/setores$/);
      await a.click('.sa-cartao:has-text("Coluna 1") button:has-text("Começar")');
      await a.waitForURL(/\/contagem\/\d+$/);
      await a.waitForSelector('input[name=codigo]');
    });

    await etapa('Auditor bipa o Perfume (10) e o Hidratante (4) no setor 1', async () => {
      await bipar(a, perfume.ean, 10);
      await bipar(a, hidratante.ean, 4);
    });

    await etapa('Auditor termina o setor 1 (2 produtos) e passa para o setor 2', async () => {
      await terminarSetor(a, 2);
      await a.click('button:has-text("Contar Coluna 2")');
      await a.waitForURL(/\/contagem\/\d+$/);
      await a.waitForSelector('input[name=codigo]');
    });

    await etapa('Auditor bipa o Hidratante (1) e o Sabonete (2) no setor 2 e termina', async () => {
      await bipar(a, hidratante.ean, 1);
      await bipar(a, sabonete.ean, 2);
      await terminarSetor(a, 2);
      await esperarTexto(a, /Todos os setores terminaram/i);
    });

    // --------------------------------------------------------------- conferência e saldo (gestor)
    paginaAtual = g;
    await etapa('Gestor confere o que cada setor contou ("n produtos de m SKUs")', async () => {
      await g.goto(`${BASE}/auditorias/${auditoriaId}/setores`);
      await esperarTexto(g, /14 produtos de 2 SKUs/);
      await esperarTexto(g, /3 produtos de 2 SKUs/);
    });

    await etapa('Gestor finaliza a contagem (saldo ainda não importado)', async () => {
      await g.goto(`${BASE}/auditorias/${auditoriaId}`);
      await g.click('button:has-text("Finalizar contagem")');
      await g.click('dialog[open] button:text-is("Finalizar")');
      await g.waitForURL(/\/importacao$/);
    });

    await etapa('Gestor importa o saldo (arquivo CSV) e aplica', async () => {
      const arquivo = path.join(os.tmpdir(), `saldo-e2e-${randomUUID().slice(0, 8)}.csv`);
      fs.writeFileSync(arquivo, [
        'Codigo;Descricao;Estoque;Custo',
        `${perfume.sku};${perfume.descricao};10;50,00`,
        `${hidratante.sku};${hidratante.descricao};6;20,00`,
        `${sabonete.sku};${sabonete.descricao};3;8,00`,
      ].join('\n'));
      try {
        await g.setInputFiles('input[type=file]', arquivo);
        await g.click('button:has-text("Enviar arquivo")');
        await g.click('button:has-text("Validar arquivo")');
        await esperarTexto(g, /Nenhum erro bloqueante/);
        await g.click('button:has-text("Aplicar e criar snapshot")');
        await g.waitForURL(/\/divergencias$/);
      } finally {
        fs.rmSync(arquivo, { force: true });
      }
    });

    await etapa('Divergências apuradas: 1 de 3 SKUs conforme, impacto de R$ 28,00', async () => {
      await esperarTexto(g, /ACURACIDADE DE SKU\s*33,33%/i);
      await esperarTexto(g, /DIVERGÊNCIA ABSOLUTA\s*R\$\s*28,00/i);
    });

    await etapa('Gestor faz a recontagem do Hidratante em Divergências (4 + 1 → 5 → 6)', async () => {
      await g.click(`table tbody tr:has-text("${hidratante.sku}")`);
      await g.waitForSelector('dialog[open]');
      await esperarTexto(g, /Saldo: 6 · Lido na contagem: 5/);
      await g.locator('dialog[open] input[aria-label="Quantidade encontrada neste setor"]').first().fill('5');
      await g.fill('dialog[open] textarea[name=motivo]', 'E2E: achei mais 1 na prateleira da coluna 1');
      await esperarTexto(g, /Nova quantidade\s*6 · divergência 0 \(conforme\)/);
      await g.click('dialog[open] button:text-is("Salvar")');
      await g.waitForSelector('dialog[open]', { state: 'detached' });
      await esperarTexto(g, /ACURACIDADE DE SKU\s*66,67%/i);
      await esperarTexto(g, /DIVERGÊNCIA ABSOLUTA\s*R\$\s*8,00/i);
    });

    // O auditor também faz a recontagem, direto do Mapeamento: clica no produto e aparece o mesmo pop-up.
    paginaAtual = a;
    await etapa('Auditor faz a recontagem do Sabonete pelo Mapeamento (clica no produto → pop-up)', async () => {
      await a.goto(`${BASE}/auditorias/${auditoriaId}/mapeamento`);
      await esperarTexto(a, new RegExp(sabonete.descricao));
      await a.locator(`tr.mp-linha-clicavel:has-text("${sabonete.sku}")`).click();
      await a.waitForSelector('dialog[open]');
      await esperarTexto(a, /Editar quantidade \(recontagem\)/);
      await esperarTexto(a, /Saldo: 3 · Lido na contagem: 2/);
      await a.locator('dialog[open] input[aria-label="Quantidade encontrada neste setor"]').first().fill('3');
      await esperarTexto(a, /Nova quantidade\s*3 · divergência 0 \(conforme\)/);
      await a.click('dialog[open] button:text-is("Salvar")');
      await a.waitForSelector('dialog[open]', { state: 'detached' });
    });

    paginaAtual = g;
    await etapa('Gestor vê tudo conforme: 100% de acuracidade e impacto zero', async () => {
      await g.goto(`${BASE}/auditorias/${auditoriaId}/divergencias`);
      await esperarTexto(g, /ACURACIDADE DE SKU\s*100,00%/i);
      await esperarTexto(g, /DIVERGÊNCIA ABSOLUTA\s*R\$\s*0,00/i);
    });

    // --------------------------------------------------------------- encerramento (gestor)
    await etapa('Encerramento: checklist completo (contagem, consenso, leituras)', async () => {
      await g.click('a:has-text("Finalizar auditoria")');
      await g.waitForURL(/\/encerramento$/);
      await esperarTexto(g, /3 de 3 itens concluídos · 100%/);
      await esperarTexto(g, /Contagem finalizada/);
    });

    await etapa('Gestor finaliza a auditoria (sem justificativa nem aprovação)', async () => {
      await g.fill('textarea[name=justificativa_encerramento]', 'E2E: contagem e recontagem concluídas.');
      await g.click('section button:has-text("Finalizar auditoria")');
      await g.click('dialog[open] button:text-is("Finalizar auditoria")');
      await esperarTexto(g, /Finalizada/);
      await esperarTexto(g, /Planilha de lançamento/);
    });

    await etapa('Planilha de lançamento (CSV) traz loja;SKU;quantidade final', async () => {
      const [download] = await Promise.all([
        g.waitForEvent('download'),
        g.click('button:has-text("Planilha de lançamento")'),
      ]);
      const conteudo = fs.readFileSync(await download.path(), 'utf8');
      fs.writeFileSync(path.join(pastaRelatorio, download.suggestedFilename()), conteudo);
      // As quantidades finais, já com as duas recontagens (Hidratante 6 pelo gestor, Sabonete 3 pelo auditor).
      assert.equal(
        conteudo.replace(/\r\n/g, '\n'),
        `${loja.codigo};${perfume.sku};10\n${loja.codigo};${hidratante.sku};6\n${loja.codigo};${sabonete.sku};3\n`,
      );
    });

    await etapa('Auditor vê a auditoria finalizada (sem botões de ação)', async () => {
      paginaAtual = a;
      await a.goto(`${BASE}/auditorias/${auditoriaId}/divergencias`);
      await esperarTexto(a, /ACURACIDADE DE SKU\s*100,00%/i);
      assert.equal(await a.locator('a:has-text("Finalizar auditoria"), button:has-text("Aceitar apuração")').count(), 0);
    });
  } catch (erro) {
    falha = erro;
  } finally {
    await navegador.close().catch(() => {});
    if (process.env.E2E_MANTER === '1') {
      console.log(`\n  E2E_MANTER=1: massa mantida (auditorias ${massa.criados.auditorias.join(', ') || '—'}).`);
    } else {
      process.stdout.write('\n  Limpando a massa de teste … ');
      try { await massa.limpar(); console.log('ok'); } catch (erro) { console.log(`falhou: ${erro.message}`); }
    }
  }

  const ok = resultados.filter((r) => r.ok).length;
  const resumo = { quando: new Date().toISOString(), url: BASE, etapas: resultados, aprovadas: ok, total: resultados.length, falha: falha?.message ?? null };
  fs.writeFileSync(path.join(pastaRelatorio, 'resultado.json'), JSON.stringify(resumo, null, 2));
  console.log(`\n  ${falha ? 'FALHOU' : 'PASSOU'} — ${ok}/${resultados.length} etapas · relatório e capturas em ${pastaRelatorio}`);
  if (falha) {
    console.log(`\n  ${falha.message.split('\n').slice(0, 6).join('\n  ')}\n`);
    process.exitCode = 1;
  }
}

main();
