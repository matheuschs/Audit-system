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
 * Eventos de notificação dos workflows novos: reagendamento, pausa/retomada
 * de contagem, setores e reabertura (evento_id distinto por
 * ocorrência). Cada `describe` sobe a auditoria até o status mínimo
 * necessário para o próprio evento, sem repetir o encerramento completo
 * (esse fica em `notificacaoRegras.test.js` e nos testes de aprovação/
 * encerramento já existentes).
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let admin;
let tokenAdmin;
let lojaId;
let regionalId;
let marcaId;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

async function req(caminho, { metodo = 'GET', corpo, form, token } = {}) {
  const headers = { Accept: 'application/json', Authorization: `Bearer ${token ?? tokenAdmin}` };
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo, headers, body: form ?? (corpo ? JSON.stringify(corpo) : undefined),
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil, { escopo = {} } = {}) {
  const email = `wf.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Usuário ${perfil} ${sufixo}`, email, await hashSenha(SENHA)],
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

/** Uma loja nova por chamada: RN-XX permite só uma auditoria aberta por vez
 * na mesma loja, e vários testes deste arquivo precisam de auditorias
 * abertas em paralelo (ou sequenciais sem se atrapalhar). */
async function criarLoja() {
  const codigo = `WF${randomUUID().slice(0, 8)}`;
  // Loja ATIVA (default do repository) exige código/nome/CNPJ/regional/
  // marca/cidade/UF — ver lojaValidator.js.
  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: codigo, nome_loja: `Loja ${codigo}`,
      lider_responsavel: 'Responsável Teste',
      cnpj: cnpjTeste(codigo), regional_id: regionalId, marca_id: marcaId,
      cidade: 'Fortaleza', estado: 'CE',
    },
  });
  criados.lojas.push(loja.dados.id);
  return loja.dados.id;
}

/** Cria uma auditoria e a leva até EM_CONTAGEM com um produto simples.
 * `estoque` "5" (padrão) nasce divergente, já que nada é bipado — bom para
 * testar setores/pausa/justificativa. Com `contarTudo`, o teste bipa o saldo
 * inteiro e o item nasce CONFORME, sem exigir tratativa nenhuma — bom para
 * testar o fluxo até FINALIZADA.
 * `semRecontagemAutomatica` desliga contagem.recontagem_automatica ANTES de
 * iniciar (RN-06: o parâmetro é congelado no início da auditoria — mudar
 * depois de EM_CONTAGEM não teria efeito nenhum sobre ela). */
async function auditoriaEmContagem(dataPrevista = '2026-12-20', {
  estoque = '5', semRecontagemAutomatica = false, contarTudo = false,
} = {}) {
  const codigoProduto = `WF${randomUUID().slice(0, 6)}`;
  await req('/produtos', { metodo: 'POST', corpo: { codigo_produto: codigoProduto, descricao: 'Produto workflow', loja_id: lojaId } });

  const idLoja = await criarLoja();

  if (semRecontagemAutomatica) {
    const r = await req(`/configuracoes/contagem.recontagem_automatica`, {
      metodo: 'PUT', corpo: { valor: false, escopo_tipo: 'LOJA', escopo_id: idLoja },
    });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
  }

  const aud = await req('/auditorias', {
    metodo: 'POST', corpo: { loja_id: idLoja, data_prevista: dataPrevista, descricao: 'Workflow' },
  });
  const auditoriaId = aud.dados.id;
  criados.auditorias.push(auditoriaId);

  // O guard RASCUNHO->AGENDADA exige um AUDITOR participante ativo.
  const auditor = await criarUsuario(PERFIS.AUDITOR);
  await req(`/auditorias/${auditoriaId}/participantes`, {
    metodo: 'POST', corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
  });

  await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });

  const linhas = [`Codigo;Descricao;Estoque;Custo`, `${codigoProduto};Produto workflow;${estoque};10,00`];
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
  await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });

  // Só depois de EM_CONTAGEM o progresso por área é consultável.
  const progresso = await req(`/auditorias/${auditoriaId}/contagem/areas`);
  const areaId = progresso.dados.areas[0].id;

  // `contarTudo`: bipa exatamente o saldo importado, e o item nasce CONFORME.
  // Substitui o antigo "saldo 0": desde b28d442 a importação ignora SKU com
  // quantidade <= 0, o saldo ficava vazio e a auditoria nem iniciava.
  if (contarTudo) {
    const painel = await req(`/auditorias/${auditoriaId}/contagem`);
    const lote = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST',
      corpo: {
        contagem_id: painel.dados.contagem.id,
        area_id: areaId,
        scans: [{
          client_uuid: randomUUID(), codigo_lido: codigoProduto, quantidade: Number(estoque),
          tipo_entrada: 'SCANNER', lido_em: new Date().toISOString(),
        }],
      },
    });
    assert.equal(lote.dados.aceitos.length, 1, JSON.stringify(lote.dados));
  }

  return { auditoriaId, areaId, lojaId: idLoja };
}

async function notificacoesDe(auditoriaId, tipoCodigo) {
  const { rows } = await query(
    `SELECT id, destinatario_usuario_id, evento_id FROM notificacoes
      WHERE auditoria_id = $1 AND tipo_codigo = $2`,
    [auditoriaId, tipoCodigo],
  );
  return rows;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((resolve) => servidor.once('listening', resolve));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  admin = await criarUsuario(PERFIS.ADMIN);
  tokenAdmin = await entrar(admin.email);

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`WF${sufixo}`, `Regional Workflow ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`WFM${sufixo}`, `Marca Workflow ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  lojaId = await criarLoja();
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

describe('AUDITORIA_REAGENDADA', () => {
  it('muda a data de uma auditoria AGENDADA gera o evento; em RASCUNHO não gera', async () => {
    const aud = await req('/auditorias', {
      metodo: 'POST', corpo: { loja_id: lojaId, data_prevista: '2026-12-01' },
    });
    const auditoriaId = aud.dados.id;
    criados.auditorias.push(auditoriaId);

    // Ainda RASCUNHO: editar a data é só o formulário sendo preenchido.
    await req(`/auditorias/${auditoriaId}`, { metodo: 'PUT', corpo: { data_prevista: '2026-12-05' } });
    assert.equal((await notificacoesDe(auditoriaId, 'AUDITORIA_REAGENDADA')).length, 0);

    // Guard RASCUNHO->AGENDADA exige um AUDITOR participante ativo.
    const auditor = await criarUsuario(PERFIS.AUDITOR);
    await req(`/auditorias/${auditoriaId}/participantes`, {
      metodo: 'POST', corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
    });
    await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });

    await req(`/auditorias/${auditoriaId}`, { metodo: 'PUT', corpo: { data_prevista: '2026-12-10' } });
    const eventos = await notificacoesDe(auditoriaId, 'AUDITORIA_REAGENDADA');
    assert.equal(eventos.length >= 1, true, 'AGENDADA + data mudou = reagendamento');
  });
});

describe('AUDITORIA_CONTAGEM_PAUSADA / _RETOMADA', () => {
  it('pausar e retomar geram eventos distintos', async () => {
    const { auditoriaId } = await auditoriaEmContagem();

    await req(`/auditorias/${auditoriaId}/contagem/pausar`, { metodo: 'POST' });
    assert.equal((await notificacoesDe(auditoriaId, 'AUDITORIA_CONTAGEM_PAUSADA')).length, 1);

    await req(`/auditorias/${auditoriaId}/contagem/retomar`, { metodo: 'POST' });
    assert.equal((await notificacoesDe(auditoriaId, 'AUDITORIA_CONTAGEM_RETOMADA')).length, 1);
  });
});

describe('setores: iniciado / concluído / todos concluídos', () => {
  it('inicia e conclui o único setor da auditoria (sem áreas customizadas = GERAL)', async () => {
    const { auditoriaId, areaId } = await auditoriaEmContagem();

    const iniciar = await req(`/auditorias/${auditoriaId}/areas/${areaId}/iniciar`, { metodo: 'POST' });
    assert.equal(iniciar.status, 200, JSON.stringify(iniciar.dados));
    assert.equal((await notificacoesDe(auditoriaId, 'AUDITORIA_SETOR_INICIADO')).length, 1);

    const concluir = await req(`/auditorias/${auditoriaId}/areas/${areaId}/concluir`, { metodo: 'POST' });
    assert.equal(concluir.status, 200, JSON.stringify(concluir.dados));
    assert.equal((await notificacoesDe(auditoriaId, 'AUDITORIA_SETOR_CONCLUIDO')).length, 1);

    // Só existe UMA área (GERAL) nesta auditoria simples — concluí-la já
    // esgota a lista, então "todos os setores concluídos" também dispara.
    assert.equal((await notificacoesDe(auditoriaId, 'AUDITORIA_SETORES_CONCLUIDOS')).length, 1);
  });

  it('o conteúdo do setor concluído nunca cita número de divergência (RN-07)', async () => {
    const { auditoriaId, areaId } = await auditoriaEmContagem();
    await req(`/auditorias/${auditoriaId}/areas/${areaId}/iniciar`, { metodo: 'POST' });
    await req(`/auditorias/${auditoriaId}/areas/${areaId}/concluir`, { metodo: 'POST' });

    const { rows } = await query(
      `SELECT titulo, resumo FROM notificacoes
        WHERE auditoria_id = $1 AND tipo_codigo = 'AUDITORIA_SETOR_CONCLUIDO'`,
      [auditoriaId],
    );
    for (const n of rows) {
      assert.doesNotMatch(`${n.titulo} ${n.resumo}`, /divergen|R\$|\d+%/i);
    }
  });
});

// Eventos de justificativa: saíram do sistema em 18/11/2026 (RN-57).

describe('reabertura: FINALIZADA -> REABERTA -> FINALIZADA gera evento_id distintos', () => {
  it('cada finalização e cada reabertura têm evento_id próprio e distinto (seção 29)', async () => {
    // Saldo de 5 unidades, todas bipadas: o item nasce CONFORME (contado =
    // teórico), então a auditoria finaliza sem divergência nenhuma — o que este teste testa é a idempotência do evento_id em
    // reabertura, não a tratativa em si.
    const { auditoriaId } = await auditoriaEmContagem('2026-12-22', { estoque: '5', contarTudo: true });

    await req(`/auditorias/${auditoriaId}/finalizar-contagem`, {
      metodo: 'POST', corpo: { scans_pendentes_no_dispositivo: 0 },
    });
    await req(`/auditorias/${auditoriaId}/analisar`, { metodo: 'POST' });
    // 18/11/2026: sem aprovação — finaliza direto.
    const primeira = await req(`/auditorias/${auditoriaId}/finalizar`, { metodo: 'POST', corpo: {} });
    assert.equal(primeira.status, 200, JSON.stringify(primeira.dados));
    assert.equal(primeira.dados.status, 'FINALIZADA');

    const [finalizadaA] = await notificacoesDe(auditoriaId, 'AUDITORIA_FINALIZADA');
    assert.ok(finalizadaA?.evento_id, 'primeira finalização tem evento_id');

    const reabrir = await req(`/auditorias/${auditoriaId}/reabrir`, {
      metodo: 'POST',
      corpo: { motivo: 'Reabertura de teste com motivo suficientemente longo para passar na validação.' },
    });
    assert.equal(reabrir.status, 200, JSON.stringify(reabrir.dados));

    const [reaberta] = await notificacoesDe(auditoriaId, 'AUDITORIA_REABERTA');
    assert.ok(reaberta?.evento_id, 'reabertura tem evento_id');
    assert.notEqual(reaberta.evento_id, finalizadaA.evento_id, 'reabertura é uma ocorrência distinta');

    // Fecha de novo, direto.
    const segunda = await req(`/auditorias/${auditoriaId}/finalizar`, { metodo: 'POST', corpo: {} });
    assert.equal(segunda.status, 200, JSON.stringify(segunda.dados));

    // AUDITORIA_FINALIZADA vai para vários destinatários (GESTOR, AUDITOR,
    // gestores da loja, diretoria) — múltiplas LINHAS por finalização é
    // esperado. O que prova a seção 29 é o número de OCORRÊNCIAS distintas
    // (evento_id), não o número de linhas.
    const finalizacoes = await notificacoesDe(auditoriaId, 'AUDITORIA_FINALIZADA');
    assert.ok(finalizacoes.length >= 2, 'ao menos uma notificação por finalização');
    const eventoIds = new Set(finalizacoes.map((n) => n.evento_id));
    assert.equal(eventoIds.size, 2, 'as duas finalizações são ocorrências (evento_id) diferentes');
  });
});
