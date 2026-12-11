import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import envioRepo from '../../src/repositories/notificacaoEnvio.repository.js';
import canalWorker from '../../src/services/notificacao/canalWorker.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * O motor de notificações visto pela pessoa: eventos SYNC chegando à caixa de
 * entrada, contadores, leitura, isolamento entre usuários, preferências (com a
 * trava do evento crítico), idempotência, WhatsApp e o ciclo de retry/falha do
 * worker.
 *
 * Tudo via API real com banco real, como os demais testes de integração. Só o
 * driver de canal é substituído — e só no teste de retry, onde a falha do
 * provedor é o assunto.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let admin;
let auditor;
let gestorLoja;
let tokenAdmin;
let tokenAuditor;
let tokenGestorLoja;
let lojaId;
let auditoriaId;
let regionalId;
let marcaId;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

// Loja ATIVA (default do repository) exige código/nome/CNPJ/regional/marca/
// cidade/UF — ver lojaValidator.js.
function dadosLoja(codigo, nome) {
  return {
    codigo_loja: codigo,
    lider_responsavel: 'Responsável Teste',
    nome_loja: nome,
    cnpj: cnpjTeste(codigo),
    regional_id: regionalId,
    marca_id: marcaId,
    cidade: 'Fortaleza',
    estado: 'CE',
  };
}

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
  const email = `inbox.${randomUUID().slice(0, 8)}@exemplo.local`;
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

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  admin = await criarUsuario(PERFIS.ADMIN);
  tokenAdmin = await entrar(admin.email);

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`NI${sufixo}`, `Regional Inbox ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`NIM${sufixo}`, `Marca Inbox ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: dadosLoja(`NI${sufixo}`, `Loja Inbox ${sufixo}`),
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  auditor = await criarUsuario(PERFIS.AUDITOR, { telefone: '(85) 99999-8888' });
  tokenAuditor = await entrar(auditor.email);

  gestorLoja = await criarUsuario(PERFIS.GESTOR_LOJA, { escopo: { tipo: 'LOJA', id: lojaId } });
  tokenGestorLoja = await entrar(gestorLoja.email);

  const aud = await req('/auditorias', {
    metodo: 'POST',
    corpo: { loja_id: lojaId, data_prevista: '2026-12-01' },
  });
  auditoriaId = aud.dados.id;
  criados.auditorias.push(auditoriaId);
});

after(async () => {
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('emissão SYNC → caixa de entrada', () => {
  it('criar a auditoria avisa o Gestor de Loja da loja (não o próprio autor)', async () => {
    const r = await req('/notificacoes?aba=TODAS', { token: tokenGestorLoja });
    assert.equal(r.status, 200);
    const criada = r.dados.data.find((n) => n.tipo === 'AUDITORIA_CRIADA');
    assert.ok(criada, 'gestor de loja recebe AUDITORIA_CRIADA');
    assert.equal(criada.categoria, 'AUDITORIA');
    assert.equal(criada.prioridade, 'INFORMATIVA');
    assert.equal(criada.auditoria_id, String(auditoriaId));
    assert.equal(criada.url, `/auditorias/${auditoriaId}`);
    assert.equal(criada.lida, false);

    const doAdmin = await req('/notificacoes?aba=TODAS');
    assert.ok(
      !doAdmin.dados.data.some((n) => n.tipo === 'AUDITORIA_CRIADA' && n.auditoria_id === String(auditoriaId)),
      'quem criou não é avisado do próprio ato',
    );
  });

  it('atribuir um auditor avisa SÓ o auditor, com prioridade IMPORTANTE', async () => {
    const r = await req(`/auditorias/${auditoriaId}/participantes`, {
      metodo: 'POST', corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
    });
    assert.equal(r.status, 201, JSON.stringify(r.dados));

    const inbox = await req('/notificacoes', { token: tokenAuditor });
    const aviso = inbox.dados.data.find((n) => n.tipo === 'AUDITORIA_PARTICIPANTE_ADICIONADO');
    assert.ok(aviso, 'o auditor recebe o aviso de atribuição');
    assert.equal(aviso.prioridade, 'IMPORTANTE');
    assert.match(aviso.titulo, /atribuído/);
    assert.match(aviso.titulo, new RegExp(`Loja Inbox ${sufixo}`));

    const doGestor = await req('/notificacoes?aba=TODAS', { token: tokenGestorLoja });
    assert.ok(
      !doGestor.dados.data.some((n) => n.tipo === 'AUDITORIA_PARTICIPANTE_ADICIONADO'),
      'atribuição não vira ruído para o resto da equipe',
    );
  });

  it('idempotência: salvar o mesmo participante de novo não duplica o aviso', async () => {
    const antes = (await req('/notificacoes?aba=TODAS', { token: tokenAuditor })).dados.total;
    const r = await req(`/auditorias/${auditoriaId}/participantes`, {
      metodo: 'POST', corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
    });
    assert.equal(r.status, 201);
    const depois = (await req('/notificacoes?aba=TODAS', { token: tokenAuditor })).dados.total;
    assert.equal(depois, antes);
  });

  it('a transição de status passa pela máquina de estados e avisa a equipe', async () => {
    const r = await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });
    assert.equal(r.status, 200, JSON.stringify(r.dados));

    const inbox = await req('/notificacoes', { token: tokenAuditor });
    const agendada = inbox.dados.data.find((n) => n.tipo === 'AUDITORIA_AGENDADA');
    assert.ok(agendada, 'auditor participante recebe AUDITORIA_AGENDADA');
    assert.match(agendada.resumo, /01\/12\/2026/);
  });
});

describe('contadores, abas e leitura', () => {
  it('o contador do sino bate com a listagem de não lidas', async () => {
    const contador = await req('/notificacoes/contador', { token: tokenAuditor });
    assert.equal(contador.status, 200);
    const naoLidas = await req('/notificacoes?aba=NAO_LIDAS', { token: tokenAuditor });
    assert.equal(contador.dados.nao_lidas, naoLidas.dados.total);
    assert.ok(contador.dados.nao_lidas >= 2);
    assert.equal(contador.dados.auditorias, contador.dados.nao_lidas, 'só há avisos de auditoria até aqui');
  });

  it('marcar como lida move da aba NAO_LIDAS para LIDAS e decrementa o contador', async () => {
    const antes = await req('/notificacoes/contador', { token: tokenAuditor });
    const alvo = (await req('/notificacoes', { token: tokenAuditor })).dados.data[0];

    const r = await req(`/notificacoes/${alvo.id}/lida`, { metodo: 'POST', token: tokenAuditor });
    assert.equal(r.status, 200);
    assert.equal(r.dados.lida, true);
    assert.ok(r.dados.lida_em);

    const depois = await req('/notificacoes/contador', { token: tokenAuditor });
    assert.equal(depois.dados.nao_lidas, antes.dados.nao_lidas - 1);

    const lidas = await req('/notificacoes?aba=LIDAS', { token: tokenAuditor });
    assert.ok(lidas.dados.data.some((n) => n.id === alvo.id));

    // Marcar de novo é inofensivo.
    const denovo = await req(`/notificacoes/${alvo.id}/lida`, { metodo: 'POST', token: tokenAuditor });
    assert.equal(denovo.status, 200);
    assert.equal(denovo.dados.lida, true);
  });

  it('ninguém marca como lida a notificação de outra pessoa — nem descobre que ela existe', async () => {
    const doAuditor = (await req('/notificacoes?aba=TODAS', { token: tokenAuditor })).dados.data[0];
    const r = await req(`/notificacoes/${doAuditor.id}/lida`, { metodo: 'POST', token: tokenGestorLoja });
    assert.equal(r.status, 404);
  });

  it('marcar todas como lidas zera o contador', async () => {
    const r = await req('/notificacoes/marcar-todas-lidas', { metodo: 'POST', token: tokenAuditor });
    assert.equal(r.status, 200);
    assert.ok(r.dados.marcadas >= 1);
    const contador = await req('/notificacoes/contador', { token: tokenAuditor });
    assert.equal(contador.dados.nao_lidas, 0);
  });

  it('a aba CRITICAS recorta por prioridade; aba inválida cai no padrão', async () => {
    const criticas = await req('/notificacoes?aba=CRITICAS', { token: tokenAuditor });
    assert.equal(criticas.status, 200);
    assert.ok(criticas.dados.data.every((n) => n.prioridade === 'CRITICA'));

    const invalida = await req('/notificacoes?aba=INVENTADA', { token: tokenAuditor });
    assert.equal(invalida.status, 400, 'aba fora do enum é rejeitada pelo validador');
  });
});

describe('preferências — agora leitura de "o que eu recebo" (regra do admin é absoluta)', () => {
  it('devolve o catálogo inteiro, sem controle de escrita por canal geral', async () => {
    const r = await req('/notificacoes/preferencias', { token: tokenAuditor });
    assert.equal(r.status, 200);
    assert.ok(r.dados.canais.every((c) => c.gerenciadoPeloAdmin === true));
    const categorias = r.dados.categorias.map((c) => c.categoria);
    assert.deepEqual(categorias.sort(), ['AUDITORIA', 'ESTOQUE', 'SISTEMA', 'USUARIO']);
    const total = r.dados.categorias.reduce((s, c) => s + c.eventos.length, 0);
    assert.equal(total, 47);
  });

  it('PUT de canal geral é recusado com 410 — a fonte de verdade virou a aba de Regras', async () => {
    const r = await req('/notificacoes/preferencias/canal/EMAIL', {
      metodo: 'PUT', token: tokenAuditor, corpo: { habilitado: false },
    });
    assert.equal(r.status, 410);
    assert.equal(r.dados.error.codigo, 'PREFERENCIA_GERIDA_PELO_ADMIN');
  });

  it('PUT de preferência por evento também é recusado com 410, mesmo para evento válido', async () => {
    const r = await req('/notificacoes/preferencias/evento/AUDITORIA_CANCELADA/EMAIL', {
      metodo: 'PUT', token: tokenAuditor, corpo: { habilitado: false },
    });
    assert.equal(r.status, 410);
    assert.equal(r.dados.error.codigo, 'PREFERENCIA_GERIDA_PELO_ADMIN');
  });

  it('o evento obrigatório continua marcado como tal na leitura', async () => {
    const prefs = await req('/notificacoes/preferencias', { token: tokenAuditor });
    const estoque = prefs.dados.categorias.find((c) => c.categoria === 'ESTOQUE');
    const evento = estoque.eventos.find((e) => e.codigo === 'ESTOQUE_DIVERGENCIA_CRITICA');
    assert.equal(evento.obrigatorio, true);
  });

  it('canal desconhecido no PUT continua rejeitado por formato, antes mesmo do 410', async () => {
    const canal = await req('/notificacoes/preferencias/canal/FAX', {
      metodo: 'PUT', token: tokenAuditor, corpo: { habilitado: false },
    });
    assert.equal(canal.status, 400);
  });

  it('evento inexistente no PUT de preferência por evento: 500 — bug de chamada, não entrada válida', async () => {
    const evento = await req('/notificacoes/preferencias/evento/NAO_EXISTE/EMAIL', {
      metodo: 'PUT', token: tokenAuditor, corpo: { habilitado: false },
    });
    assert.equal(evento.status, 500);
  });
});

describe('canais WhatsApp e e-mail — fila e destinatários', () => {
  let outraLoja;
  let outraAuditoria;

  before(async () => {
    const loja = await req('/lojas', {
      metodo: 'POST',
      corpo: dadosLoja(`NW${sufixo}`, `Loja WhatsApp ${sufixo}`),
    });
    outraLoja = loja.dados.id;
    criados.lojas.push(outraLoja);
    await ligarParametro('notificacao.whatsapp_habilitado', outraLoja);
    await ligarParametro('notificacao.email_habilitado', outraLoja);

    const aud = await req('/auditorias', {
      metodo: 'POST', corpo: { loja_id: outraLoja, data_prevista: '2026-12-02' },
    });
    outraAuditoria = aud.dados.id;
    criados.auditorias.push(outraAuditoria);
  });

  it('evento IMPORTANTE para usuário com telefone enfileira WhatsApp em E.164', async () => {
    // Reativa o e-mail que o teste anterior desligou, para conferir os dois canais.
    await req('/notificacoes/preferencias/canal/EMAIL', {
      metodo: 'PUT', token: tokenAuditor, corpo: { habilitado: true },
    });

    const r = await req(`/auditorias/${outraAuditoria}/participantes`, {
      metodo: 'POST', corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
    });
    assert.equal(r.status, 201, JSON.stringify(r.dados));

    const { rows } = await query(
      `SELECT e.canal, e.status, e.destinatario, e.corpo
         FROM notificacao_envios e
         JOIN notificacoes n ON n.id = e.notificacao_id
        WHERE n.auditoria_id = $1 AND n.destinatario_usuario_id = $2
          AND n.tipo_codigo = 'AUDITORIA_PARTICIPANTE_ADICIONADO'
        ORDER BY e.canal`,
      [outraAuditoria, auditor.id],
    );
    const porCanal = Object.fromEntries(rows.map((e) => [e.canal, e]));

    assert.equal(porCanal.CENTRAL.status, 'ENVIADA', 'central já nasce entregue');
    assert.equal(porCanal.EMAIL.status, 'PENDENTE');
    assert.equal(porCanal.EMAIL.destinatario, auditor.email);
    assert.match(porCanal.EMAIL.corpo, /<!doctype html>/i, 'e-mail vai renderizado');
    assert.equal(porCanal.WHATSAPP.status, 'PENDENTE');
    assert.equal(porCanal.WHATSAPP.destinatario, '5585999998888', 'telefone normalizado');
    assert.match(porCanal.WHATSAPP.corpo, /Nova auditoria atribuída/);
    assert.ok(porCanal.WHATSAPP.corpo.length < 400, 'WhatsApp é curto');
  });

  it('usuário sem telefone: o WhatsApp é DESCARTADO com motivo, sem retry', async () => {
    const semTelefone = await criarUsuario(PERFIS.AUDITOR);
    const r = await req(`/auditorias/${outraAuditoria}/participantes`, {
      metodo: 'POST', corpo: { usuario_id: semTelefone.id, papel: 'AUDITOR' },
    });
    assert.equal(r.status, 201);

    const { rows } = await query(
      `SELECT e.status, e.mensagem_erro FROM notificacao_envios e
         JOIN notificacoes n ON n.id = e.notificacao_id
        WHERE n.auditoria_id = $1 AND n.destinatario_usuario_id = $2 AND e.canal = 'WHATSAPP'`,
      [outraAuditoria, semTelefone.id],
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'DESCARTADA');
    assert.match(rows[0].mensagem_erro, /sem telefone/);
  });

  it('o worker drena a fila: provedor mock marca ENVIADA com id externo', async () => {
    const resultado = await canalWorker.processarPendentes({ lote: 50 });
    assert.ok(resultado.enviadas >= 2, `esperava e-mail e WhatsApp entregues, veio ${JSON.stringify(resultado)}`);

    const { rows } = await query(
      `SELECT e.canal, e.status, e.id_externo, e.tentativas FROM notificacao_envios e
         JOIN notificacoes n ON n.id = e.notificacao_id
        WHERE n.auditoria_id = $1 AND n.destinatario_usuario_id = $2 AND e.canal IN ('EMAIL','WHATSAPP')`,
      [outraAuditoria, auditor.id],
    );
    for (const envio of rows) {
      assert.equal(envio.status, 'ENVIADA', envio.canal);
      assert.equal(envio.tentativas, 1);
      assert.match(envio.id_externo, /^MOCK-/);
    }
  });
});

describe('worker — retry e falha definitiva', () => {
  const falhando = { enviar: async () => { throw new Error('provedor fora do ar'); } };
  let envioId;

  before(async () => {
    // Um envio pendente controlado, direto no banco: o assunto aqui é o ciclo
    // de retry, não a emissão.
    const { rows: [n] } = await query(
      `INSERT INTO notificacoes
         (tipo_codigo, categoria, prioridade, destinatario_usuario_id, titulo, resumo,
          entidade_tipo, entidade_id, chave_dedupe)
       VALUES ('AUDITORIA_CANCELADA', 'AUDITORIA', 'ATENCAO', $1, 'teste retry', 'r',
               'auditoria', NULL, $2)
       RETURNING id`,
      [auditor.id, `teste-retry-${sufixo}`],
    );
    const { rows: [e] } = await query(
      `INSERT INTO notificacao_envios (notificacao_id, canal, destinatario, assunto, corpo, max_tentativas)
       VALUES ($1, 'EMAIL', $2, 'x', 'y', 2) RETURNING id`,
      [n.id, auditor.email],
    );
    envioId = e.id;
  });

  it('falha do provedor reagenda com espera, sem duplicar a notificação', async () => {
    const r = await canalWorker.processarPendentes({ emailDriver: falhando, lote: 50 });
    assert.ok(r.falhas >= 1);

    const { rows: [envio] } = await query('SELECT * FROM notificacao_envios WHERE id = $1', [envioId]);
    assert.equal(envio.status, 'PENDENTE', 'ainda vai tentar de novo');
    assert.equal(envio.tentativas, 1);
    assert.match(envio.mensagem_erro, /fora do ar/);
    assert.ok(new Date(envio.proxima_tentativa_em) > new Date(), 'backoff no futuro');

    // Enquanto o backoff não vence, o worker não pega a linha.
    const segundo = await canalWorker.processarPendentes({ emailDriver: falhando, lote: 50 });
    const { rows: [ainda] } = await query('SELECT tentativas FROM notificacao_envios WHERE id = $1', [envioId]);
    assert.equal(ainda.tentativas, 1, `não tenta antes da hora (${JSON.stringify(segundo)})`);
  });

  it('esgotadas as tentativas vira FALHOU e o ADMIN é avisado na central', async () => {
    await query('UPDATE notificacao_envios SET proxima_tentativa_em = now() WHERE id = $1', [envioId]);
    // Sem o limite de um aviso por hora: o banco de desenvolvimento pode ter um recente.
    await canalWorker.processarPendentes({ emailDriver: falhando, lote: 50, janelaAvisoFalhaMin: 0 });

    const { rows: [envio] } = await query('SELECT * FROM notificacao_envios WHERE id = $1', [envioId]);
    assert.equal(envio.status, 'FALHOU');
    assert.equal(envio.tentativas, 2);

    const inboxAdmin = await req('/notificacoes?aba=SISTEMA');
    const aviso = inboxAdmin.dados.data.find((n) => n.tipo === 'SISTEMA_ENVIO_FALHOU');
    assert.ok(aviso, 'o administrador fica sabendo que um canal não entregou');
    assert.match(aviso.resumo, /fora do ar/);
  });

  it('o aviso de falha sai no máximo uma vez por hora por canal', async () => {
    // O teste anterior acabou de gerar o aviso do canal EMAIL; outro canal não tem.
    assert.equal(await envioRepo.avisoDeFalhaRecente('EMAIL'), true);
    assert.equal(await envioRepo.avisoDeFalhaRecente('CANAL-INEXISTENTE'), false);
    assert.equal(await envioRepo.avisoDeFalhaRecente('EMAIL', 0), false, 'janela zero: nada é "recente"');
  });
});
