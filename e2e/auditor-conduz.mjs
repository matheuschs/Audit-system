// O Auditor conduz a auditoria como o Gestor de Auditoria (RN-58): vê o "Próximos passos",
// monta a equipe (inclui outro auditor), inicia a contagem, e o auditor incluído consegue bipar.
//
//   node --env-file=../.env auditor-conduz.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrirNavegador, BASE, criarMassa } from './apoio.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const pasta = path.join(aqui, 'relatorio', `auditor-conduz-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`);
fs.mkdirSync(pasta, { recursive: true });
const hoje = new Date().toISOString().slice(0, 10);
const TEMPO = 20_000;
const resultados = [];
let n = 0;
let atual = null;

async function etapa(titulo, fn) {
  n += 1;
  const rot = String(n).padStart(2, '0');
  const inicio = Date.now();
  process.stdout.write(`  ${rot}. ${titulo} … `);
  try {
    await fn();
    resultados.push({ rot, titulo, ok: true });
    console.log(`ok (${((Date.now() - inicio) / 1000).toFixed(1)}s)`);
    await atual?.screenshot({ path: path.join(pasta, `${rot}.png`) }).catch(() => {});
  } catch (erro) {
    resultados.push({ rot, titulo, ok: false, erro: erro.message.split('\n')[0] });
    console.log('FALHOU');
    await atual?.screenshot({ path: path.join(pasta, `${rot}-ERRO.png`) }).catch(() => {});
    throw erro;
  }
}

async function esperarTexto(p, regex) {
  await p.waitForFunction(
    ({ f, fl }) => new RegExp(f, fl).test(document.body.innerText.replace(/\s+/g, ' ')),
    { f: regex.source, fl: regex.flags },
    { timeout: TEMPO },
  ).catch(async () => {
    const visto = (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 400);
    throw new Error(`Não apareceu ${regex} em ${p.url()}. Na tela: "${visto}"`);
  });
}

async function entrar(p, u) {
  await p.goto(`${BASE}/login`);
  await p.fill('#email', u.email);
  await p.fill('#senha', u.senha);
  await p.click('button[type=submit]');
  await p.waitForURL((x) => !x.pathname.startsWith('/login'), { timeout: TEMPO });
}

async function main() {
  console.log(`\nAuditor conduz a auditoria — ${BASE}\n`);
  const massa = await criarMassa();
  const nav = await abrirNavegador();
  let falha = null;
  try {
    const dono = await massa.usuario('auditor-dono', 'AUDITOR');
    const colega = await massa.usuario('auditor-colega', 'AUDITOR');
    const loja = await massa.lojaLivre();
    const [produto] = await massa.produtos();

    const d = await (await nav.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
    const c = await (await nav.newContext({ viewport: { width: 420, height: 900 }, hasTouch: true, isMobile: true })).newPage();
    d.setDefaultTimeout(TEMPO);
    c.setDefaultTimeout(TEMPO);
    let id;

    atual = d;
    await etapa('Auditor (dono) entra e cria a auditoria sem equipe', async () => {
      await entrar(d, dono);
      await Promise.all([d.waitForResponse((r) => /\/api\/v1\/lojas\?/.test(r.url())), d.goto(`${BASE}/auditorias/nova`)]);
      await d.waitForSelector('input[name=loja_busca]');
      for (let t = 0; t < 10; t += 1) {
        await d.fill('input[name=loja_busca]', '');
        await d.fill('input[name=loja_busca]', loja.codigo);
        await d.waitForTimeout(400);
        if (await d.locator('.busca-loja__lista li:not(.busca-loja__vazio)').count()) break;
      }
      await d.click('.busca-loja__lista li:not(.busca-loja__vazio) >> nth=0');
      await d.fill('input[name=data_prevista]', hoje);
      await d.click('button:has-text("Próximo")');
      await d.fill('input[name=novo_setor]', 'Coluna 1');
      await d.click('button:has-text("Adicionar setor")');
      await d.click('button:has-text("Próximo")');
      await d.click('button:has-text("Próximo")');
      await d.click('button:has-text("Criar auditoria")');
      await d.waitForURL(/\/auditorias\/\d+$/);
      id = d.url().split('/').pop();
      massa.criados.auditorias.push(id);
    });

    await etapa('Aparece o "Próximos passos" para o auditor', async () => {
      await esperarTexto(d, /Próximos passos/);
    });

    await etapa('Auditor inclui o colega na equipe (Gerenciar equipe)', async () => {
      await d.click('button:has-text("Gerenciar equipe")');
      await d.click('button:has-text("Adicionar participante")');
      await d.selectOption('dialog[open] select[name=usuario_id]', { label: `${colega.nome} (${colega.email})` });
      await d.click('dialog[open] button:text-is("Adicionar")');
      await esperarTexto(d, new RegExp(colega.nome));
    });

    await etapa('Auditor agenda e inicia a contagem (como o gestor)', async () => {
      await d.keyboard.press('Escape');
      await d.goto(`${BASE}/auditorias/${id}`);
      await d.click('button:text-is("Agendar")');
      await esperarTexto(d, /Agendada/);
      await d.click('button:has-text("Iniciar contagem"), a:has-text("Iniciar contagem")');
      await d.click('dialog[open] button:has-text("Iniciar")');
      await esperarTexto(d, /Em contagem/);
    });

    atual = c;
    await etapa('O colega incluído vê a auditoria e consegue bipar', async () => {
      await entrar(c, colega);
      await esperarTexto(c, /Em contagem/);
      await c.goto(`${BASE}/auditorias/${id}/setores`);
      await c.click('.sa-cartao:has-text("Coluna 1") button:has-text("Começar")');
      await c.waitForSelector('input[name=codigo]');
      await c.fill('input[name=codigo]', produto.ean);
      await c.fill('input[aria-label=Quantidade]', '3');
      await c.click('button[aria-label="Registrar leitura"]');
      await esperarTexto(c, /Tudo enviado/);
      await esperarTexto(c, /VOCÊ BIPOU 3 un\./i);
    });

    atual = d;
    await etapa('O dono também consegue bipar', async () => {
      await d.goto(`${BASE}/auditorias/${id}/setores`);
      await d.click('.sa-cartao:has-text("Coluna 1") button:has-text("Contar"), .sa-cartao:has-text("Coluna 1") button:has-text("Começar")');
      await d.waitForSelector('input[name=codigo]');
      await d.fill('input[name=codigo]', produto.ean);
      await d.fill('input[aria-label=Quantidade]', '2');
      await d.click('button[aria-label="Registrar leitura"]');
      await esperarTexto(d, /Tudo enviado/);
    });

    await etapa('Setor e caixa novos sobem para o topo da lista', async () => {
      await d.goto(`${BASE}/auditorias/${id}/setores`);
      await d.waitForSelector('.sa-cartao');
      const primeiro = async () => (await d.locator('.sa-cartao').first().innerText()).replace(/\s+/g, ' ');

      await d.click('button:has-text("Adicionar setor")');
      await d.click('dialog[open] button:has-text("Setor")');
      await d.fill('input[name=nome_setor]', 'Coluna 2');
      await d.click('dialog[open] button:text-is("Adicionar")');
      await esperarTexto(d, /Setor Coluna 2 criado|Coluna 2/);
      await d.waitForFunction(() => document.querySelector('.sa-cartao')?.innerText.includes('Coluna 2'));
      if (!/Coluna 2/.test(await primeiro())) throw new Error(`O setor novo não subiu para o topo: "${await primeiro()}"`);

      await d.click('button:has-text("Adicionar setor")');
      await d.click('dialog[open] button:has-text("Caixa")');
      await d.fill('input[name=caixa]', 'CX-7');
      await d.click('dialog[open] button:text-is("Adicionar")');
      await d.waitForFunction(() => document.querySelector('.sa-cartao')?.innerText.includes('CX-7'));
      if (!/CX-7/.test(await primeiro())) throw new Error(`A caixa nova não subiu para o topo: "${await primeiro()}"`);
      const ordem = await d.$$eval('.sa-cartao .sa-cartao__nome', (e) => e.map((x) => x.textContent.trim()));
      if (!/CX-7/.test(ordem[0]) || !/Coluna 2/.test(ordem[1]) || !/Coluna 1/.test(ordem[2])) {
        throw new Error(`Ordem inesperada: ${JSON.stringify(ordem)}`);
      }
    });

    // --------------------------------------------------------- próxima caixa (celular)
    atual = c;
    const nomeAtual = async () => (await c.locator('body').innerText()).replace(/\s+/g, ' ');
    const idDoSetor = () => c.url().match(/\/contagem\/(\d+)/)?.[1];

    await etapa('Auditor cria a caixa "estoque fechado 188" e começa a contar', async () => {
      await c.goto(`${BASE}/auditorias/${id}/setores`);
      await c.click('button:has-text("Adicionar setor")');
      await c.click('dialog[open] button:has-text("Caixa")');
      await c.fill('input[name=caixa]', 'estoque fechado 188');
      await c.click('dialog[open] button:text-is("Adicionar")');
      await c.click('.sa-cartao:has-text("estoque fechado 188") button:has-text("Começar")');
      await c.waitForSelector('input[name=codigo]');
      await c.fill('input[name=codigo]', produto.ean);
      await c.fill('input[aria-label=Quantidade]', '4');
      await c.click('button[aria-label="Registrar leitura"]');
      await esperarTexto(c, /Tudo enviado/);
    });

    await etapa('"Próxima caixa" mostra o nome seguinte, termina a atual e abre a "estoque fechado 189"', async () => {
      await esperarTexto(c, /Próxima caixa\s*estoque fechado 189/);
      const antes = idDoSetor();
      await c.locator('[data-proximo]').dispatchEvent('click');
      await esperarTexto(c, /Setor: Caixa estoque fechado 189/);
      if (idDoSetor() === antes) throw new Error('A tela não passou para a caixa nova.');
      await c.goto(`${BASE}/auditorias/${id}/setores`);
      await c.waitForFunction(() => document.querySelectorAll('.sa-cartao').length >= 4);
      const cartoes = await c.$$eval('.sa-cartao', (e) => e.map((x) => x.textContent.replace(/\s+/g, ' ')));
      if (!cartoes.some((t) => /estoque fechado 188/.test(t) && /Terminado/.test(t))) throw new Error('A caixa 188 deveria estar Terminada.');
      if (!/estoque fechado 189/.test(cartoes[0])) throw new Error(`A caixa nova deveria estar no topo: "${cartoes[0]}"`);
      await c.click('.sa-cartao:has-text("estoque fechado 189") button');
      await c.waitForSelector('input[name=codigo]');
    });

    await etapa('Mudou o padrão: "Outra caixa…" abre "estoque interno 188"', async () => {
      await c.locator('[data-outro]').dispatchEvent('click');
      const campo = c.locator('dialog[open] input[name=novo_nome]');
      if ((await campo.inputValue()) !== 'estoque fechado 190') throw new Error('O campo deveria vir com a sugestão "estoque fechado 190".');
      await campo.fill('estoque interno 188');
      await c.click('dialog[open] button:text-is("Terminar e abrir")');
      await esperarTexto(c, /Setor: Caixa estoque interno 188/);
    });

    await etapa('Caixa que já existe: aparece o alerta e nada é terminado', async () => {
      const antes = idDoSetor();
      await c.locator('[data-outro]').dispatchEvent('click');
      await c.fill('dialog[open] input[name=novo_nome]', 'Estoque Fechado 189');
      await c.click('dialog[open] button:text-is("Terminar e abrir")');
      await esperarTexto(c, /Essa caixa já existe/);
      if (idDoSetor() !== antes) throw new Error('Não deveria ter saído da caixa atual.');
      await c.locator('dialog[open] button:text-is("Entendi")').dispatchEvent('click');
      if (/Terminado/.test((await nomeAtual()).match(/Setor: Caixa estoque interno 188.{0,40}/)?.[0] ?? '')) throw new Error('A caixa atual foi terminada.');
    });

    // --------------------------------------------------------- próximo setor (celular)
    await etapa('Auditor cria o setor "Coluna 5 · Linha B" (um nome só) e abre a contagem dele', async () => {
      await c.goto(`${BASE}/auditorias/${id}/setores`);
      await c.click('button:has-text("Adicionar setor")');
      await c.click('dialog[open] button:has-text("Setor")');
      await c.fill('input[name=nome_setor]', 'Coluna 5 · Linha B');
      await c.click('dialog[open] button:text-is("Adicionar")');
      await c.click('.sa-cartao:has-text("Coluna 5") button:has-text("Começar")');
      await c.waitForSelector('input[name=codigo]');
    });

    await etapa('"Próximo setor" aumenta o número do nome: abre "Coluna 6 · Linha B"', async () => {
      await esperarTexto(c, /Próximo setor\s*Coluna 5 · Linha B|Próximo setor\s*Coluna 6 · Linha B/);
      await esperarTexto(c, /Próximo setor\s*Coluna 6 · Linha B/);
      const antes = idDoSetor();
      await c.locator('[data-proximo]').dispatchEvent('click');
      await esperarTexto(c, /Setor: Coluna 6 · Linha B/);
      if (idDoSetor() === antes) throw new Error('A tela não passou para o setor novo.');
      await c.goto(`${BASE}/auditorias/${id}/setores`);
      await c.waitForFunction(() => document.querySelectorAll('.sa-cartao').length >= 8);
      const cartoes = await c.$$eval('.sa-cartao', (e) => e.map((x) => x.textContent.replace(/\s+/g, ' ')));
      if (!cartoes.some((t) => /Coluna 5 · Linha B/.test(t) && /Terminado/.test(t))) throw new Error('O setor 5 deveria estar Terminado.');
      if (!/Coluna 6 · Linha B/.test(cartoes[0])) throw new Error(`O setor novo deveria estar no topo: "${cartoes[0]}"`);
      await c.click('.sa-cartao:has-text("Coluna 6") button');
      await c.waitForSelector('input[name=codigo]');
    });

    await etapa('Mudou o padrão: "Outro setor…" abre um nome livre, com símbolos e texto longo', async () => {
      await c.locator('[data-outro]').dispatchEvent('click');
      const campo = c.locator('dialog[open] input[name=novo_nome]');
      if ((await campo.inputValue()) !== 'Coluna 7 · Linha B') throw new Error('O campo deveria vir com a sugestão "Coluna 7 · Linha B".');
      if (await c.locator('dialog[open] input[name=nova_linha]').count()) throw new Error('Não deveria haver campo de linha.');
      await campo.fill('Vitrine · Linha C / fundo #3 (promoção) — ' + 'x'.repeat(120));
      await c.click('dialog[open] button:text-is("Terminar e abrir")');
      await esperarTexto(c, /Setor: Vitrine · Linha C \/ fundo #3 \(promoção\)/);
    });

    await etapa('Setor que já existe (outra grafia): aparece o alerta e nada é terminado', async () => {
      const antes = idDoSetor();
      await c.locator('[data-outro]').dispatchEvent('click');
      await c.fill('dialog[open] input[name=novo_nome]', 'coluna 6 · linha b');
      await c.locator('dialog[open] button:text-is("Terminar e abrir")').dispatchEvent('click');
      await esperarTexto(c, /Esse setor já existe/);
      if (idDoSetor() !== antes) throw new Error('Não deveria ter saído do setor atual.');
      await c.locator('dialog[open] button:text-is("Entendi")').dispatchEvent('click');
    });

    await etapa('Apagar o setor com bipagem: a confirmação avisa e o setor some da lista', async () => {
      await c.fill('input[name=codigo]', produto.ean);
      await c.fill('input[aria-label=Quantidade]', '2');
      await c.click('button[aria-label="Registrar leitura"]');
      await esperarTexto(c, /Tudo enviado/);
      await c.goto(`${BASE}/auditorias/${id}/setores`);
      await c.waitForSelector('.sa-cartao button[aria-label^="Apagar Vitrine"]');
      await c.locator('.sa-cartao button[aria-label^="Apagar Vitrine"]').dispatchEvent('click');
      await esperarTexto(c, /Tudo o que foi bipado nele será apagado junto/);
      await c.screenshot({ path: path.join(pasta, 'apagar-setor-confirmacao.png') });
      await c.locator('dialog[open] button:text-is("Apagar")').dispatchEvent('click');
      await c.waitForFunction(() => ![...document.querySelectorAll('.sa-cartao')].some((x) => /Vitrine/.test(x.textContent)), null, { timeout: 15000 });
    });
  } catch (erro) {
    falha = erro;
  } finally {
    await nav.close().catch(() => {});
    if (process.env.E2E_MANTER !== '1') {
      process.stdout.write('\n  Limpando a massa … ');
      await massa.limpar().then(() => console.log('ok')).catch((e) => console.log(`falhou: ${e.message}`));
    }
  }
  const ok = resultados.filter((r) => r.ok).length;
  console.log(`\n  ${falha ? 'FALHOU' : 'PASSOU'} — ${ok}/${resultados.length} etapas · capturas em ${pasta}`);
  if (falha) {
    console.log(`\n  ${falha.message.split('\n').slice(0, 5).join('\n  ')}\n`);
    process.exitCode = 1;
  }
}

main();
