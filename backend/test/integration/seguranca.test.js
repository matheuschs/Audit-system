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
 * Revisão de segurança — o que o backend recusa mesmo quando a interface não
 * oferece o caminho.
 *
 * Cada teste fala com a API de verdade, como um cliente hostil falaria: id de
 * outra loja, corpo com campo a mais, arquivo que mente sobre o tipo.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8).toUpperCase();

let servidor;
let base;
let tokenAdmin;
let tokenGestorA;
let tokenAuditorA;
let tokenAuditorEscalado;
let lojaA;
let lojaB;
let produtoA;
let produtoB;
let regionalId;
let marcaId;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

async function criarUsuario(perfil, { escopoTipo = 'GLOBAL', escopoId = null } = {}) {
  const email = `seg.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Segurança ${perfil}`, email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, $3, $4 FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil, escopoTipo, escopoId],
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

async function req(caminho, { metodo = 'GET', token = tokenAdmin, corpo, form, headers = {} } = {}) {
  const opcoes = { method: metodo, headers: { ...headers } };
  if (token) opcoes.headers.Authorization = `Bearer ${token}`;
  if (corpo !== undefined) {
    opcoes.headers['Content-Type'] = 'application/json';
    opcoes.body = JSON.stringify(corpo);
  }
  if (form) opcoes.body = form;
  const r = await fetch(`${base}${caminho}`, opcoes);
  const texto = await r.text();
  let dados = null;
  try {
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    dados = texto;
  }
  return { status: r.status, dados, headers: r.headers };
}

async function criarLoja(codigo) {
  const r = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `${codigo}${sufixo}`,
      lider_responsavel: 'Responsável Teste',
      nome_loja: `Loja ${codigo} ${sufixo}`,
      cnpj: cnpjTeste(`${codigo}-${sufixo}`),
      regional_id: regionalId,
      marca_id: marcaId,
      cidade: 'São Paulo',
      estado: 'SP',
    },
  });
  criados.lojas.push(r.dados.id);
  return r.dados.id;
}

async function criarProduto(lojaId, codigo) {
  const r = await req('/produtos', {
    metodo: 'POST',
    corpo: { codigo_produto: `${codigo}-${sufixo}`, descricao: `Produto ${codigo}`, loja_id: lojaId },
  });
  criados.produtos.push(r.dados.id);
  return r.dados.id;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  tokenAdmin = await entrar(admin.email);

  const { rows: r } = await query(
    'INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id',
    [`SEG${sufixo}`, `Regional Segurança ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);
  const { rows: m } = await query(
    'INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id',
    [`SEGM${sufixo}`, `Marca Segurança ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  lojaA = await criarLoja('A');
  lojaB = await criarLoja('B');
  produtoA = await criarProduto(lojaA, 'PA');
  produtoB = await criarProduto(lojaB, 'PB');

  // Gestor de Auditoria e Auditor cujo vínculo é SÓ a loja A.
  const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA, { escopoTipo: 'LOJA', escopoId: lojaA });
  tokenGestorA = await entrar(gestor.email);
  const auditor = await criarUsuario(PERFIS.AUDITOR, { escopoTipo: 'LOJA', escopoId: lojaA });
  tokenAuditorA = await entrar(auditor.email);

  // Auditor com vínculo na loja A, mas ESCALADO numa auditoria da loja B.
  const escalado = await criarUsuario(PERFIS.AUDITOR, { escopoTipo: 'LOJA', escopoId: lojaA });
  const auditoria = await req('/auditorias', {
    metodo: 'POST',
    corpo: { loja_id: lojaB, data_prevista: '2026-09-15', descricao: 'Segurança' },
  });
  criados.auditorias.push(auditoria.dados.id);
  await req(`/auditorias/${auditoria.dados.id}/participantes`, {
    metodo: 'POST',
    corpo: { usuario_id: escalado.id, papel: 'AUDITOR' },
  });
  tokenAuditorEscalado = await entrar(escalado.email);
});

after(async () => {
  await limparMassaDeTeste(criados);
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  servidor?.close();
  await pool.end();
});

// ---------------------------------------------------------------------------

describe('Catálogo único — o produto é da rede; a ação depende da permissão', () => {
  it('qualquer loja enxerga o mesmo produto (sem 404 por loja)', async () => {
    const proprio = await req(`/produtos/${produtoA}`, { token: tokenGestorA });
    const outro = await req(`/produtos/${produtoB}`, { token: tokenGestorA });
    assert.equal(proprio.status, 200);
    assert.equal(outro.status, 200);
  });

  it('listar devolve o catálogo da rede, não só o da loja do usuário', async () => {
    const r = await req(`/produtos?q=${sufixo}&limit=200`, { token: tokenGestorA });
    assert.equal(r.status, 200);
    const ids = new Set(r.dados.data.map((p) => String(p.id)));
    assert.ok(ids.has(String(produtoA)) && ids.has(String(produtoB)));
  });

  it('só o ADMINISTRADOR apaga o catálogo inteiro', async () => {
    const r = await req('/produtos', { metodo: 'DELETE', token: tokenGestorA });
    assert.equal(r.status, 403);
    const { rows } = await query('SELECT count(*)::int AS n FROM produtos WHERE id = ANY($1::bigint[]) AND deleted_at IS NULL', [[produtoA, produtoB]]);
    assert.equal(rows[0].n, 2);
  });

  it('resolver código continua exigindo alcance à loja (prefixo de EAN é da loja)', async () => {
    const codigo = `PB-${sufixo}`;
    const negado = await req(`/produtos/resolver/${codigo}?loja_id=${lojaB}`, { token: tokenAuditorA });
    assert.equal(negado.status, 404);
    const escalado = await req(`/produtos/resolver/${codigo}?loja_id=${lojaB}`, { token: tokenAuditorEscalado });
    assert.equal(escalado.status, 200);
  });

  it('a importação de SKUs vale para a rede toda e não pede loja', async () => {
    const form = new FormData();
    form.append('arquivo', new File([`SKU;Nome do produto\nX-${sufixo};Teste`], 'p.csv', { type: 'text/csv' }));
    const r = await req('/produtos/importacoes', { metodo: 'POST', token: tokenGestorA, form });
    assert.equal(r.status, 201);
  });
});

describe('Escalada de privilégio e mass assignment', () => {
  it('auditor não alcança as rotas exclusivas do Administrador, e só lista usuários (RN-58)', async () => {
    for (const rota of ['/logs', '/configuracoes']) {
      const r = await req(rota, { token: tokenAuditorA });
      assert.equal(r.status, 403, `${rota} deveria ser 403`);
    }
    // RN-58: `usuario.listar` é do Auditor, para escolher a equipe.
    const lista = await req('/usuarios', { token: tokenAuditorA });
    assert.equal(lista.status, 200, JSON.stringify(lista.dados));
    // As permissões de gestão de perfis continuam fora do alcance dele.
    const permissoes = await req('/usuarios/permissoes', { token: tokenAuditorA });
    assert.equal(permissoes.status, 403, JSON.stringify(permissoes.dados));
  });

  it('auditor não vincula perfil a si mesmo', async () => {
    const { rows } = await query('SELECT id FROM usuarios WHERE email LIKE $1 LIMIT 1', ['seg.%@exemplo.local']);
    const r = await req(`/usuarios/${rows[0].id}/perfis`, {
      metodo: 'POST', token: tokenAuditorA,
      corpo: { perfil: 'ADMIN', escopo_tipo: 'GLOBAL' },
    });
    assert.equal(r.status, 403);
  });

  it('campos extras (role, permissoes) no corpo são descartados', async () => {
    const r = await req('/auth/trocar-senha', {
      metodo: 'POST', token: tokenAuditorA,
      corpo: { senha_atual: 'x', senha_nova: 'NovaSenha#12345', perfil: 'ADMIN', perms: ['*'] },
    });
    // Senha atual errada: 422. O que importa é que o token do auditor não mudou de poder.
    assert.ok([400, 422].includes(r.status));
    const me = await req('/auth/me', { token: tokenAuditorA });
    // O Auditor tem `usuario.criar` por perfil (RN-67); o que o corpo hostil não pode dar é
    // poder de Administrador.
    for (const proibida of ['perfil.gerenciar', 'usuario.editar', 'usuario.excluir', 'log.visualizar']) {
      assert.ok(!me.dados.permissoes.includes(proibida), `${proibida} não pode vir do corpo`);
    }
  });
});

describe('Entrada hostil', () => {
  it('SQL injection em busca e ordenação não quebra nem vaza', async () => {
    const q = encodeURIComponent("'; DROP TABLE produtos; --");
    const r = await req(`/produtos?q=${q}`);
    assert.equal(r.status, 200);
    const ordem = await req("/indicadores/ranking-lojas?ordenar=acuracidade%3BDROP%20TABLE%20lojas");
    assert.ok([400, 404, 422].includes(ordem.status));
    const { rows } = await query("SELECT to_regclass('public.produtos') AS t");
    assert.ok(rows[0].t);
  });

  it('paginação enorme é limitada a 200', async () => {
    const r = await req('/produtos?limit=10000000');
    assert.equal(r.status, 200);
    assert.ok(r.dados.meta.limit <= 200);
  });

  it('string gigante em campo de texto é recusada', async () => {
    const r = await req('/produtos', {
      metodo: 'POST',
      corpo: { codigo_produto: 'X'.repeat(5000), descricao: 'ok', loja_id: lojaA },
    });
    assert.equal(r.status, 400);
  });

  it('foto_url com esquema perigoso é recusada', async () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>']) {
      const r = await req(`/produtos/${produtoA}`, { metodo: 'PUT', corpo: { foto_url: url } });
      assert.equal(r.status, 400, url);
    }
  });

  it('corpo JSON acima do limite é recusado antes de chegar ao service', async () => {
    const r = await req('/produtos', {
      metodo: 'POST', corpo: { codigo_produto: 'A', descricao: 'B'.repeat(3 * 1024 * 1024), loja_id: lojaA },
    });
    assert.equal(r.status, 413);
  });

  it('JSON malformado é erro do cliente (400), não erro interno', async () => {
    const r = await fetch(`${base}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email": ',
    });
    assert.equal(r.status, 400);
    const corpo = await r.json();
    assert.ok(!JSON.stringify(corpo).includes('Unexpected'), 'a mensagem do parser vazou');
  });
});

describe('Headers, CORS e superfície pública', () => {
  it('a API responde com os cabeçalhos de segurança e sem X-Powered-By', async () => {
    const r = await fetch(`${base.replace('/api/v1', '')}/health`);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-powered-by'), null);
    assert.ok(r.headers.get('content-security-policy'));
    assert.ok(r.headers.get('strict-transport-security'));
  });

  it('origem fora da lista não recebe Access-Control-Allow-Origin', async () => {
    const r = await fetch(`${base}/`, { headers: { Origin: 'https://site-malicioso.example' } });
    assert.equal(r.headers.get('access-control-allow-origin'), null);
  });

  it('o catálogo de enums exige login', async () => {
    const r = await req('/meta/enums', { token: null });
    assert.equal(r.status, 401);
  });

  it('erro interno não vaza stack nem mensagem do banco', async () => {
    const r = await req('/rota-que-nao-existe');
    assert.equal(r.status, 404);
    assert.ok(!JSON.stringify(r.dados).includes('node_modules'));
  });
});

describe('Uploads: o conteúdo manda, não o Content-Type', () => {
  async function enviarFoto(bytes, tipo, nome) {
    const form = new FormData();
    form.append('arquivo', new Blob([bytes], { type: tipo }), nome);
    return req(`/auditorias/00/contagem/foto/analisar`, { metodo: 'POST', token: tokenAuditorA, form });
  }

  it('HTML disfarçado de imagem é recusado', async () => {
    const r = await enviarFoto(Buffer.from('<html><script>alert(1)</script></html>'), 'image/png', 'foto.png');
    assert.equal(r.status, 400);
  });

  it('planilha .xlsx que não é zip é recusada', async () => {
    const form = new FormData();
    form.append('arquivo', new Blob(['isto não é um xlsx'], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }), 'saldo.xlsx');
    const r = await req('/lojas/importacoes', { metodo: 'POST', token: tokenAdmin, form });
    assert.equal(r.status, 400);
  });

  it('binário renomeado para .csv é recusado', async () => {
    const form = new FormData();
    form.append('arquivo', new Blob([Buffer.from([0x50, 0x00, 0x01, 0x00, 0x02])], { type: 'text/csv' }), 'saldo.csv');
    const r = await req('/lojas/importacoes', { metodo: 'POST', token: tokenAdmin, form });
    assert.equal(r.status, 400);
  });

  it('zip bomb declarada no diretório central é recusada sem descompactar', async () => {
    const entrada = Buffer.alloc(47);
    entrada.writeUInt32LE(0x02014b50, 0);
    entrada.writeUInt32LE(100_000, 20); // compactado
    entrada.writeUInt32LE(900 * 1024 * 1024, 24); // declara 900 MB descompactado
    entrada.writeUInt16LE(1, 28);
    entrada.write('a', 46);
    const fim = Buffer.alloc(22);
    fim.writeUInt32LE(0x06054b50, 0);
    fim.writeUInt16LE(1, 10);
    fim.writeUInt32LE(entrada.length, 12);
    fim.writeUInt32LE(4, 16); // o diretório central começa depois da assinatura de 4 bytes
    // Começa com a assinatura de zip, como um .xlsx de verdade.
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), entrada, fim]);
    const form = new FormData();
    form.append('arquivo', new Blob([zip], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }), 'bomba.xlsx');
    const r = await req('/lojas/importacoes', { metodo: 'POST', token: tokenAdmin, form });
    assert.equal(r.status, 400);
    assert.match(JSON.stringify(r.dados), /descompactado/);
  });

  it('extensão perigosa é recusada antes de ler o conteúdo', async () => {
    const form = new FormData();
    form.append('arquivo', new Blob(['a;b'], { type: 'text/csv' }), 'saldo.csv.exe');
    const r = await req('/lojas/importacoes', { metodo: 'POST', token: tokenAdmin, form });
    assert.equal(r.status, 400);
  });
});

describe('SSRF no push web', () => {
  const inscricao = (endpoint) => ({ endpoint, keys: { p256dh: 'BPx'.repeat(20), auth: 'abc123' } });

  it('endpoint interno ou fora dos serviços de push é recusado', async () => {
    for (const endpoint of [
      'https://169.254.169.254/latest/meta-data',
      'http://fcm.googleapis.com/fcm/send/x',
      'https://localhost:8443/x',
      'https://fcm.googleapis.com.atacante.example/x',
      'https://usuario:senha@fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
    ]) {
      const r = await req('/push/subscricoes', { metodo: 'POST', token: tokenAuditorA, corpo: inscricao(endpoint) });
      assert.equal(r.status, 400, endpoint);
    }
  });

  it('endpoint de serviço de navegador legítimo é aceito', async () => {
    const endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;
    const r = await req('/push/subscricoes', { metodo: 'POST', token: tokenAuditorA, corpo: inscricao(endpoint) });
    assert.ok([200, 201, 204].includes(r.status), `status ${r.status}`);
    await query('DELETE FROM push_subscricoes WHERE endpoint = $1', [endpoint]);
  });
});

describe('Autenticação', () => {
  it('login: e-mail inexistente e senha errada respondem igual', async () => {
    const corpo = (email) => ({ email, senha: 'SenhaErrada123' });
    const a = await req('/auth/login', { metodo: 'POST', token: null, corpo: corpo('naoexiste@exemplo.local') });
    const { rows } = await query('SELECT email FROM usuarios WHERE email LIKE $1 LIMIT 1', ['seg.%@exemplo.local']);
    const b = await req('/auth/login', { metodo: 'POST', token: null, corpo: corpo(rows[0].email) });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.equal(a.dados.error.mensagem, b.dados.error.mensagem);
  });

  it('token adulterado ou com algoritmo none é recusado', async () => {
    const [h, p] = tokenAuditorA.split('.');
    const semAssinatura = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${p}.`;
    const adulterado = `${h}.${p}.assinatura-falsa`;
    for (const t of [semAssinatura, adulterado, 'lixo']) {
      const r = await req('/auth/me', { token: t });
      assert.equal(r.status, 401);
    }
  });

  it('refresh token usado duas vezes derruba a família', async () => {
    const usuario = await criarUsuario(PERFIS.AUDITOR);
    const login = await fetch(`${base}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: usuario.email, senha: SENHA }),
    }).then((r) => r.json());

    const renovar = (rt) => req('/auth/refresh', { metodo: 'POST', token: null, corpo: { refresh_token: rt } });
    const primeira = await renovar(login.refresh_token);
    assert.equal(primeira.status, 200);
    const reuso = await renovar(login.refresh_token);
    assert.equal(reuso.status, 401);
    const doNovo = await renovar(primeira.dados.refresh_token);
    assert.equal(doNovo.status, 401, 'a família inteira deveria ter sido revogada');
  });

  it('muitas falhas de login do mesmo IP, em contas diferentes, são limitadas', async () => {
    // O limite por IP+e-mail não pega quem varre muitas contas com uma senha.
    let limitado = false;
    for (let i = 0; i < 60 && !limitado; i += 1) {
      const r = await req('/auth/login', {
        metodo: 'POST', token: null, corpo: { email: `varredura${i}@exemplo.local`, senha: 'qualquer-coisa' },
      });
      if (r.status === 429) limitado = true;
    }
    assert.ok(limitado, 'nenhum 429 após 60 tentativas falhas de contas distintas');
  });
});
