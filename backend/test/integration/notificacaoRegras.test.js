import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * A aba "Regras de envio": a API administrativa que decide, por evento, QUEM
 * recebe e por QUAL canal — e o critério de aceite do pedido inteiro (seção
 * 121): configurar pela tela e ver o comportamento mudar na emissão, sem
 * nada fixo em código.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let admin;
let tokenAdmin;
let gestorLoja; // sem permissão de regras — usado para provar authorize()
let tokenGestorLoja;
let lojaId;
let regionalId;
let marcaId;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regrasCriadas = [];
const regionaisCriadas = [];
const marcasCriadas = [];

async function req(caminho, { metodo = 'GET', corpo, token } = {}) {
  const headers = { Accept: 'application/json', Authorization: `Bearer ${token ?? tokenAdmin}` };
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil, { telefone = null, escopo = {} } = {}) {
  const email = `regras.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, telefone, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, $4, TRUE, FALSE) RETURNING id`,
    [`Usuário ${perfil} ${sufixo}`, email, await hashSenha(SENHA), telefone],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, $3, $4 FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil, escopo.tipo ?? 'GLOBAL', escopo.id ?? null],
  );
  return { id: rows[0].id, email };
}

async function entrar(email) {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  return (await r.json()).access_token;
}

async function ligarParametro(chave, escopoId) {
  const r = await req(`/configuracoes/${chave}`, {
    metodo: 'PUT', corpo: { valor: true, escopo_tipo: 'LOJA', escopo_id: escopoId },
  });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
}

async function criarRegra(corpo) {
  const r = await req('/notificacoes/regras', { metodo: 'POST', corpo });
  if (r.status === 201) regrasCriadas.push(r.dados.id);
  return r;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((resolve) => servidor.once('listening', resolve));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  admin = await criarUsuario(PERFIS.ADMIN);
  tokenAdmin = await entrar(admin.email);

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`NR${sufixo}`, `Regional Regras ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`NRM${sufixo}`, `Marca Regras ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `NR${sufixo}`, nome_loja: `Loja Regras ${sufixo}`,
      lider_responsavel: 'Responsável Teste',
      cnpj: cnpjTeste(sufixo), regional_id: regionalId, marca_id: marcaId,
      cidade: 'Fortaleza', estado: 'CE',
    },
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  gestorLoja = await criarUsuario(PERFIS.GESTOR_LOJA, { escopo: { tipo: 'LOJA', id: lojaId } });
  tokenGestorLoja = await entrar(gestorLoja.email);

  // Os três canais externos precisam estar ligados na empresa para esta loja,
  // senão nenhuma regra jamais produziria um envio de verdade — mesmo kill
  // switch operacional que já existia (notificacao.*_habilitado).
  await ligarParametro('notificacao.email_habilitado', lojaId);
  await ligarParametro('notificacao.whatsapp_habilitado', lojaId);
});

after(async () => {
  for (const id of regrasCriadas) {
    await query('DELETE FROM notificacao_regras WHERE id = $1', [id]);
  }
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('GET /notificacoes/regras — a tela', () => {
  it('exige a permissão notificacao.regras_gerenciar', async () => {
    const r = await req('/notificacoes/regras', { token: tokenGestorLoja });
    assert.equal(r.status, 403);
  });

  it('agrupa o catálogo por grupo, com as relações declaradas por evento', async () => {
    const r = await req('/notificacoes/regras');
    assert.equal(r.status, 200);
    assert.ok(r.dados.grupos.length > 5);

    const auditorias = r.dados.grupos.find((g) => g.grupo === 'Auditorias');
    assert.ok(auditorias, 'grupo Auditorias existe');
    const criada = auditorias.eventos.find((e) => e.codigo === 'AUDITORIA_CRIADA');
    assert.ok(criada, 'AUDITORIA_CRIADA está no grupo Auditorias');
    assert.equal(criada.nome, 'Auditoria criada');

    const justificativas = r.dados.grupos.find((g) => g.grupo === 'Justificativas');
    const reprovada = justificativas.eventos.find((e) => e.codigo === 'AUDITORIA_JUSTIFICATIVA_REPROVADA');
    assert.ok(reprovada.relacoes.some((rel) => rel.campo === 'autorId'), 'relação dinâmica exposta');
  });

  it('mostra o estado de disponibilidade de cada canal no ambiente', async () => {
    const r = await req('/notificacoes/regras');
    assert.ok('disponivelNoAmbiente' in r.dados.canais.EMAIL);
    assert.ok('disponivelNoAmbiente' in r.dados.canais.WHATSAPP);
  });
});

describe('POST/PATCH/DELETE /notificacoes/regras — CRUD', () => {
  it('cria uma regra PERFIL com canais específicos', async () => {
    const r = await criarRegra({
      tipoCodigo: 'USUARIO_CRIADO', alvoTipo: 'PERFIL', alvoValor: 'ADMIN',
      canalPush: true, canalEmail: false, canalWhatsapp: false,
    });
    assert.equal(r.status, 201, JSON.stringify(r.dados));
    assert.equal(r.dados.alvoTipo, 'PERFIL');
    assert.equal(r.dados.canalPush, true);
    assert.equal(r.dados.canalEmail, false);
  });

  it('recusa perfil desconhecido, alvo USUARIO não numérico, e relação não declarada pelo evento', async () => {
    const perfilInvalido = await criarRegra({
      tipoCodigo: 'USUARIO_CRIADO', alvoTipo: 'PERFIL', alvoValor: 'INEXISTENTE', canalPush: true,
    });
    assert.equal(perfilInvalido.status, 400);

    const usuarioInvalido = await criarRegra({
      tipoCodigo: 'USUARIO_CRIADO', alvoTipo: 'USUARIO', alvoValor: 'abc', canalPush: true,
    });
    assert.equal(usuarioInvalido.status, 400);

    const relacaoInvalida = await criarRegra({
      tipoCodigo: 'AUDITORIA_CRIADA', alvoTipo: 'RELACAO', alvoValor: 'campoQueNaoExiste', canalPush: true,
    });
    assert.equal(relacaoInvalida.status, 400);
  });

  it('recusa criar sem nenhum canal marcado', async () => {
    const r = await criarRegra({
      tipoCodigo: 'USUARIO_CRIADO', alvoTipo: 'PERFIL', alvoValor: 'ADMIN',
      canalPush: false, canalEmail: false, canalWhatsapp: false,
    });
    assert.equal(r.status, 400);
  });

  it('PATCH altera os canais; DELETE desativa (soft delete)', async () => {
    const criada = await criarRegra({
      tipoCodigo: 'USUARIO_ATIVADO', alvoTipo: 'PERFIL', alvoValor: 'ADMIN', canalPush: true,
    });
    assert.equal(criada.status, 201);

    const atualizada = await req(`/notificacoes/regras/${criada.dados.id}`, {
      metodo: 'PATCH', corpo: { canalEmail: true },
    });
    assert.equal(atualizada.status, 200);
    assert.equal(atualizada.dados.canalPush, true, 'canal não tocado permanece');
    assert.equal(atualizada.dados.canalEmail, true);

    const removida = await req(`/notificacoes/regras/${criada.dados.id}`, { metodo: 'DELETE' });
    assert.equal(removida.status, 204);

    const { rows } = await query('SELECT ativo FROM notificacao_regras WHERE id = $1', [criada.dados.id]);
    assert.equal(rows[0].ativo, false, 'soft delete: a linha continua no histórico');
  });

  it('toda alteração fica registrada em audit_logs, com antes e depois', async () => {
    const criada = await criarRegra({
      tipoCodigo: 'USUARIO_DESATIVADO', alvoTipo: 'PERFIL', alvoValor: 'ADMIN', canalPush: true,
    });
    const { rows } = await query(
      `SELECT acao, valores_anteriores, valores_novos FROM audit_logs
        WHERE entidade = 'notificacao_regras' AND entidade_id = $1 ORDER BY id`,
      [criada.dados.id],
    );
    assert.ok(rows.length >= 1);
    assert.equal(rows[0].acao, 'CRIAR');
    assert.equal(rows[0].valores_anteriores, null);
    assert.ok(rows[0].valores_novos, 'estado novo registrado');
  });

  it('evento obrigatório: a última regra ativa não pode ser removida', async () => {
    // ESTOQUE_INDICE_DIVERGENCIA_ALTO é obrigatório e já tem regras do backfill
    // (seed 06) — cria uma regra isolada e nova para um alvo que ninguém mais
    // cobre, remove todas as outras deste teste seria caro; em vez disso,
    // confirma que HÁ regras ativas e que apagar a ÚLTIMA de um evento
    // obrigatório recém-criado (sem backfill concorrente) é recusado.
    const codigoIsolado = 'SISTEMA_ERRO_CRITICO'; // obrigatório
    const { rows: existentes } = await query(
      `SELECT id FROM notificacao_regras WHERE tipo_codigo = $1 AND ativo`,
      [codigoIsolado],
    );
    // Remove as regras herdadas do backfill dentro desta transação de teste
    // para isolar o cenário "só resta uma".
    for (const linha of existentes.slice(1)) {
      await query('UPDATE notificacao_regras SET ativo = FALSE WHERE id = $1', [linha.id]);
    }
    const ultima = existentes[0];
    assert.ok(ultima, 'SISTEMA_ERRO_CRITICO precisa ter ao menos uma regra do backfill');

    const tentativa = await req(`/notificacoes/regras/${ultima.id}`, { metodo: 'DELETE' });
    assert.equal(tentativa.status, 422);
    assert.equal(tentativa.dados.error.codigo, 'NOTIFICACAO_OBRIGATORIA');

    // Restaura o estado para não afetar outros testes que rodem depois.
    for (const linha of existentes.slice(1)) {
      await query('UPDATE notificacao_regras SET ativo = TRUE WHERE id = $1', [linha.id]);
    }
  });
});

describe('critério de aceite do pedido: Paulo recebe 3 canais, Maria só Push', () => {
  it('AUDITORIA_CRIADA — regras diferentes por PERFIL produzem envios diferentes por pessoa', async () => {
    // Dois "papéis" simulando Paulo (Gestor de Loja, 3 canais) e Maria
    // (Gestor de Loja também, mas só Push) seria ambíguo com uma regra por
    // PERFIL só — por isso o teste usa USUARIO, o alvo mais granular, exatamente
    // o que a tela oferece quando o admin quer diferenciar pessoa a pessoa.
    const paulo = await criarUsuario(PERFIS.GESTOR_LOJA, {
      telefone: '(85) 98888-7777', escopo: { tipo: 'LOJA', id: lojaId },
    });
    const maria = await criarUsuario(PERFIS.GESTOR_LOJA, {
      telefone: '(85) 97777-6666', escopo: { tipo: 'LOJA', id: lojaId },
    });

    const regraPaulo = await criarRegra({
      tipoCodigo: 'AUDITORIA_CRIADA', alvoTipo: 'USUARIO', alvoValor: String(paulo.id),
      canalPush: true, canalEmail: true, canalWhatsapp: true,
    });
    assert.equal(regraPaulo.status, 201, JSON.stringify(regraPaulo.dados));

    const regraMaria = await criarRegra({
      tipoCodigo: 'AUDITORIA_CRIADA', alvoTipo: 'USUARIO', alvoValor: String(maria.id),
      canalPush: true, canalEmail: false, canalWhatsapp: false,
    });
    assert.equal(regraMaria.status, 201);

    const aud = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: lojaId, data_prevista: '2026-12-15' },
    });
    assert.equal(aud.status, 201, JSON.stringify(aud.dados));
    criados.auditorias.push(aud.dados.id);

    const { rows: notifPaulo } = await query(
      `SELECT n.id FROM notificacoes n
        WHERE n.tipo_codigo = 'AUDITORIA_CRIADA' AND n.auditoria_id = $1 AND n.destinatario_usuario_id = $2`,
      [aud.dados.id, paulo.id],
    );
    assert.equal(notifPaulo.length, 1, 'Paulo recebeu a notificação');

    const { rows: enviosPaulo } = await query(
      `SELECT canal, status FROM notificacao_envios WHERE notificacao_id = $1 ORDER BY canal`,
      [notifPaulo[0].id],
    );
    const canaisPaulo = enviosPaulo.map((e) => e.canal).sort();
    // PUSH não aparece: este ambiente de teste não tem VAPID_PUBLIC_KEY/
    // VAPID_PRIVATE_KEY configuradas, e o passo 1 (disponibilidade no
    // ambiente) filtra o canal ANTES mesmo de perguntar à regra — o mesmo
    // critério que já valia antes desta entrega. A regra concedeu PUSH
    // (verificável em notificacao_regras), só o ambiente não tem como entregar.
    assert.deepEqual(canaisPaulo, ['CENTRAL', 'EMAIL', 'WHATSAPP'], 'Paulo: E-mail+WhatsApp (+Push se VAPID estivesse configurado)');

    const { rows: notifMaria } = await query(
      `SELECT n.id FROM notificacoes n
        WHERE n.tipo_codigo = 'AUDITORIA_CRIADA' AND n.auditoria_id = $1 AND n.destinatario_usuario_id = $2`,
      [aud.dados.id, maria.id],
    );
    assert.equal(notifMaria.length, 1, 'Maria recebeu a notificação');

    const { rows: enviosMaria } = await query(
      `SELECT canal, status FROM notificacao_envios WHERE notificacao_id = $1 ORDER BY canal`,
      [notifMaria[0].id],
    );
    const canaisMaria = enviosMaria.map((e) => e.canal).sort();
    // Mesma ressalva de Paulo: a regra de Maria concede só Push, e Push está
    // indisponível neste ambiente (sem VAPID) — o resultado observável é só
    // CENTRAL, que é exatamente o comportamento correto: nenhum e-mail nem
    // WhatsApp saem para ela, porque a regra dela não concedeu esses canais.
    assert.deepEqual(canaisMaria, ['CENTRAL'], 'Maria: nenhum canal externo (só Push, indisponível neste ambiente)');

    // Prova mais direta e independente do ambiente: a REGRA em si concede só
    // Push a Maria e os 3 canais a Paulo — isso é o que a tela de admin
    // controla, e é isso que o critério de aceite pede.
    const { rows: regraMariaLinha } = await query(
      'SELECT canal_push, canal_email, canal_whatsapp FROM notificacao_regras WHERE id = $1',
      [regraMaria.dados.id],
    );
    assert.deepEqual(regraMariaLinha[0], { canal_push: true, canal_email: false, canal_whatsapp: false });

    const { rows: regraPauloLinha } = await query(
      'SELECT canal_push, canal_email, canal_whatsapp FROM notificacao_regras WHERE id = $1',
      [regraPaulo.dados.id],
    );
    assert.deepEqual(regraPauloLinha[0], { canal_push: true, canal_email: true, canal_whatsapp: true });
  });
});

describe('veto de canal por usuário (notificacao_preferencias_canal.habilitado = false)', () => {
  it('a regra concede o e-mail, mas quem foi silenciado recebe só a central e o histórico explica', async () => {
    const sufixoLoja = randomUUID().slice(0, 8);
    const loja = await req('/lojas', {
      metodo: 'POST',
      corpo: {
        codigo_loja: `NV${sufixoLoja}`, nome_loja: `Loja Veto ${sufixoLoja}`,
        lider_responsavel: 'Responsável Teste',
        cnpj: cnpjTeste(sufixoLoja), regional_id: regionalId, marca_id: marcaId,
        cidade: 'Fortaleza', estado: 'CE',
      },
    });
    assert.equal(loja.status, 201, JSON.stringify(loja.dados));
    criados.lojas.push(loja.dados.id);
    await ligarParametro('notificacao.email_habilitado', loja.dados.id);

    const silenciado = await criarUsuario(PERFIS.GESTOR_LOJA, { escopo: { tipo: 'LOJA', id: loja.dados.id } });
    const normal = await criarUsuario(PERFIS.GESTOR_LOJA, { escopo: { tipo: 'LOJA', id: loja.dados.id } });
    for (const u of [silenciado, normal]) {
      const r = await criarRegra({
        tipoCodigo: 'AUDITORIA_CRIADA', alvoTipo: 'USUARIO', alvoValor: String(u.id),
        canalPush: false, canalEmail: true, canalWhatsapp: false,
      });
      assert.equal(r.status, 201, JSON.stringify(r.dados));
    }
    await query(
      `INSERT INTO notificacao_preferencias_canal (usuario_id, canal, habilitado) VALUES ($1, 'EMAIL', false)`,
      [silenciado.id],
    );

    const aud = await req('/auditorias', {
      metodo: 'POST', corpo: { loja_id: loja.dados.id, data_prevista: '2026-12-16' },
    });
    assert.equal(aud.status, 201, JSON.stringify(aud.dados));
    criados.auditorias.push(aud.dados.id);

    const enviosDe = async (usuarioId) => (await query(
      `SELECT e.canal, e.status, e.motivo_codigo, e.destinatario
         FROM notificacao_envios e JOIN notificacoes n ON n.id = e.notificacao_id
        WHERE n.tipo_codigo = 'AUDITORIA_CRIADA' AND n.auditoria_id = $1
          AND n.destinatario_usuario_id = $2 AND e.canal = 'EMAIL'`,
      [aud.dados.id, usuarioId],
    )).rows;

    const doSilenciado = await enviosDe(silenciado.id);
    assert.equal(doSilenciado.length, 1);
    assert.equal(doSilenciado[0].status, 'DESCARTADA');
    assert.equal(doSilenciado[0].motivo_codigo, 'CANAL_DESLIGADO');
    assert.equal(doSilenciado[0].destinatario, null, 'nenhum endereço foi gravado para envio');

    const doNormal = await enviosDe(normal.id);
    assert.equal(doNormal.length, 1);
    assert.equal(doNormal[0].status, 'PENDENTE', 'quem não foi silenciado continua recebendo');
    assert.equal(doNormal[0].destinatario, normal.email);
  });
});

describe('GET /notificacoes/envios — histórico administrativo mascarado', () => {
  it('exige a permissão de regras e mascara e-mail/telefone', async () => {
    const semPermissao = await req('/notificacoes/envios', { token: tokenGestorLoja });
    assert.equal(semPermissao.status, 403);

    const r = await req('/notificacoes/envios?limite=50');
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.ok(Array.isArray(r.dados.data));

    const comEmail = r.dados.data.find((l) => l.canal === 'EMAIL' && l.destinoMascarado);
    if (comEmail) {
      assert.doesNotMatch(comEmail.destinoMascarado, /^[^*]+@[^*]+$/, 'e-mail não pode aparecer completo');
      assert.match(comEmail.destinoMascarado, /\*\*\*/);
    }
  });

  it('filtra por tipo de evento', async () => {
    const r = await req('/notificacoes/envios?tipo=AUDITORIA_CRIADA');
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    for (const linha of r.dados.data) assert.equal(linha.tipo, 'AUDITORIA_CRIADA');
  });
});

describe('testes de configuração (destinatário sempre explícito)', () => {
  it('POST /notificacoes/testes/email exige e-mail válido e nunca aceita lista', async () => {
    const semDestino = await req('/notificacoes/testes/email', { metodo: 'POST', corpo: {} });
    assert.equal(semDestino.status, 400);

    const ok = await req('/notificacoes/testes/email', {
      metodo: 'POST', corpo: { para: 'destino.explicito@exemplo.local' },
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.dados));
    assert.equal(ok.dados.enviado, true);
  });

  it('POST /notificacoes/testes/whatsapp recusa número curto demais no validador (400)', async () => {
    const curto = await req('/notificacoes/testes/whatsapp', {
      metodo: 'POST', corpo: { numero: '123' },
    });
    assert.equal(curto.status, 400);
  });

  it('POST /notificacoes/testes/whatsapp recusa número bem formado mas incompletável (422)', async () => {
    // 8+ caracteres para passar o schema, mas sem dígitos suficientes para
    // `telefoneParaEnvio` completar um E.164 válido — o motivo pelo qual esta
    // checagem SEGUNDA existe (services/notificacao/telefone.js): "curto
    // demais para ser um telefone com DDD" nunca é adivinhado.
    const invalido = await req('/notificacoes/testes/whatsapp', {
      metodo: 'POST', corpo: { numero: 'ramal-12' },
    });
    assert.equal(invalido.status, 422);
    assert.equal(invalido.dados.error.codigo, 'TELEFONE_INVALIDO');
  });

  it('exige a permissão de regras, igual ao resto da aba', async () => {
    const r = await req('/notificacoes/testes/email', {
      metodo: 'POST', token: tokenGestorLoja, corpo: { para: 'x@y.com' },
    });
    assert.equal(r.status, 403);
  });
});
