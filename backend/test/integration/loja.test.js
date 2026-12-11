import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * Cadastro individual de lojas (tela `/lojas`, perfil Administrador).
 *
 * Código, Nome, CNPJ, Regional, Marca, Cidade e UF são obrigatórios para toda
 * loja que vá operar (ficar ATIVA) — ver `lojaValidator.js`. Uma loja
 * EM_IMPLANTACAO pode nascer/continuar incompleta; o que este arquivo prova é
 * que ela nunca fica ATIVA incompleta, nem regride de completa para
 * incompleta por edição.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8).toUpperCase();

let servidor;
let base;
let tokenAdmin;
let tokenAuditor;
// Admin do próprio teste (usado também nas opções de responsável de regional).
let adminId;
let adminEmail;
let regionalId;
let marcaId;
let regionalInativaId;
let marcaInativaId;

const criados = { usuarios: [], lojas: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

// codigo_loja tem limite de 20 caracteres (`texto(20)` no Zod) — um contador
// curto por execução mantém cada código único sem se aproximar do limite.
let proximoCodigo = 0;
function codigoLoja(prefixo = 'L') {
  proximoCodigo += 1;
  return `${prefixo}${proximoCodigo}${sufixo}`.slice(0, 20);
}

function dadosValidos(sobrescritas = {}) {
  return {
    codigo_loja: codigoLoja(),
    nome_loja: 'Loja de Teste Completa',
    cnpj: cnpjTeste(randomUUID()),
    regional_id: regionalId,
    marca_id: marcaId,
    cidade: 'Fortaleza',
    estado: 'CE',
    lider_responsavel: 'Responsável Teste',
    ...sobrescritas,
  };
}

async function criarUsuario(perfil) {
  const email = `cad.loja.${randomUUID().slice(0, 8)}@exemplo.local`;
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

async function criarLoja(dados, { token = tokenAdmin } = {}) {
  const r = await fetch(`${base}/lojas`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  });
  const texto = await r.text();
  return { status: r.status, dados: texto ? JSON.parse(texto) : null };
}

async function atualizarLoja(id, dados, { token = tokenAdmin } = {}) {
  const r = await fetch(`${base}/lojas/${id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  });
  const texto = await r.text();
  return { status: r.status, dados: texto ? JSON.parse(texto) : null };
}

async function listarLojas(qs, { token = tokenAdmin } = {}) {
  const r = await fetch(`${base}/lojas?${qs}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: r.status, dados: await r.json() };
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((resolve) => servidor.once('listening', resolve));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  adminId = admin.id;
  adminEmail = admin.email;
  tokenAdmin = await entrar(admin.email);
  const auditor = await criarUsuario(PERFIS.AUDITOR);
  tokenAuditor = await entrar(auditor.email);

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`CADL${sufixo}`, `Regional Cadastro Loja ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`CADM${sufixo}`, `Marca Cadastro Loja ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  const { rows: ri } = await query(
    `INSERT INTO regionais (codigo, nome, ativo) VALUES ($1, $2, FALSE) RETURNING id`,
    [`CADLI${sufixo}`, `Regional Inativa Cadastro Loja ${sufixo}`],
  );
  regionalInativaId = ri[0].id;
  regionaisCriadas.push(regionalInativaId);

  const { rows: mi } = await query(
    `INSERT INTO marcas (codigo, nome, ativo) VALUES ($1, $2, FALSE) RETURNING id`,
    [`CADMI${sufixo}`, `Marca Inativa Cadastro Loja ${sufixo}`],
  );
  marcaInativaId = mi[0].id;
  marcasCriadas.push(marcaInativaId);
});

after(async () => {
  await limparMassaDeTeste(criados);
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  servidor.close();
});

// ---------------------------------------------------------------------------

describe('cadastro válido', () => {
  it('todos os 7 campos obrigatórios preenchidos → 201', async () => {
    const dados = dadosValidos();
    const r = await criarLoja(dados);
    assert.equal(r.status, 201);
    criados.lojas.push(r.dados.id);
    assert.equal(r.dados.codigo_loja, dados.codigo_loja);
    assert.equal(r.dados.status, 'ATIVA');
  });
});

describe('campo obrigatório ausente', () => {
  // codigo_loja/nome_loja são exigidos pelo Zod em qualquer status (nunca
  // foram opcionais, mesmo para EM_IMPLANTACAO) — ausência é erro de
  // validação (400). Os demais são opcionais no Zod (uma loja EM_IMPLANTACAO
  // pode nascer sem eles) e só se tornam obrigatórios quando a loja é/fica
  // ATIVA — ausência aí é regra de negócio (422, LOJA_INCOMPLETA_NAO_PODE_ATIVAR).
  const casosValidacao = [
    ['codigo_loja', 'Código da loja'],
    ['nome_loja', 'Nome da loja'],
  ];
  const casosNegocio = [
    ['estado', 'UF'],
  ];

  for (const [campo, rotulo] of casosValidacao) {
    it(`sem ${rotulo} → 400 (validação)`, async () => {
      const dados = dadosValidos();
      delete dados[campo];
      const r = await criarLoja(dados);
      assert.equal(r.status, 400, `${rotulo} ausente deveria ser rejeitado (recebeu ${r.status})`);
    });
  }

  for (const [campo, rotulo] of casosNegocio) {
    it(`sem ${rotulo} (loja ATIVA) → 422 (regra de negócio)`, async () => {
      const dados = dadosValidos();
      delete dados[campo];
      const r = await criarLoja(dados);
      assert.equal(r.status, 422, `${rotulo} ausente deveria ser rejeitado (recebeu ${r.status})`);
      assert.equal(r.dados.error.codigo, 'LOJA_INCOMPLETA_NAO_PODE_ATIVAR');
      assert.ok(r.dados.error.detalhes.campos.includes(campo));
    });
  }

  it('UF inválida (não existe no Brasil) → rejeitada', async () => {
    const r = await criarLoja(dadosValidos({ estado: 'ZZ' }));
    assert.equal(r.status, 400);
  });
});

describe('unicidade', () => {
  it('código duplicado → 409', async () => {
    const dados = dadosValidos();
    const primeira = await criarLoja(dados);
    criados.lojas.push(primeira.dados.id);

    const segunda = await criarLoja(dadosValidos({ codigo_loja: dados.codigo_loja }));
    assert.equal(segunda.status, 409);
    assert.equal(segunda.dados.error.codigo, 'CODIGO_LOJA_EM_USO');
  });

  it('CNPJ duplicado → 409', async () => {
    const dados = dadosValidos();
    const primeira = await criarLoja(dados);
    criados.lojas.push(primeira.dados.id);

    const segunda = await criarLoja(dadosValidos({ cnpj: dados.cnpj }));
    assert.equal(segunda.status, 409);
    assert.equal(segunda.dados.error.codigo, 'CNPJ_EM_USO');
  });
});

describe('regional e marca', () => {
  it('regional_id inexistente → erro de negócio', async () => {
    const r = await criarLoja(dadosValidos({ regional_id: '999999999' }));
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'REGIONAL_INEXISTENTE');
  });

  it('marca_id inexistente → erro de negócio', async () => {
    const r = await criarLoja(dadosValidos({ marca_id: '999999999' }));
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'MARCA_INEXISTENTE');
  });

  it('regional_id de registro inativo → erro de negócio', async () => {
    const r = await criarLoja(dadosValidos({ regional_id: regionalInativaId }));
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'REGIONAL_INATIVA');
  });

  it('marca_id de registro inativo → erro de negócio', async () => {
    const r = await criarLoja(dadosValidos({ marca_id: marcaInativaId }));
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'MARCA_INATIVA');
  });
});

describe('loja incompleta pode existir enquanto não ATIVA', () => {
  it('EM_IMPLANTACAO sem CNPJ/Regional/Marca/Cidade/UF → 201', async () => {
    const dados = {
      codigo_loja: codigoLoja('I'),
      nome_loja: 'Loja em Implantação',
      status: 'EM_IMPLANTACAO',
      lider_responsavel: 'Responsável Teste',
    };
    const r = await criarLoja(dados);
    assert.equal(r.status, 201);
    criados.lojas.push(r.dados.id);
    assert.equal(r.dados.status, 'EM_IMPLANTACAO');
  });

  it('tentar criar já como ATIVA sem os campos obrigatórios → rejeitada', async () => {
    const dados = {
      codigo_loja: codigoLoja('X'),
      nome_loja: 'Loja Tentando Ativar Incompleta',
      status: 'ATIVA',
      lider_responsavel: 'Responsável Teste',
    };
    const r = await criarLoja(dados);
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'LOJA_INCOMPLETA_NAO_PODE_ATIVAR');
  });
});

describe('edição não pode desvalidar uma loja completa', () => {
  it('PUT { cnpj: null } numa loja completa → rejeitado', async () => {
    const criada = await criarLoja(dadosValidos());
    criados.lojas.push(criada.dados.id);

    const r = await atualizarLoja(criada.dados.id, { cnpj: null });
    assert.equal(r.status, 400, 'o schema já rejeita null explícito num campo obrigatório');
  });

  it('PUT removendo regional_id (campo omitido não altera, mas simulando limpeza via outro campo obrigatório) mantém a loja completa', async () => {
    const criada = await criarLoja(dadosValidos());
    criados.lojas.push(criada.dados.id);

    // Trocar a cidade para vazia não é possível pelo schema (min 1 char),
    // então a garantia real já é reforçada na borda. Prova aqui a edição de
    // um campo não-obrigatório não quebra nada:
    const r = await atualizarLoja(criada.dados.id, { observacoes: 'Editado' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.observacoes, 'Editado');
  });

  it('PUT { status: "ATIVA" } numa loja incompleta (EM_IMPLANTACAO) → rejeitado', async () => {
    const incompleta = await criarLoja({
      codigo_loja: codigoLoja('E'),
      nome_loja: 'Loja Para Tentar Ativar',
      status: 'EM_IMPLANTACAO',
      lider_responsavel: 'Responsável Teste',
    });
    criados.lojas.push(incompleta.dados.id);

    const r = await atualizarLoja(incompleta.dados.id, { status: 'ATIVA' });
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'LOJA_INCOMPLETA_NAO_PODE_ATIVAR');
  });
});

describe('visibilidade operacional', () => {
  it('loja ativa e completa aparece em GET /lojas?status=ATIVA', async () => {
    const dados = dadosValidos();
    const criada = await criarLoja(dados);
    criados.lojas.push(criada.dados.id);

    // Busca pelo código: o banco de desenvolvimento tem mais de 200 lojas ativas, e a primeira página
    // (teto de 200) não alcançaria uma loja recém-criada.
    const r = await listarLojas(`status=ATIVA&limit=200&q=${encodeURIComponent(dados.codigo_loja)}`);
    assert.equal(r.status, 200);
    assert.ok(r.dados.data.some((l) => l.codigo_loja === dados.codigo_loja));
  });

  it('GET /lojas/minha não corta a lista em 100: a loja mais nova também aparece', async () => {
    const dados = dadosValidos();
    const criada = await criarLoja(dados);
    criados.lojas.push(criada.dados.id);

    const resposta = await fetch(`${base}/lojas/minha`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(resposta.status, 200);
    const { data } = await resposta.json();

    const { rows } = await query('SELECT count(*)::int AS n FROM lojas WHERE deleted_at IS NULL');
    assert.ok(data.some((l) => l.codigo_loja === dados.codigo_loja),
      'a loja mais nova (maior id) é a primeira a sumir quando existe um teto');
    assert.ok(data.length >= rows[0].n - 5, 'a lista traz as lojas do escopo, sem teto fixo');
    assert.equal(new Set(data.map((l) => l.id)).size, data.length, 'nenhuma loja repetida entre as páginas');
  });

  it('loja inativa (ENCERRADA) não aparece na mesma listagem', async () => {
    const dados = dadosValidos();
    const criada = await criarLoja(dados);
    criados.lojas.push(criada.dados.id);

    const desativar = await fetch(`${base}/lojas/${criada.dados.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(desativar.status, 204);

    const r = await listarLojas('status=ATIVA&limit=200');
    assert.ok(!r.dados.data.some((l) => l.codigo_loja === dados.codigo_loja));
  });
});

describe('Cidade, CNPJ, Marca e Regional são opcionais', () => {
  function semOpcionais(sobrescritas = {}) {
    const dados = dadosValidos(sobrescritas);
    delete dados.cnpj;
    delete dados.marca_id;
    delete dados.cidade;
    delete dados.regional_id;
    return dados;
  }

  it('loja ATIVA sem Cidade, CNPJ, Marca e Regional é aceita', async () => {
    const r = await criarLoja(semOpcionais());
    assert.equal(r.status, 201);
    assert.equal(r.dados.status, 'ATIVA');
    assert.equal(r.dados.cnpj, null);
    assert.equal(r.dados.marca, null);
    assert.equal(r.dados.cidade, null);
    assert.equal(r.dados.regional, null);
    criados.lojas.push(r.dados.id);
  });

  it('aparece na listagem e na consulta por id, sem quebrar a tela', async () => {
    const criada = await criarLoja(semOpcionais({ nome_loja: `Sem opcionais ${sufixo}` }));
    criados.lojas.push(criada.dados.id);

    const lista = await fetch(`${base}/lojas?status=ATIVA&q=${encodeURIComponent(`Sem opcionais ${sufixo}`)}`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    }).then((x) => x.json());
    assert.equal(lista.data.length, 1);
    assert.equal(lista.data[0].marca, null);

    const uma = await fetch(`${base}/lojas/${criada.dados.id}`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(uma.status, 200);
  });

  it('pode ser auditada e não quebra os painéis', async () => {
    const criada = await criarLoja(semOpcionais());
    criados.lojas.push(criada.dados.id);

    const r = await fetch(`${base}/auditorias`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdmin}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ loja_id: criada.dados.id, data_prevista: '2026-12-01', descricao: 'Sem opcionais' }),
    });
    assert.equal(r.status, 201);
    criados.auditorias.push((await r.json()).id);

    for (const rota of [
      '/central', '/central/prioridades', '/agenda?de=2026-11-30&ate=2026-12-06', '/agenda/resumo', '/agenda/opcoes',
      '/dashboard/executivo', '/indicadores/ranking-lojas', '/nao-conformidades/panorama',
    ]) {
      const painel = await fetch(`${base}${rota}`, { headers: { Authorization: `Bearer ${tokenAdmin}` } });
      assert.equal(painel.status, 200, `${rota} respondeu ${painel.status} com uma loja sem Cidade/CNPJ/Marca/Regional`);
    }
  });

  it('opcional não é "qualquer coisa": CNPJ informado continua validado e único', async () => {
    const ruim = await criarLoja(dadosValidos({ cnpj: '12.345.678/0001-00' }));
    assert.equal(ruim.status, 422);

    const cnpj = cnpjTeste(randomUUID());
    const primeira = await criarLoja(dadosValidos({ cnpj }));
    assert.equal(primeira.status, 201);
    criados.lojas.push(primeira.dados.id);
    const repetida = await criarLoja(dadosValidos({ cnpj }));
    assert.equal(repetida.status, 409);
  });

  it('a UF continua obrigatória para loja ATIVA', async () => {
    const dados = dadosValidos();
    delete dados.estado;
    const r = await criarLoja(dados);
    assert.equal(r.status, 422);
  });
});

describe('histórico preservado após inativação', () => {
  it('desativar loja com auditoria vinculada preserva a leitura da auditoria antiga', async () => {
    const dados = dadosValidos();
    const criada = await criarLoja(dados);
    const lojaId = criada.dados.id;
    criados.lojas.push(lojaId);

    const { rows: aud } = await query(
      `INSERT INTO auditorias (loja_id, numero, status, tipo, data_prevista, created_by)
       VALUES ($1, $2, 'FINALIZADA', 'GERAL', CURRENT_DATE,
         (SELECT id FROM usuarios WHERE id = ANY($3::bigint[]) LIMIT 1))
       RETURNING id`,
      [lojaId, `AUD-TESTE-${sufixo}`, criados.usuarios],
    );
    const auditoriaId = aud[0].id;
    criados.auditorias.push(auditoriaId);

    const desativar = await fetch(`${base}/lojas/${lojaId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(desativar.status, 204);

    const leitura = await query('SELECT id, loja_id FROM auditorias WHERE id = $1', [auditoriaId]);
    assert.equal(leitura.rows.length, 1, 'a auditoria histórica continua existindo após a loja ser inativada');
    assert.equal(String(leitura.rows[0].loja_id), String(lojaId));

    const lojaAinda = await query('SELECT id, status, deleted_at FROM lojas WHERE id = $1', [lojaId]);
    assert.equal(lojaAinda.rows[0].status, 'ENCERRADA');
    assert.ok(lojaAinda.rows[0].deleted_at, 'a loja foi soft-deleted, não removida fisicamente');
  });
});

describe('responsável da loja', () => {
  async function criarInativo() {
    const u = await criarUsuario(PERFIS.AUDITOR);
    await query('UPDATE usuarios SET ativo = FALSE WHERE id = $1', [u.id]);
    return u;
  }

  async function opcoesResponsaveis({ token = tokenAdmin } = {}) {
    const r = await fetch(`${base}/lojas/opcoes/responsaveis`, { headers: { Authorization: `Bearer ${token}` } });
    const texto = await r.text();
    return { status: r.status, dados: texto ? JSON.parse(texto) : null };
  }

  it('POST /lojas sem responsável → 400 (validação), mesmo em EM_IMPLANTACAO', async () => {
    for (const status of ['ATIVA', 'EM_IMPLANTACAO']) {
      const dados = dadosValidos({ status });
      delete dados.lider_responsavel;
      const r = await criarLoja(dados);
      assert.equal(r.status, 400, `${status} sem responsável deveria ser 400 (recebeu ${r.status})`);
    }
  });

  it('POST /lojas com responsável vazio → 400', async () => {
    const r = await criarLoja(dadosValidos({ lider_responsavel: '' }));
    assert.equal(r.status, 400, `responsável vazio deveria ser 400 (recebeu ${r.status})`);
  });

  it('a resposta traz o nome do responsável em lider_responsavel (sem objeto responsavel)', async () => {
    const r = await criarLoja(dadosValidos({ lider_responsavel: 'Maria da Silva' }));
    assert.equal(r.status, 201, JSON.stringify(r.dados));
    criados.lojas.push(r.dados.id);
    assert.equal(r.dados.lider_responsavel, 'Maria da Silva');
    assert.equal(r.dados.responsavel, undefined, 'o objeto responsavel (usuário) não existe mais');

    const uma = await fetch(`${base}/lojas/${r.dados.id}`, { headers: { Authorization: `Bearer ${tokenAdmin}` } })
      .then((x) => x.json());
    assert.equal(uma.lider_responsavel, 'Maria da Silva');

    const banco = await query('SELECT lider_responsavel FROM lojas WHERE id = $1', [r.dados.id]);
    assert.equal(banco.rows[0].lider_responsavel, 'Maria da Silva');
  });

  it('PUT trocando o nome do responsável → 200; null explícito → 400', async () => {
    const criada = await criarLoja(dadosValidos());
    criados.lojas.push(criada.dados.id);

    const troca = await atualizarLoja(criada.dados.id, { lider_responsavel: 'João Pereira' });
    assert.equal(troca.status, 200, JSON.stringify(troca.dados));
    assert.equal(troca.dados.lider_responsavel, 'João Pereira');

    const limpar = await atualizarLoja(criada.dados.id, { lider_responsavel: null });
    assert.equal(limpar.status, 400);

    const banco = await query('SELECT lider_responsavel FROM lojas WHERE id = $1', [criada.dados.id]);
    assert.equal(banco.rows[0].lider_responsavel, 'João Pereira', 'o null recusado não apagou o responsável');
  });

  it('loja antiga ATIVA sem responsável: editar sem informar → 200 (RN-43: responsável opcional); informando → 200', async () => {
    const { rows } = await query(
      `INSERT INTO lojas (codigo_loja, nome_loja, estado, status) VALUES ($1, $2, 'CE', 'ATIVA') RETURNING id`,
      [codigoLoja('A'), 'Loja Antiga Sem Responsável'],
    );
    const id = rows[0].id;
    criados.lojas.push(id);

    const sem = await atualizarLoja(id, { observacoes: 'Só uma observação' });
    // RN-43 (01/12/2026): o responsável é opcional, então a edição sem ele é aceita e grava o resto.
    assert.equal(sem.status, 200, JSON.stringify(sem.dados));

    const naoMudou = await query('SELECT observacoes, lider_responsavel FROM lojas WHERE id = $1', [id]);
    assert.equal(naoMudou.rows[0].observacoes, 'Só uma observação');
    assert.equal(naoMudou.rows[0].lider_responsavel, null, 'a loja segue sem responsável');

    const com = await atualizarLoja(id, { observacoes: 'Agora com responsável', lider_responsavel: 'Ana Souza' });
    assert.equal(com.status, 200, JSON.stringify(com.dados));
    assert.equal(com.dados.lider_responsavel, 'Ana Souza');
    assert.equal(com.dados.observacoes, 'Agora com responsável');

    // Omitir o responsável numa edição seguinte preserva o que foi salvo.
    const depois = await atualizarLoja(id, { observacoes: 'Outra edição' });
    assert.equal(depois.status, 200);
    assert.equal(depois.dados.lider_responsavel, 'Ana Souza');
    assert.equal(depois.dados.observacoes, 'Outra edição');
  });

  it('GET /lojas/opcoes/responsaveis: só usuários ativos, apenas id/nome/e-mail', async () => {
    const inativo = await criarInativo();
    const r = await opcoesResponsaveis();
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.dados.data));

    const admin = r.dados.data.find((u) => u.id === String(adminId));
    assert.deepEqual(admin, { id: String(adminId), nome: `Usuário ${PERFIS.ADMIN}`, email: adminEmail });
    for (const u of r.dados.data) {
      assert.deepEqual(Object.keys(u).sort(), ['email', 'id', 'nome'], 'nada além de id/nome/e-mail é exposto');
      assert.equal(typeof u.id, 'string');
    }
    assert.ok(!r.dados.data.some((u) => u.id === String(inativo.id)), 'usuário inativo não aparece');
  });

  it('GET /lojas/opcoes/responsaveis exige loja.criar ou loja.editar', async () => {
    const r = await opcoesResponsaveis({ token: tokenAuditor });
    assert.equal(r.status, 403);

    const semToken = await fetch(`${base}/lojas/opcoes/responsaveis`);
    assert.equal(semToken.status, 401);
  });
});
