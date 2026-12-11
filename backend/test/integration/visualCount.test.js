import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';
import { ehProibido } from '../../src/middlewares/blindCountGuard.js';
import aiVisualCountProvider from '../../src/services/ia/AIVisualCountProvider.js';
import env from '../../src/config/env.js';

/**
 * Contagem visual por IA (docs/10-contagem-visual-ia.md) — VC01-VC06.
 *
 * A chamada real à OpenAI é substituída (monkey-patch, mesmo padrão de
 * `erp.test.js` para `erpDriver`) por respostas fixas: determinismo, sem
 * exigir OPENAI_API_KEY neste ambiente.
 *
 * `env` é `Object.freeze`d de propósito (config/env.js) — não dá para ligar
 * VISUAL_COUNT_ENABLED em runtime. Este arquivo INTEIRO fica `skip` quando a
 * flag não está ligada no ambiente do processo (padrão do repositório, sem
 * OPENAI_API_KEY) — `npm run test:integracao` continua verde sem exigir
 * nenhuma variável; quem quiser rodar este arquivo de verdade usa
 * `VISUAL_COUNT_ENABLED=true OPENAI_API_KEY=qualquer-coisa npm run
 * test:integracao -- test/integration/visualCount.test.js` (a chave nunca é
 * usada de verdade, o provider é substituído). O caso "flag desligada" tem
 * arquivo próprio: visualCountDesabilitado.test.js.
 *
 * O teste mais importante deste arquivo é a regra 49: a soma do acumulado
 * (e o scan final) usa `confirmed_quantity`, nunca `ai_detected_quantity`,
 * mesmo quando o Auditor corrige a IA para baixo ou para cima.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);
const EAN = `789${Date.now().toString().slice(-10)}`;

let servidor;
let base;
let token;
let tokenAuditor;
let tokenOutroAuditor;
let lojaId;
let auditoriaId;
let contagemId;
let areaId;
let produtoId;
let regionalId;
let marcaId;

const analyzeOriginal = aiVisualCountProvider.analyzeProductCount;
const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

async function req(caminho, { metodo = 'GET', corpo, form, comoAuditor = false, token: tk } = {}) {
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${tk ?? (comoAuditor ? tokenAuditor : token)}`,
  };
  if (corpo) headers['Content-Type'] = 'application/json';

  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers,
    body: form ?? (corpo ? JSON.stringify(corpo) : undefined),
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil) {
  const email = `visualcount.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Usuário ${perfil}`, email, await hashSenha(SENHA)],
  );
  const id = rows[0].id;
  criados.usuarios.push(id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [id, perfil],
  );
  return { id, email };
}

async function entrar(email) {
  const resposta = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  return (await resposta.json()).access_token;
}

/** Um multipart pronto para as rotas de foto: campos de texto + arquivo. */
function multipartFoto(campos, { nomeArquivo = 'foto.jpg', bytes = 1024 } = {}) {
  const form = new FormData();
  for (const [chave, valor] of Object.entries(campos)) {
    if (valor !== undefined) form.append(chave, String(valor));
  }
  // Começa com a assinatura JPEG: o upload confere o conteúdo, não só o
  // Content-Type declarado.
  const conteudo = new Uint8Array(bytes);
  conteudo.set([0xff, 0xd8, 0xff], 0);
  form.append('arquivo', new Blob([conteudo], { type: 'image/jpeg' }), nomeArquivo);
  return form;
}

function campoProibidoEm(valor, caminho = '') {
  if (valor === null || typeof valor !== 'object') return null;
  if (Array.isArray(valor)) {
    for (let i = 0; i < valor.length; i += 1) {
      const achado = campoProibidoEm(valor[i], `${caminho}[${i}]`);
      if (achado) return achado;
    }
    return null;
  }
  for (const [chave, filho] of Object.entries(valor)) {
    const atual = caminho ? `${caminho}.${chave}` : chave;
    if (ehProibido(chave)) return atual;
    const achado = campoProibidoEm(filho, atual);
    if (achado) return achado;
  }
  return null;
}

describe(
  'contagem visual por IA (VC01-VC06)',
  { skip: env.VISUAL_COUNT_ENABLED ? false : 'requer VISUAL_COUNT_ENABLED=true no ambiente (env é congelado)' },
  () => {
    before(async () => {
      servidor = criarApp().listen(0);
      await new Promise((r) => servidor.once('listening', r));
      base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

      const admin = await criarUsuario(PERFIS.ADMIN);
      token = await entrar(admin.email);

      const { rows: r } = await query(
        `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
        [`VC${sufixo}`, `Regional Contagem Visual ${sufixo}`],
      );
      regionalId = r[0].id;
      regionaisCriadas.push(regionalId);

      const { rows: m } = await query(
        `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
        [`VCM${sufixo}`, `Marca Contagem Visual ${sufixo}`],
      );
      marcaId = m[0].id;
      marcasCriadas.push(marcaId);

      const loja = await req('/lojas', {
        metodo: 'POST',
        corpo: {
          codigo_loja: `VC${sufixo}`, nome_loja: `Loja Contagem Visual ${sufixo}`, estado: 'SP',
          lider_responsavel: 'Responsável Teste',
          cidade: 'São Paulo', cnpj: cnpjTeste(sufixo), regional_id: regionalId, marca_id: marcaId,
        },
      });
      lojaId = loja.dados.id;
      criados.lojas.push(lojaId);

      const p1 = await req('/produtos', {
        metodo: 'POST',
        corpo: { codigo_produto: `VCP-${sufixo}`, descricao: 'Produto contagem visual', loja_id: lojaId },
      });
      produtoId = p1.dados.id;
      criados.produtos.push(produtoId);
      await req(`/produtos/${produtoId}/codigos-barras`, {
        metodo: 'POST',
        corpo: { codigo_barras: EAN, tipo: 'EAN13', principal: true, fator_conversao: 1 },
      });

      // Produtos dedicados aos testes de sequência de tentativas — isolados
      // dos outros testes que também analisam VCP-${sufixo} na mesma área,
      // já que a tentativa agora é calculada pelo servidor a partir do
      // histórico real (não confia mais em campo enviado pelo cliente), e
      // cada análise ANALISADA (mesmo não confirmada) conta para a rodada.
      const p2 = await req('/produtos', {
        metodo: 'POST',
        corpo: { codigo_produto: `VCP2-${sufixo}`, descricao: 'Produto contagem visual — tentativas', loja_id: lojaId },
      });
      criados.produtos.push(p2.dados.id);

      const p3 = await req('/produtos', {
        metodo: 'POST',
        corpo: { codigo_produto: `VCP3-${sufixo}`, descricao: 'Produto contagem visual — qualidade ruim', loja_id: lojaId },
      });
      criados.produtos.push(p3.dados.id);

      const auditoria = await req('/auditorias', {
        metodo: 'POST',
        corpo: { loja_id: lojaId, data_prevista: '2026-09-15', descricao: 'Contagem visual' },
      });
      auditoriaId = auditoria.dados.id;
      criados.auditorias.push(auditoriaId);
      areaId = auditoria.dados.areas[0].id;

      const auditor = await criarUsuario(PERFIS.AUDITOR);
      await req(`/auditorias/${auditoriaId}/participantes`, {
        metodo: 'POST',
        corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
      });
      tokenAuditor = await entrar(auditor.email);

      const outroAuditor = await criarUsuario(PERFIS.AUDITOR);
      await req(`/auditorias/${auditoriaId}/participantes`, {
        metodo: 'POST',
        corpo: { usuario_id: outroAuditor.id, papel: 'AUDITOR' },
      });
      tokenOutroAuditor = await entrar(outroAuditor.email);

      await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });

      const linhas = ['Codigo;Descricao;Estoque;Custo', `VCP-${sufixo};Produto contagem visual;30;5,00`];
      const form = new FormData();
      form.append('arquivo', new Blob([linhas.join('\n')], { type: 'text/csv' }), 'saldo.csv');
      const envio = await req(`/auditorias/${auditoriaId}/importacoes`, { metodo: 'POST', form });
      const importacaoId = envio.dados.importacao.id;
      await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/validar`, {
        metodo: 'POST',
        corpo: {
          mapeamento: { Codigo: 'codigo_produto', Descricao: 'descricao', Estoque: 'quantidade', Custo: 'custo_unitario' },
          separador_decimal: ',',
        },
      });
      await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/aplicar`, { metodo: 'POST' });
      const iniciada = await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });
      contagemId = iniciada.dados.contagem_id
        ?? (await req(`/auditorias/${auditoriaId}/contagem`, { comoAuditor: true })).dados.contagem.id;
    });

    after(async () => {
      aiVisualCountProvider.analyzeProductCount = analyzeOriginal;
      await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
      await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
      await limparMassaDeTeste(criados);
      await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
      await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
      servidor?.close();
      await pool.end();
    });

    describe('análise da foto (VC01-VC03)', () => {
      it('resolve o produto contra o catálogo real e nunca confia no cliente', async () => {
        aiVisualCountProvider.analyzeProductCount = async () => ({
          count: 5, quality: 'good', confidence: 'high', retryRecommended: false, reason: null, modelo: 'teste',
        });

        const form = multipartFoto({ codigo_produto: 'CODIGO-INEXISTENTE', capture_uuid: randomUUID() });
        const r = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, {
          metodo: 'POST', form, comoAuditor: true,
        });
        assert.equal(r.status, 404);
      });

      it('grava a análise com count/quality/confidence e nunca vaza saldo/divergência', async () => {
        aiVisualCountProvider.analyzeProductCount = async () => ({
          count: 8, quality: 'good', confidence: 'high', retryRecommended: false, reason: null, modelo: 'teste',
        });

        const captureUuid = randomUUID();
        const form = multipartFoto({
          codigo_produto: `VCP-${sufixo}`, area_id: areaId, capture_uuid: captureUuid,
        });
        const r = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, {
          metodo: 'POST', form, comoAuditor: true,
        });

        assert.equal(r.status, 201);
        assert.equal(r.dados.count, 8);
        assert.equal(r.dados.status, 'ANALISADA');
        assert.equal(r.dados.estimated, false);
        assert.equal(campoProibidoEm(r.dados), null, 'RN-07: nenhum campo proibido na resposta');
      });

      it('a tentativa é calculada pelo servidor, ignorando qualquer valor enviado pelo cliente', async () => {
        aiVisualCountProvider.analyzeProductCount = async () => ({
          count: 5, quality: 'good', confidence: 'high', retryRecommended: false, reason: null, modelo: 'teste',
        });

        // Mesmo que o cliente mande um campo "tentativa" (campo antigo, hoje
        // ignorado pelo schema), o servidor não deve usá-lo.
        const form = multipartFoto({
          codigo_produto: `VCP2-${sufixo}`, area_id: areaId, capture_uuid: randomUUID(), tentativa: 999,
        });
        const r = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, { metodo: 'POST', form, comoAuditor: true });

        assert.equal(r.dados.tentativa, 1, 'primeira análise desta SKU é sempre tentativa 1, nunca o valor do cliente');
      });

      it('idempotência de captura (regra 59): a mesma capture_uuid nunca gera duas análises', async () => {
        let chamadas = 0;
        aiVisualCountProvider.analyzeProductCount = async () => {
          chamadas += 1;
          return { count: 3, quality: 'good', confidence: 'high', retryRecommended: false, reason: null, modelo: 'teste' };
        };

        const captureUuid = randomUUID();
        const form1 = multipartFoto({ codigo_produto: `VCP-${sufixo}`, area_id: areaId, capture_uuid: captureUuid });
        const r1 = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, { metodo: 'POST', form: form1, comoAuditor: true });

        const form2 = multipartFoto({ codigo_produto: `VCP-${sufixo}`, area_id: areaId, capture_uuid: captureUuid });
        const r2 = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, { metodo: 'POST', form: form2, comoAuditor: true });

        assert.equal(r1.dados.id, r2.dados.id, 'a segunda chamada devolve a MESMA análise');
        assert.equal(chamadas, 1, 'a OpenAI só é chamada uma vez para a mesma foto');
      });

      it('qualidade ruim (retry_recommended) marca REJEITADA_QUALIDADE antes da última tentativa', async () => {
        aiVisualCountProvider.analyzeProductCount = async () => ({
          count: 4, quality: 'poor', confidence: 'low', retryRecommended: true,
          reason: 'Alguns produtos estão sobrepostos.', modelo: 'teste',
        });

        const form = multipartFoto({
          codigo_produto: `VCP3-${sufixo}`, area_id: areaId, capture_uuid: randomUUID(),
        });
        const r = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, { metodo: 'POST', form, comoAuditor: true });

        assert.equal(r.dados.tentativa, 1);
        assert.equal(r.dados.status, 'REJEITADA_QUALIDADE');
        assert.equal(r.dados.retry_recommended, true);
        assert.equal(r.dados.estimated, false);
      });

      it('na 3ª tentativa, qualidade ruim vira ESTIMATIVA em vez de bloquear (regras 32-33)', async () => {
        // VCP2 já tem 1 análise (tentativa 1, teste anterior). Esta chamada
        // é a 2ª tentativa real da SKU — precisa ser rejeitada por
        // qualidade para a próxima virar a 3ª (última).
        aiVisualCountProvider.analyzeProductCount = async () => ({
          count: 6, quality: 'poor', confidence: 'low', retryRecommended: true,
          reason: 'Imagem escura.', modelo: 'teste',
        });
        const form2 = multipartFoto({
          codigo_produto: `VCP2-${sufixo}`, area_id: areaId, capture_uuid: randomUUID(),
        });
        const r2 = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, { metodo: 'POST', form: form2, comoAuditor: true });
        assert.equal(r2.dados.tentativa, 2);
        assert.equal(r2.dados.status, 'REJEITADA_QUALIDADE');

        // 3ª tentativa real da mesma SKU: mesmo com qualidade ruim de novo,
        // vira estimativa em vez de bloquear (regras 32-33).
        const form3 = multipartFoto({
          codigo_produto: `VCP2-${sufixo}`, area_id: areaId, capture_uuid: randomUUID(),
        });
        const r3 = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, { metodo: 'POST', form: form3, comoAuditor: true });

        assert.equal(r3.dados.tentativa, 3);
        assert.equal(r3.dados.status, 'ANALISADA', 'não fica bloqueada depois da última tentativa');
        assert.equal(r3.dados.estimated, true);
      });

      it('falha técnica da IA vira ServicoExternoError (502), sem quebrar a contagem existente', async () => {
        const { ServicoExternoError } = await import('../../src/errors/AppError.js');
        aiVisualCountProvider.analyzeProductCount = async () => {
          throw new ServicoExternoError('OPENAI', 'Não foi possível analisar a imagem.');
        };

        const form = multipartFoto({
          codigo_produto: `VCP-${sufixo}`, area_id: areaId, capture_uuid: randomUUID(),
        });
        const r = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, { metodo: 'POST', form, comoAuditor: true });

        assert.equal(r.status, 502);
      });
    });

    describe('confirmação humana e acumulado (VC04-VC05)', () => {
      it('confirmar exige ser o mesmo usuário que capturou a foto', async () => {
        aiVisualCountProvider.analyzeProductCount = async () => ({
          count: 7, quality: 'good', confidence: 'high', retryRecommended: false, reason: null, modelo: 'teste',
        });
        const form = multipartFoto({ codigo_produto: `VCP-${sufixo}`, area_id: areaId, capture_uuid: randomUUID() });
        const analise = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, { metodo: 'POST', form, comoAuditor: true });

        const formConfirmar = multipartFoto({ confirmed_quantity: 7 });
        const r = await req(`/auditorias/${auditoriaId}/contagem/foto/${analise.dados.id}/confirmar`, {
          metodo: 'POST', form: formConfirmar, token: tokenOutroAuditor,
        });
        assert.equal(r.status, 422);
        assert.equal(r.dados.error.codigo, 'ANALISE_DE_OUTRO_USUARIO');
      });

      it('o limite de itens por foto vem do parâmetro, não de um 10 fixo no código', async () => {
        // O parâmetro `visual_count.max_itens_por_foto` existia desde a
        // migration 028 e aparecia em Configurações, mas NENHUMA linha o
        // lia: o 10 estava fixo em seis lugares (dois CHECKs, o schema da
        // resposta da IA, o prompt, o validador de entrada e o serviço).
        // Mudar o valor na tela não surtia efeito. Este teste trava a
        // correção: acima de 10 passa, e o teto segue existindo.
        aiVisualCountProvider.analyzeProductCount = async () => ({
          count: 18, quality: 'good', confidence: 'high', retryRecommended: false, reason: null, modelo: 'teste',
        });
        // Produto só deste teste: confirmar 18 numa SKU compartilhada somaria
        // ao acumulado dela e quebraria o teste da regra 49 — a mesma razão
        // pela qual VCP2/VCP3 existem.
        const codigoLimite = `VCP4-${sufixo}`;
        const pLimite = await req('/produtos', {
          metodo: 'POST',
          corpo: { codigo_produto: codigoLimite, descricao: 'Produto limite por foto', loja_id: lojaId },
        });
        criados.produtos.push(pLimite.dados.id);

        const form = multipartFoto({ codigo_produto: codigoLimite, area_id: areaId, capture_uuid: randomUUID() });
        const analise = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, { metodo: 'POST', form, comoAuditor: true });
        assert.equal(analise.status, 201, JSON.stringify(analise.dados));
        assert.equal(analise.dados.count, 18, 'antes da migration 044 isto era recusado como resposta inválida');

        const ok = await req(`/auditorias/${auditoriaId}/contagem/foto/${analise.dados.id}/confirmar`, {
          metodo: 'POST', form: multipartFoto({ confirmed_quantity: 18 }), comoAuditor: true,
        });
        assert.equal(ok.status, 200, JSON.stringify(ok.dados));

        // E o teto continua existindo: acima dele o serviço recusa, dizendo
        // qual é o número vigente naquela auditoria.
        const form2 = multipartFoto({ codigo_produto: codigoLimite, area_id: areaId, capture_uuid: randomUUID() });
        const outra = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, { metodo: 'POST', form: form2, comoAuditor: true });
        const acima = await req(`/auditorias/${auditoriaId}/contagem/foto/${outra.dados.id}/confirmar`, {
          metodo: 'POST', form: multipartFoto({ confirmed_quantity: 99 }), comoAuditor: true,
        });
        assert.equal(acima.status, 422, JSON.stringify(acima.dados));
        assert.equal(acima.dados.error.codigo, 'QUANTIDADE_INVALIDA');
        assert.match(acima.dados.error.mensagem, /50/, 'a mensagem cita o limite vigente');
      });

      it('regra 49: o acumulado soma confirmed_quantity, mesmo quando o Auditor corrige a IA', async () => {
        // Foto 1: IA detecta 10, Auditor confirma 10 (sem correção).
        aiVisualCountProvider.analyzeProductCount = async () => ({
          count: 10, quality: 'good', confidence: 'high', retryRecommended: false, reason: null, modelo: 'teste',
        });
        const form1 = multipartFoto({ codigo_produto: `VCP-${sufixo}`, area_id: areaId, capture_uuid: randomUUID() });
        const analise1 = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, { metodo: 'POST', form: form1, comoAuditor: true });
        await req(`/auditorias/${auditoriaId}/contagem/foto/${analise1.dados.id}/confirmar`, {
          metodo: 'POST', form: multipartFoto({ confirmed_quantity: 10 }), comoAuditor: true,
        });

        // Foto 2: IA detecta 10 de novo, mas o Auditor CORRIGE para 4 — regra 49
        // exige que a soma final reflita 4, nunca 10.
        aiVisualCountProvider.analyzeProductCount = async () => ({
          count: 10, quality: 'good', confidence: 'high', retryRecommended: false, reason: null, modelo: 'teste',
        });
        const form2 = multipartFoto({ codigo_produto: `VCP-${sufixo}`, area_id: areaId, capture_uuid: randomUUID() });
        const analise2 = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, { metodo: 'POST', form: form2, comoAuditor: true });
        const confirmada2 = await req(`/auditorias/${auditoriaId}/contagem/foto/${analise2.dados.id}/confirmar`, {
          metodo: 'POST', form: multipartFoto({ confirmed_quantity: 4 }), comoAuditor: true,
        });

        assert.equal(confirmada2.dados.count, 10, 'ai_detected_quantity nunca é sobrescrito (regra 43)');
        assert.equal(confirmada2.dados.confirmed_quantity, 4);

        const acumulado = await req(
          `/auditorias/${auditoriaId}/contagem/foto/acumulado?codigo_produto=VCP-${sufixo}&area_id=${areaId}&contagem_id=${contagemId}`,
          { comoAuditor: true },
        );
        assert.equal(acumulado.status, 200);
        assert.equal(acumulado.dados.total_confirmado, 14, '10 + 4, NUNCA 10 + 10');
        assert.equal(campoProibidoEm(acumulado.dados), null);
      });
    });

    describe('finalizar SKU (VC05→VC06) — mesmo motor de contagem (regra 51)', () => {
      it('gera um único scan tipo_entrada=CAMERA pelo total confirmado, e evidências vinculadas', async () => {
        const codigo = `VCP-FIM-${sufixo}`;
        await req('/produtos', { metodo: 'POST', corpo: { codigo_produto: codigo, descricao: 'Produto para finalizar', loja_id: lojaId } })
          .then((r) => criados.produtos.push(r.dados.id));

        aiVisualCountProvider.analyzeProductCount = async () => ({
          count: 6, quality: 'good', confidence: 'high', retryRecommended: false, reason: null, modelo: 'teste',
        });
        const form1 = multipartFoto({ codigo_produto: codigo, area_id: areaId, capture_uuid: randomUUID() });
        const analise1 = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, { metodo: 'POST', form: form1, comoAuditor: true });
        await req(`/auditorias/${auditoriaId}/contagem/foto/${analise1.dados.id}/confirmar`, {
          metodo: 'POST', form: multipartFoto({ confirmed_quantity: 6 }), comoAuditor: true,
        });

        const finalizado = await req(`/auditorias/${auditoriaId}/contagem/foto/finalizar-sku`, {
          metodo: 'POST',
          corpo: { codigo_produto: codigo, area_id: areaId, contagem_id: contagemId, quantidade_total: 6 },
          comoAuditor: true,
        });

        assert.equal(finalizado.status, 201);
        assert.equal(finalizado.dados.aceitos.length, 1);
        assert.equal(campoProibidoEm(finalizado.dados), null);

        const { rows: scans } = await query(
          `SELECT tipo_entrada, quantidade FROM auditoria_scans
            WHERE contagem_id = $1 AND codigo_lido = $2`,
          [contagemId, codigo],
        );
        assert.equal(scans.length, 1, 'um único scan para a SKU inteira, não um por foto');
        assert.equal(scans[0].tipo_entrada, 'CAMERA');
        assert.equal(Number(scans[0].quantidade), 6);

        const { rows: evidencias } = await query(
          `SELECT escopo, scan_id FROM auditoria_evidencias
            WHERE auditoria_id = $1 AND scan_id IN (SELECT id FROM auditoria_scans WHERE contagem_id = $2 AND codigo_lido = $3)`,
          [auditoriaId, contagemId, codigo],
        );
        assert.equal(evidencias.length, 1);
        assert.equal(evidencias[0].escopo, 'SCAN');
      });

      it('recusa finalizar sem fotos confirmadas', async () => {
        const codigo = `VCP-VAZIO-${sufixo}`;
        await req('/produtos', { metodo: 'POST', corpo: { codigo_produto: codigo, descricao: 'Produto sem fotos', loja_id: lojaId } })
          .then((r) => criados.produtos.push(r.dados.id));

        const r = await req(`/auditorias/${auditoriaId}/contagem/foto/finalizar-sku`, {
          metodo: 'POST',
          corpo: { codigo_produto: codigo, area_id: areaId, contagem_id: contagemId, quantidade_total: 5 },
          comoAuditor: true,
        });
        assert.equal(r.status, 422);
        assert.equal(r.dados.error.codigo, 'SEM_FOTOS_CONFIRMADAS');
      });
    });

    describe('permissão', () => {
      it('exige auditoria.contar; não exige evidencia.enviar (decisão registrada em docs/10)', async () => {
        // GESTOR_LOJA tem evidencia.enviar mas NÃO tem auditoria.contar — se a
        // rota checasse a permissão errada, este usuário passaria.
        const gestorLoja = await criarUsuario(PERFIS.GESTOR_LOJA);
        const tokenGestorLoja = await entrar(gestorLoja.email);

        const form = multipartFoto({ codigo_produto: `VCP-${sufixo}`, area_id: areaId, capture_uuid: randomUUID() });
        const r = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, {
          metodo: 'POST', form, token: tokenGestorLoja,
        });
        assert.equal(r.status, 403);
      });
    });
  },
);
