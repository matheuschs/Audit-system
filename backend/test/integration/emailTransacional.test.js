import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import canalWorker from '../../src/services/notificacao/canalWorker.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * E-mail transacional ponta a ponta no banco: o evento de negócio acontece,
 * a regra decide, o envio entra no outbox já com HTML + texto, e o SMTP fora
 * do ar não desfaz nada. Nenhum e-mail real sai: o worker recebe um driver
 * falso (e `test/setup.js` força EMAIL_DRIVER=mock).
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let tokenAdmin;
let lojaId;
let auditoriaId;
let auditor;
let regionalId;
let marcaId;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

async function req(caminho, { metodo = 'GET', corpo } = {}) {
  const headers = { Accept: 'application/json', Authorization: `Bearer ${tokenAdmin}` };
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil, nome) {
  const email = `email.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [nome, email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil],
  );
  return { id: rows[0].id, email };
}

async function enviosEmail(usuarioId) {
  const { rows } = await query(
    `SELECT e.* FROM notificacao_envios e
       JOIN notificacoes n ON n.id = e.notificacao_id
      WHERE n.auditoria_id = $1 AND n.destinatario_usuario_id = $2 AND e.canal = 'EMAIL'
        AND n.tipo_codigo = 'AUDITORIA_PARTICIPANTE_ADICIONADO'
      ORDER BY e.id`,
    [auditoriaId, usuarioId],
  );
  return rows;
}

// O padrão de produção não manda e-mail de atribuição; este teste exercita o canal de e-mail
// nesse evento, então liga as regras dele e restaura o estado original ao terminar.
let regrasAtribuicaoOriginais = [];

before(async () => {
  const { rows } = await query(
    `SELECT id, canal_email FROM notificacao_regras WHERE tipo_codigo = 'AUDITORIA_PARTICIPANTE_ADICIONADO'`,
  );
  regrasAtribuicaoOriginais = rows;
  await query(
    `UPDATE notificacao_regras SET canal_email = TRUE WHERE tipo_codigo = 'AUDITORIA_PARTICIPANTE_ADICIONADO'`,
  );
  const { rowCount } = await query(
    `SELECT 1 FROM notificacao_regras
      WHERE tipo_codigo = 'AUDITORIA_PARTICIPANTE_ADICIONADO' AND alvo_tipo = 'RELACAO'`,
  );
  if (!rowCount) {
    const { rows: [nova] } = await query(
      `INSERT INTO notificacao_regras (tipo_codigo, alvo_tipo, alvo_valor, canal_email)
       VALUES ('AUDITORIA_PARTICIPANTE_ADICIONADO', 'RELACAO', 'participanteUsuarioId', TRUE) RETURNING id`,
    );
    regrasAtribuicaoOriginais.push({ id: nova.id, remover: true });
  }
  servidor = criarApp().listen(0);
  await new Promise((resolve) => servidor.once('listening', resolve));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN, `Admin ${sufixo}`);
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: admin.email, senha: SENHA }),
  });
  tokenAdmin = (await login.json()).access_token;

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`EM${sufixo}`, `Regional Email ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`EMM${sufixo}`, `Marca Email ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `EM${sufixo}`, nome_loja: `Loja Email ${sufixo}`,
      lider_responsavel: 'Responsável Teste',
      cnpj: cnpjTeste(sufixo), regional_id: regionalId, marca_id: marcaId,
      cidade: 'Fortaleza', estado: 'CE',
    },
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  // Kill switch operacional da empresa para esta loja.
  const ligar = await req('/configuracoes/notificacao.email_habilitado', {
    metodo: 'PUT', corpo: { valor: true, escopo_tipo: 'LOJA', escopo_id: lojaId },
  });
  assert.equal(ligar.status, 200, JSON.stringify(ligar.dados));

  const aud = await req('/auditorias', {
    metodo: 'POST', corpo: { loja_id: lojaId, data_prevista: '2026-12-20', descricao: 'E-mail' },
  });
  auditoriaId = aud.dados.id;
  criados.auditorias.push(auditoriaId);

  auditor = await criarUsuario(PERFIS.AUDITOR, `Paulo Auditor ${sufixo}`);
});

after(async () => {
  for (const r of regrasAtribuicaoOriginais) {
    if (r.remover) await query('DELETE FROM notificacao_regras WHERE id = $1', [r.id]);
    else await query('UPDATE notificacao_regras SET canal_email = $2 WHERE id = $1', [r.id, r.canal_email]);
  }
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('e-mail transacional — auditor atribuído', () => {
  let envioId;

  it('atribuir o auditor registra o e-mail no outbox, sem enviar nada', async () => {
    const r = await req(`/auditorias/${auditoriaId}/participantes`, {
      metodo: 'POST', corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
    });
    assert.equal(r.status, 201, JSON.stringify(r.dados));

    const envios = await enviosEmail(auditor.id);
    assert.equal(envios.length, 1, 'um e-mail para o auditor atribuído');

    const [envio] = envios;
    envioId = envio.id;
    assert.equal(envio.status, 'PENDENTE', 'a ação de negócio não esperou o SMTP');
    assert.equal(envio.destinatario, auditor.email);
    assert.match(envio.assunto, /^Nova auditoria atribuída a você — .+ \| Loja Email /);
    assert.ok(envio.corpo.startsWith('<!doctype html>'));
    assert.ok(envio.corpo.includes(`Olá, Paulo Auditor ${sufixo}.`));
    assert.ok(envio.corpo_texto?.includes(`Olá, Paulo Auditor ${sufixo}.`), 'parte texto gravada');
    assert.ok(envio.corpo_texto.includes(`/auditorias/${auditoriaId}`), 'deep link no texto');
    assert.ok(!/undefined|null/.test(envio.corpo_texto));
  });

  it('atribuir de novo não duplica o e-mail (idempotência)', async () => {
    await req(`/auditorias/${auditoriaId}/participantes`, {
      metodo: 'POST', corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
    });
    const envios = await enviosEmail(auditor.id);
    assert.equal(envios.length, 1);
  });

  it('SMTP fora do ar: o envio fica em retry e a auditoria segue intacta', async () => {
    const fora = {
      enviar: async () => { throw Object.assign(new Error('smtp indisponível'), { permanente: false }); },
    };
    await canalWorker.processarPendentes({ emailDriver: fora, lote: 100 });

    const { rows: [envio] } = await query('SELECT * FROM notificacao_envios WHERE id = $1', [envioId]);
    assert.equal(envio.status, 'PENDENTE');
    assert.equal(envio.tentativas, 1);
    assert.ok(envio.proxima_tentativa_em, 'próxima tentativa agendada');

    const { rows: [aud] } = await query('SELECT status FROM auditorias WHERE id = $1', [auditoriaId]);
    assert.equal(aud.status, 'RASCUNHO', 'o fato de negócio permaneceu');
  });

  it('o worker entrega HTML e texto ao driver quando o SMTP volta', async () => {
    await query('UPDATE notificacao_envios SET proxima_tentativa_em = now() WHERE id = $1', [envioId]);

    const recebidos = [];
    const driver = {
      enviar: async (m) => { recebidos.push(m); return { id_externo: '<msg-1@teste>' }; },
    };
    await canalWorker.processarPendentes({ emailDriver: driver, lote: 100 });

    const meu = recebidos.find((m) => m.destinatario === auditor.email);
    assert.ok(meu, 'o driver recebeu o e-mail do auditor');
    assert.ok(meu.corpo.startsWith('<!doctype html>'));
    assert.ok(meu.texto.includes('Olá,'), 'texto alternativo enviado junto do HTML');

    const { rows: [envio] } = await query('SELECT status, id_externo FROM notificacao_envios WHERE id = $1', [envioId]);
    assert.equal(envio.status, 'ENVIADA');
    assert.equal(envio.id_externo, '<msg-1@teste>');
  });

  it('erro permanente (e-mail inexistente) falha na hora, sem 5 tentativas', async () => {
    const outro = await criarUsuario(PERFIS.AUDITOR, `Outro ${sufixo}`);
    await req(`/auditorias/${auditoriaId}/participantes`, {
      metodo: 'POST', corpo: { usuario_id: outro.id, papel: 'AUDITOR' },
    });
    const rejeita = {
      enviar: async () => { throw Object.assign(new Error('550 user unknown'), { permanente: true }); },
    };
    await canalWorker.processarPendentes({ emailDriver: rejeita, lote: 100 });

    const [envio] = await enviosEmail(outro.id);
    assert.equal(envio.status, 'FALHOU');
    assert.equal(envio.tentativas, 1);
    assert.equal(envio.motivo_codigo, 'ERRO_PERMANENTE');
  });
});
