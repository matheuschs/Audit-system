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
 * Eventos POLLED do motor de notificações: o gatilho AGENDADA_VENCIDA de ponta
 * a ponta — detecção, caixa de entrada, parâmetro por loja, fila, entrega via
 * driver mock e idempotência por janela — mais a autorização de quem pode
 * forçar um ciclo manual.
 *
 * O que mudou em relação à Fase 8 e este teste crava: a CENTRAL sempre recebe.
 * O parâmetro da loja decide se sai e-mail/push/WhatsApp, não se o aviso
 * existe. Um gestor sem e-mail configurado para a loja ainda vê o sino acender.
 *
 * Os outros três gatilhos (CONTAGEM_PARADA, APROVACAO_PENDENTE,
 * JUSTIFICATIVA_PENDENTE) reaproveitam a mesma consulta genérica
 * (`notificacaoRepo.listarParadasEmStatus`) só trocando o status — a query em
 * si está coberta pelo teste isolado do repositório no fim.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let tokenAdmin;
let tokenAuditor;
let lojaId;
let auditoriaId;
let regionalId;
let marcaId;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

// Loja ATIVA (default do repository) exige código/nome/CNPJ/regional/marca/
// cidade/UF — ver lojaValidator.js. Helper central reaproveitado por todos os
// pontos deste arquivo que criam loja via API.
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
    method: metodo,
    headers,
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil) {
  const email = `notif.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Usuário ${perfil}`, email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil],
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

function dataPassada(dias) {
  const d = new Date(Date.now() - dias * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** Só as linhas do gatilho em teste — a auditoria também gera avisos SYNC ao ser criada/agendada. */
async function envios(idAuditoria, tipo = 'AUDITORIA_AGENDADA_VENCIDA') {
  const historico = await req(`/auditorias/${idAuditoria}/notificacoes`);
  assert.equal(historico.status, 200);
  return historico.dados.data.filter((n) => n.tipo === tipo);
}

// O padrão de produção só manda e-mail para resultados; estes testes exercitam o
// canal de e-mail no gatilho de auditoria atrasada, então ligam essa regra e a restauram.
const REGRA_ATRASADA = `tipo_codigo = 'AUDITORIA_AGENDADA_VENCIDA'
  AND alvo_tipo = 'PARTICIPANTE' AND alvo_valor = 'GESTOR'`;
let emailAtrasadaOriginal;

before(async () => {
  const { rows: [regra] } = await query(`SELECT canal_email FROM notificacao_regras WHERE ${REGRA_ATRASADA}`);
  emailAtrasadaOriginal = regra?.canal_email;
  await query(`UPDATE notificacao_regras SET canal_email = TRUE WHERE ${REGRA_ATRASADA}`);
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  tokenAdmin = await entrar(admin.email);

  const auditor = await criarUsuario(PERFIS.AUDITOR);
  tokenAuditor = await entrar(auditor.email);

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`NT${sufixo}`, `Regional Notificação ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`NTM${sufixo}`, `Marca Notificação ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: dadosLoja(`NT${sufixo}`, `Loja Notificação ${sufixo}`),
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  // "Parâmetro da loja desligado" explícito: o padrão GLOBAL é `false`, mas o
  // banco de desenvolvimento pode estar com o e-mail ligado no global — e o
  // teste não pode depender do que alguém configurou na tela.
  const desligar = await req('/configuracoes/notificacao.email_habilitado', {
    metodo: 'PUT',
    corpo: { valor: false, escopo_tipo: 'LOJA', escopo_id: lojaId },
  });
  assert.equal(desligar.status, 200, JSON.stringify(desligar.dados));

  // AGENDADA com data prevista há 3 dias — sempre "vencida" para qualquer
  // limiar razoável (padrão é 1 dia).
  const aud = await req('/auditorias', {
    metodo: 'POST',
    corpo: { loja_id: lojaId, data_prevista: dataPassada(3) },
  });
  auditoriaId = aud.dados.id;
  criados.auditorias.push(auditoriaId);

  await req(`/auditorias/${auditoriaId}/participantes`, {
    metodo: 'POST',
    corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
  });
  await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });
});

after(async () => {
  if (emailAtrasadaOriginal !== undefined) {
    await query(`UPDATE notificacao_regras SET canal_email = $1 WHERE ${REGRA_ATRASADA}`, [emailAtrasadaOriginal]);
  }
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('autorização', () => {
  it('AUDITOR não pode forçar um ciclo manual', async () => {
    const r = await req('/notificacoes/verificar', { metodo: 'POST', token: tokenAuditor });
    assert.equal(r.status, 403);
  });
});

describe('gatilho AGENDADA_VENCIDA', () => {
  it('com o parâmetro da loja desligado (padrão), avisa na central mas não enfileira e-mail', async () => {
    const r = await req('/notificacoes/verificar', { metodo: 'POST' });
    assert.equal(r.status, 200);
    assert.ok(r.dados.deteccao.criadas >= 1, 'o gestor da auditoria recebe na central');

    const linhas = await envios(auditoriaId);
    const canais = linhas.map((n) => n.canal);
    assert.ok(canais.includes('CENTRAL'), 'a central sempre recebe');
    assert.ok(!canais.includes('EMAIL'), 'sem parâmetro da loja, nada de e-mail');
  });

  it('ligar o parâmetro da loja não reenvia o aviso já dado: a janela de repetição segura', async () => {
    const ligar = await req('/configuracoes/notificacao.email_habilitado', {
      metodo: 'PUT',
      corpo: { valor: true, escopo_tipo: 'LOJA', escopo_id: lojaId },
    });
    assert.equal(ligar.status, 200, JSON.stringify(ligar.dados));

    const r = await req('/notificacoes/verificar', { metodo: 'POST' });
    assert.equal(r.status, 200);

    // Mesmo destinatário, mesma auditoria, mesma janela → mesma chave → ignorado.
    // É exatamente o cooldown da Fase 8, agora como constraint em vez de SELECT.
    const linhas = await envios(auditoriaId);
    assert.equal(linhas.filter((n) => n.canal === 'CENTRAL').length, 1, 'uma notificação só');
  });

  it('numa auditoria nova com o parâmetro ligado, o e-mail é enfileirado e entregue pelo mock', async () => {
    const loja = await req('/lojas', {
      metodo: 'POST',
      corpo: dadosLoja(`NTE${sufixo}`, `Loja Notificação E-mail ${sufixo}`),
    });
    criados.lojas.push(loja.dados.id);

    const ligar = await req('/configuracoes/notificacao.email_habilitado', {
      metodo: 'PUT',
      corpo: { valor: true, escopo_tipo: 'LOJA', escopo_id: loja.dados.id },
    });
    assert.equal(ligar.status, 200);

    const aud = await req('/auditorias', {
      metodo: 'POST', corpo: { loja_id: loja.dados.id, data_prevista: dataPassada(3) },
    });
    criados.auditorias.push(aud.dados.id);

    const auditor = await criarUsuario(PERFIS.AUDITOR);
    await req(`/auditorias/${aud.dados.id}/participantes`, {
      metodo: 'POST', corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
    });
    const agendada = await req(`/auditorias/${aud.dados.id}/agendar`, { metodo: 'POST' });
    assert.equal(agendada.status, 200, JSON.stringify(agendada.dados));

    const r = await req('/notificacoes/verificar', { metodo: 'POST' });
    assert.equal(r.status, 200);
    assert.ok(r.dados.entrega.enviadas >= 1, 'o worker drenou a fila no mesmo ciclo');

    const linhas = await envios(aud.dados.id);
    const email = linhas.find((n) => n.canal === 'EMAIL');
    assert.ok(email, 'há uma entrega por e-mail');
    assert.equal(email.status, 'ENVIADA');
    assert.equal(email.tentativas, 1);
    assert.match(email.id_externo, /^MOCK-/, 'o mock devolve id rastreável');
  });
});

describe('canal PUSH', () => {
  let contador = 0;

  // Uma loja NOVA por chamada, de propósito: só existe uma auditoria aberta
  // por loja de cada vez, e a criada aqui fica AGENDADA até o fim do teste.
  async function criarAuditoriaVencida() {
    contador += 1;
    const loja = await req('/lojas', {
      metodo: 'POST',
      corpo: dadosLoja(`NTP${sufixo}${contador}`, `Loja Notificação Push ${sufixo}-${contador}`),
    });
    criados.lojas.push(loja.dados.id);

    for (const chave of ['notificacao.email_habilitado', 'notificacao.push_habilitado']) {
      const ligar = await req(`/configuracoes/${chave}`, {
        metodo: 'PUT',
        corpo: { valor: true, escopo_tipo: 'LOJA', escopo_id: loja.dados.id },
      });
      assert.equal(ligar.status, 200, JSON.stringify(ligar.dados));
    }

    const r = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: loja.dados.id, data_prevista: dataPassada(3) },
    });
    criados.auditorias.push(r.dados.id);

    const auditor = await criarUsuario(PERFIS.AUDITOR);
    await req(`/auditorias/${r.dados.id}/participantes`, {
      metodo: 'POST', corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
    });

    const agendada = await req(`/auditorias/${r.dados.id}/agendar`, { metodo: 'POST' });
    assert.equal(agendada.status, 200, JSON.stringify(agendada.dados));
    return r.dados.id;
  }

  /** Push exige VAPID no ambiente; o teste finge que existe para exercitar o canal. */
  async function comPushSimulado(enviarParaUsuario, fn) {
    const { default: pushService } = await import('../../src/services/push/pushService.js');
    const originais = { habilitado: pushService.habilitado, enviar: pushService.enviarParaUsuario };
    pushService.habilitado = () => true;
    pushService.enviarParaUsuario = enviarParaUsuario;
    try {
      await fn();
    } finally {
      pushService.habilitado = originais.habilitado;
      pushService.enviarParaUsuario = originais.enviar;
    }
  }

  it('envia por push além do e-mail quando o parâmetro da loja está ligado', async () => {
    // Só as chamadas do gatilho em teste: montar a auditoria (atribuir o
    // auditor) já dispara avisos SYNC que também saem por push nesta loja.
    let chamadas = 0;
    await comPushSimulado(async (usuarioId, mensagem) => {
      assert.ok(mensagem.titulo && mensagem.corpo && mensagem.url, 'push precisa de título, corpo e url');
      if (/atrasada/i.test(mensagem.titulo)) chamadas += 1;
      return { totalInscricoes: 1, enviadas: 1 };
    }, async () => {
      const novaId = await criarAuditoriaVencida();

      const r = await req('/notificacoes/verificar', { metodo: 'POST' });
      assert.equal(r.status, 200);
      assert.equal(chamadas, 1, 'só esta auditoria é candidata nesta loja isolada');

      const canais = (await envios(novaId)).map((n) => n.canal).sort();
      assert.deepEqual(canais, ['CENTRAL', 'EMAIL', 'PUSH']);
    });
  });

  it('sem inscrição nenhuma, o envio push é DESCARTADO — não falha, não tenta de novo', async () => {
    await comPushSimulado(async () => ({ totalInscricoes: 0, enviadas: 0 }), async () => {
      const novaId = await criarAuditoriaVencida();

      const r = await req('/notificacoes/verificar', { metodo: 'POST' });
      assert.equal(r.status, 200);
      assert.equal(r.dados.entrega.falhas, 0);

      const push = (await envios(novaId)).find((n) => n.canal === 'PUSH');
      assert.ok(push, 'a intenção de entrega fica registrada');
      assert.equal(push.status, 'DESCARTADA');
      assert.match(push.mensagem_erro, /inscrição/);
    });
  });
});

describe('detecção por status parado (repositório)', () => {
  it('lista auditoria travada em AGUARDANDO_APROVACAO há mais dias que o limiar', async () => {
    const { default: notificacaoRepo } = await import('../../src/repositories/notificacao.repository.js');

    await query(
      `UPDATE auditorias SET status = 'AGUARDANDO_APROVACAO' WHERE id = $1`,
      [auditoriaId],
    );
    await query(
      `INSERT INTO auditoria_status_historico (auditoria_id, status_anterior, status_novo, created_at)
       VALUES ($1, 'EM_ANALISE', 'AGUARDANDO_APROVACAO', now() - interval '5 days')`,
      [auditoriaId],
    );

    const semLimiar = await notificacaoRepo.listarParadasEmStatus('AGUARDANDO_APROVACAO', 2);
    assert.ok(
      semLimiar.some((a) => String(a.id) === String(auditoriaId)),
      'auditoria parada há 5 dias deve aparecer com limiar de 2',
    );

    const comLimiarAlto = await notificacaoRepo.listarParadasEmStatus('AGUARDANDO_APROVACAO', 30);
    assert.ok(
      !comLimiarAlto.some((a) => String(a.id) === String(auditoriaId)),
      'não deve aparecer com limiar maior que o tempo parado',
    );
  });
});
