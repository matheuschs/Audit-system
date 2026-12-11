import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * Setores livres — as regras decididas pelo usuário em 03/11/2026 (revendo as
 * de 29/10), contra o banco de verdade:
 * - só os setores são contados (sem "Loja (geral)"), e são opcionais no
 *   cadastro: auditor e gestor criam, editam (coluna e linha) e removem setor
 *   até a auditoria encerrar; apagar o setor leva as leituras junto (RN-64);
 * - todo setor é de todo mundo: qualquer participante vê todos e bipa em
 *   qualquer um, o gestor inclusive (marcado como gestor nas leituras);
 * - a leitura mostra em que setor e quem bipou; o painel traz o que a própria
 *   pessoa já bipou;
 * - QR code é ignorado em silêncio; "apagar histórico" estorna em lote;
 * - o setor fecha quando todas as partes terminam, e então não aceita leitura;
 * - a recontagem é a edição da quantidade nas divergências (que o auditor vê),
 *   sem nova rodada de bipagem;
 * - o mapeamento lista, por SKU, o saldo importado, o bipado, a divergência e quem
 *   bipou em que coluna e linha (na tela e na planilha de gerenciamento).
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
const tokens = {};
let lojaId;
let regionalId;
let marcaId;
let auditoriaId;
let contagemId;
const setor = {};        // rótulo → id
const usuarios = {};     // apelido → { id, email }
let produtoBipado;
let produtoNuncaBipado;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };

async function req(caminho, { metodo = 'GET', corpo, form, como = 'gestor' } = {}) {
  const headers = { Accept: 'application/json', Authorization: `Bearer ${tokens[como]}` };
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo, headers, body: form ?? (corpo ? JSON.stringify(corpo) : undefined),
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(apelido, perfil) {
  const email = `setores.${apelido}.${randomUUID().slice(0, 6)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Pessoa ${apelido}`, email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil],
  );
  const resposta = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  tokens[apelido] = (await resposta.json()).access_token;
  usuarios[apelido] = { id: String(rows[0].id), email };
}

function lote(areaId, codigo, quantidade = 1) {
  return {
    contagem_id: contagemId,
    ...(areaId ? { area_id: areaId } : {}),
    dispositivo_id: `teste-${sufixo}`,
    scans: [{ client_uuid: randomUUID(), codigo_lido: codigo, quantidade, tipo_entrada: 'SCANNER', lido_em: new Date().toISOString() }],
  };
}

const bipar = (como, areaId, codigo, quantidade) => req(`/auditorias/${auditoriaId}/contagem/scans`, {
  metodo: 'POST', como, corpo: lote(areaId, codigo, quantidade),
});

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  await criarUsuario('gestor', PERFIS.ADMIN);
  for (const apelido of ['ana', 'bruno', 'davi']) await criarUsuario(apelido, PERFIS.AUDITOR);
  // Gestor de Auditoria que NÃO criou a auditoria e não está na equipe.
  await criarUsuario('gerson', PERFIS.GESTOR_AUDITORIA);
  // `helena` é Ajudante, da equipe: só conta. Serve para provar o que continua exclusivo de quem
  // conduz a contagem, já que o Auditor ganhou esses poderes na RN-58.
  await criarUsuario('helena', PERFIS.AJUDANTE);

  const { rows: r } = await query(
    'INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id', [`SA${sufixo}`, `Regional Setores ${sufixo}`],
  );
  regionalId = r[0].id;
  const { rows: m } = await query(
    'INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id', [`SAM${sufixo}`, `Marca Setores ${sufixo}`],
  );
  marcaId = m[0].id;

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `SA${sufixo}`, lider_responsavel: 'Responsável Teste', nome_loja: `Loja Setores ${sufixo}`,
      cnpj: cnpjTeste(`${sufixo}-SA`), regional_id: regionalId, marca_id: marcaId, cidade: 'Iguatu', estado: 'CE',
    },
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  for (const [codigo, nome] of [[`SB-${sufixo}`, 'Perfume bipado'], [`SN-${sufixo}`, 'Esmalte nunca bipado']]) {
    const p = await req('/produtos', { metodo: 'POST', corpo: { codigo_produto: codigo, descricao: nome, loja_id: lojaId } });
    criados.produtos.push(p.dados.id);
  }
  [produtoBipado, produtoNuncaBipado] = criados.produtos;
});

after(async () => {
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = $1', [regionalId]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = $1', [marcaId]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('setores livres', () => {
  it('o cadastro aceita setores vazios: a auditoria nasce por setores, sem "Loja (geral)" visível', async () => {
    const r = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: lojaId, data_prevista: '2026-11-20', setores: [], auditores: [usuarios.ana.id, usuarios.bruno.id, usuarios.helena.id] },
    });
    assert.equal(r.status, 201, JSON.stringify(r.dados));
    auditoriaId = r.dados.id;
    criados.auditorias.push(auditoriaId);

    assert.equal(r.dados.setores_atribuidos, true);
    assert.equal(r.dados.usa_areas, true);
    assert.equal(r.dados.status, 'AGENDADA');
    assert.deepEqual(r.dados.areas, [], 'nenhum setor, e a área padrão não aparece');
  });

  it('o auditor cria setor (coluna e linha), corrige, e não repete a mesma coluna/linha', async () => {
    const criado = await req(`/auditorias/${auditoriaId}/areas`, {
      metodo: 'POST', como: 'ana', corpo: { nome: '3', linha: '1' },
    });
    assert.equal(criado.status, 201, JSON.stringify(criado.dados));
    const s3 = criado.dados.data.find((a) => a.nome === '3');
    assert.equal(s3.linha, '1');
    assert.equal(s3.codigo, 'S01');
    setor.c3 = s3.id;

    const repetido = await req(`/auditorias/${auditoriaId}/areas`, {
      metodo: 'POST', como: 'bruno', corpo: { nome: '3', linha: '1' },
    });
    assert.equal(repetido.status, 409);
    assert.equal(repetido.dados.error.codigo, 'SETOR_DUPLICADO');

    // Mesma coluna, outra linha: outro setor. E o gestor também cria.
    const outraLinha = await req(`/auditorias/${auditoriaId}/areas`, { metodo: 'POST', corpo: { nome: '3', linha: '2' } });
    assert.equal(outraLinha.status, 201);
    setor.c3l2 = outraLinha.dados.data.find((a) => a.nome === '3' && a.linha === '2').id;

    const editado = await req(`/auditorias/${auditoriaId}/areas/${setor.c3l2}`, {
      metodo: 'PUT', como: 'bruno', corpo: { nome: '4', linha: null },
    });
    assert.equal(editado.status, 200, JSON.stringify(editado.dados));
    const s4 = editado.dados.data.find((a) => String(a.id) === String(setor.c3l2));
    assert.deepEqual([s4.nome, s4.linha], ['4', null]);
    setor.c4 = setor.c3l2;

    const vazio = await req(`/auditorias/${auditoriaId}/areas`, { metodo: 'POST', como: 'ana', corpo: { nome: '9' } });
    const s9 = vazio.dados.data.find((a) => a.nome === '9');
    const removido = await req(`/auditorias/${auditoriaId}/areas/${s9.id}`, { metodo: 'DELETE', como: 'ana' });
    assert.equal(removido.status, 200, JSON.stringify(removido.dados));
    assert.ok(!removido.dados.data.some((a) => a.nome === '9'));
  });

  it('inicia sem exigir auditor por setor', async () => {
    const csv = ['Codigo;Descricao;Estoque;Custo', `SB-${sufixo};Perfume bipado;10;5,00`, `SN-${sufixo};Esmalte;5;2,00`];
    const form = new FormData();
    form.append('arquivo', new Blob([csv.join('\n')], { type: 'text/csv' }), 'saldo.csv');
    const envio = await req(`/auditorias/${auditoriaId}/importacoes`, { metodo: 'POST', form });
    const imp = envio.dados.importacao.id;
    await req(`/auditorias/${auditoriaId}/importacoes/${imp}/validar`, {
      metodo: 'POST',
      corpo: { mapeamento: { Codigo: 'codigo_produto', Descricao: 'descricao', Estoque: 'quantidade', Custo: 'custo_unitario' }, separador_decimal: ',' },
    });
    await req(`/auditorias/${auditoriaId}/importacoes/${imp}/aplicar`, { metodo: 'POST' });

    const iniciou = await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });
    assert.equal(iniciou.status, 200, JSON.stringify(iniciou.dados));
    const painel = await req(`/auditorias/${auditoriaId}/contagem`);
    contagemId = painel.dados.contagem.id;
  });

  it('todo mundo vê todos os setores; "Minhas auditorias" traz todos, sem dado de contagem', async () => {
    const bruno = await req(`/auditorias/${auditoriaId}/contagem`, { como: 'bruno' });
    assert.deepEqual(bruno.dados.areas.map((a) => a.nome).sort(), ['3', '4']);
    assert.ok(bruno.dados.areas.every((a) => !a.padrao));

    const ana = await req('/auditorias/minhas', { como: 'ana' });
    const dela = ana.dados.data.find((a) => a.id === String(auditoriaId));
    assert.ok(dela, 'a auditoria aparece para a Ana');
    assert.deepEqual(dela.meus_setores.map((s) => s.nome).sort(), ['3', '4']);
    assert.ok(!JSON.stringify(ana.dados).match(/custo|saldo|divergen|esperad/i));

    const davi = await req('/auditorias/minhas', { como: 'davi' });
    assert.ok(!davi.dados.data.some((a) => a.id === String(auditoriaId)), 'quem não está na equipe não vê');
  });

  it('bipar exige setor; qualquer um bipa em qualquer setor, o gestor também', async () => {
    const semSetor = await bipar('ana', null, `SB-${sufixo}`);
    assert.equal(semSetor.dados.rejeitados[0].codigo, 'SETOR_OBRIGATORIO');

    for (const [quem, area, qtd] of [['ana', setor.c3, 3], ['bruno', setor.c3, 2], ['gestor', setor.c4, 1]]) {
      const r = await bipar(quem, area, `SB-${sufixo}`, qtd);
      assert.equal(r.dados.aceitos.length, 1, `${quem}: ${JSON.stringify(r.dados)}`);
    }

    // Quem bipou ganhou parte no setor (é o que diz quem contou e quando fecha).
    const painel = await req(`/auditorias/${auditoriaId}/contagem`);
    const c3 = painel.dados.areas.find((a) => String(a.id) === String(setor.c3));
    assert.deepEqual(c3.auditores.map((x) => x.usuario_id).sort(), [usuarios.ana.id, usuarios.bruno.id].sort());
  });

  it('as leituras do setor dizem quem bipou e onde; o painel traz o que a pessoa bipou', async () => {
    const r = await req(`/auditorias/${auditoriaId}/contagem?area_id=${setor.c3}`, { como: 'ana' });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const quem = r.dados.ultimas_leituras.map((l) => l.usuario_id).sort();
    assert.deepEqual(quem, [usuarios.ana.id, usuarios.bruno.id].sort(), 'leituras de todos no setor');
    assert.ok(r.dados.ultimas_leituras.every((l) => l.area_nome === '3' && l.area_linha === '1'));
    assert.deepEqual(r.dados.meu_total, { unidades: 3, skus: 1, unidades_setor: 3, skus_setor: 1 });

    const doGestor = await req(`/auditorias/${auditoriaId}/contagem?area_id=${setor.c4}`);
    assert.equal(doGestor.dados.ultimas_leituras[0].usuario_gestor, true, 'leitura do gestor marcada');
  });

  it('gestor fora da equipe entra como GESTOR ao contar; quem só conta e é de fora continua barrado', async () => {
    // O Davi é AUDITOR de fora: desde a RN-58 ele tem `auditoria.finalizar_contagem` e entraria
    // na equipe como o gestor. Quem segue barrado é quem só conta (Ajudante) e não é da equipe.
    await criarUsuario('iara', PERFIS.AJUDANTE);
    const ajudanteDeFora = await req(`/auditorias/${auditoriaId}/areas/${setor.c4}/iniciar`, { metodo: 'POST', como: 'iara' });
    assert.equal(ajudanteDeFora.status, 403, JSON.stringify(ajudanteDeFora.dados));

    const iniciou = await req(`/auditorias/${auditoriaId}/areas/${setor.c4}/iniciar`, { metodo: 'POST', como: 'gerson' });
    assert.equal(iniciou.status, 200, JSON.stringify(iniciou.dados));
    const bipou = await bipar('gerson', setor.c4, `SB-${sufixo}`, 1);
    assert.equal(bipou.dados.aceitos.length, 1, JSON.stringify(bipou.dados));

    const { rows } = await query(
      "SELECT papel FROM auditoria_participantes WHERE auditoria_id = $1 AND usuario_id = $2 AND ativo",
      [auditoriaId, usuarios.gerson.id],
    );
    assert.deepEqual(rows.map((r) => r.papel), ['GESTOR']);

    const painel = await req(`/auditorias/${auditoriaId}/contagem?area_id=${setor.c4}`, { como: 'gerson' });
    assert.equal(painel.dados.ultimas_leituras[0].usuario_gestor, true, 'leitura marcada como de gestor');
  });

  it('QR code é ignorado em silêncio: não grava nem vira pendência', async () => {
    const r = await bipar('ana', setor.c3, 'https://example.com/p/123');
    assert.equal(r.status, 207);
    assert.equal(r.dados.aceitos.length, 0);
    assert.equal(r.dados.rejeitados.length, 0);
    assert.equal(r.dados.ignorados.length, 1);
    const { rows } = await query(
      "SELECT count(*)::int AS n FROM auditoria_scans WHERE auditoria_id = $1 AND codigo_lido LIKE 'http%'", [auditoriaId],
    );
    assert.equal(rows[0].n, 0);
  });

  it('apagar o setor leva junto tudo que foi bipado nele (RN-64), sem tocar nos outros', async () => {
    const criado = await req(`/auditorias/${auditoriaId}/areas`, { metodo: 'POST', como: 'ana', corpo: { nome: `Apagar ${sufixo}` } });
    assert.equal(criado.status, 201, JSON.stringify(criado.dados));
    const alvo = criado.dados.data.find((a) => a.nome === `Apagar ${sufixo}`).id;
    const bipou = await bipar('ana', alvo, `SB-${sufixo}`, 2);
    assert.equal(bipou.dados.aceitos.length, 1, JSON.stringify(bipou.dados));

    const contar = (area) => query(
      'SELECT (SELECT count(*)::int FROM auditoria_scans WHERE area_id = $1) AS scans, (SELECT count(*)::int FROM auditoria_contagem_itens WHERE area_id = $1) AS itens',
      [area],
    ).then((r) => r.rows[0]);
    assert.deepEqual(await contar(alvo), { scans: 1, itens: 1 });
    const outroAntes = await contar(setor.c3);

    // Fora da operação de apagar o setor, a leitura continua imutável.
    await assert.rejects(query('DELETE FROM auditoria_scans WHERE area_id = $1', [alvo]), /SCAN_IMUTAVEL/);

    const r = await req(`/auditorias/${auditoriaId}/areas/${alvo}`, { metodo: 'DELETE', como: 'ana' });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.ok(!r.dados.data.some((a) => String(a.id) === String(alvo)), 'o setor saiu da lista');
    assert.deepEqual(await contar(alvo), { scans: 0, itens: 0 });
    assert.deepEqual(await contar(setor.c3), outroAntes, 'os outros setores ficaram como estavam');

    const { rows: [log] } = await query(
      "SELECT contexto FROM audit_logs WHERE entidade = 'auditoria_areas' AND entidade_id = $1 AND acao = 'EXCLUIR'", [alvo],
    );
    assert.equal(log.contexto.leituras_apagadas, 1);
  });

  it('"apagar histórico": cada um apaga o seu; apagar o dos outros é de quem responde pela contagem (Gestor e Auditor, RN-58)', async () => {
    // A Helena (Ajudante) não tem `auditoria.finalizar_contagem`: só apaga o que ela bipou.
    const outros = await req(`/auditorias/${auditoriaId}/contagem/estornar-lote`, {
      metodo: 'POST', como: 'helena', corpo: { area_id: setor.c3, todos: true, motivo: 'Recomeçar' },
    });
    assert.equal(outros.status, 403, JSON.stringify(outros.dados));

    const meu = await req(`/auditorias/${auditoriaId}/contagem/estornar-lote`, {
      metodo: 'POST', como: 'bruno', corpo: { area_id: setor.c3, motivo: 'Bipei no setor errado' },
    });
    assert.equal(meu.status, 200, JSON.stringify(meu.dados));
    assert.equal(meu.dados.estornadas, 1);

    // Nada apagado de verdade: a leitura ficou ESTORNADA e ganhou o negativo.
    const { rows } = await query(
      `SELECT status, quantidade::float8 AS q FROM auditoria_scans
        WHERE contagem_id = $1 AND area_id = $2 AND usuario_id = $3 ORDER BY id`,
      [contagemId, setor.c3, usuarios.bruno.id],
    );
    assert.deepEqual(rows.map((x) => `${x.status}:${x.q}`), ['ESTORNADO:2', 'APLICADO:-2']);

    const painel = await req(`/auditorias/${auditoriaId}/contagem?area_id=${setor.c3}`, { como: 'bruno' });
    assert.equal(painel.dados.meu_total.unidades_setor, 0);
  });

  it('o setor fecha quando todas as partes terminam, e aí não aceita mais leitura', async () => {
    const ana = await req(`/auditorias/${auditoriaId}/areas/${setor.c3}/concluir`, { metodo: 'POST', como: 'ana' });
    assert.equal(ana.status, 200, JSON.stringify(ana.dados));
    assert.equal(ana.dados.data.find((a) => String(a.id) === String(setor.c3)).status, 'EM_CONTAGEM', 'o Bruno não terminou');

    // A Ana volta a bipar no setor ainda aberto: a parte dela reabre.
    const voltou = await bipar('ana', setor.c3, `SB-${sufixo}`, 1);
    assert.equal(voltou.dados.aceitos.length, 1);
    await req(`/auditorias/${auditoriaId}/areas/${setor.c3}/concluir`, { metodo: 'POST', como: 'ana' });

    const bruno = await req(`/auditorias/${auditoriaId}/areas/${setor.c3}/concluir`, { metodo: 'POST', como: 'bruno' });
    assert.equal(bruno.dados.data.find((a) => String(a.id) === String(setor.c3)).status, 'CONCLUIDA');

    const depois = await bipar('davi', setor.c3, `SB-${sufixo}`);
    assert.ok([403, 207].includes(depois.status));
    if (depois.status === 207) assert.equal(depois.dados.rejeitados[0].codigo, 'SETOR_CONCLUIDO');
  });

  it('"Pausar" do auditor pausa só ele; pausar a auditoria inteira é de quem conduz (Gestor e Auditor, RN-58), não do Ajudante', async () => {
    const pausou = await req(`/auditorias/${auditoriaId}/contagem/minha-pausa`, { metodo: 'POST', como: 'ana' });
    assert.equal(pausou.status, 200, JSON.stringify(pausou.dados));
    const colega = await bipar('bruno', setor.c4, `SB-${sufixo}`);
    assert.equal(colega.dados.aceitos.length, 1, 'o Bruno continua bipando');
    await req(`/auditorias/${auditoriaId}/contagem/minha-pausa`, { metodo: 'DELETE', como: 'ana' });

    const ajudante = await req(`/auditorias/${auditoriaId}/contagem/pausar`, { metodo: 'POST', como: 'helena' });
    assert.equal(ajudante.status, 403, JSON.stringify(ajudante.dados));

    const auditor = await req(`/auditorias/${auditoriaId}/contagem/pausar`, { metodo: 'POST', como: 'ana' });
    assert.equal(auditor.status, 200, JSON.stringify(auditor.dados));
    const retomou = await req(`/auditorias/${auditoriaId}/contagem/retomar`, { metodo: 'POST', como: 'ana' });
    assert.equal(retomou.status, 200, JSON.stringify(retomou.dados));
  });

  it('sem cadastro: quem bipou comenta e sugere; vincular é de quem responde pela contagem, não do Ajudante', async () => {
    const codigo = `NOTA-${sufixo}`;
    const lida = await bipar('gestor', setor.c4, codigo, 1);
    const uuid = lida.dados.aceitos[0];
    const rota = `/auditorias/${auditoriaId}/contagem/scans/${uuid}/nota`;

    const vazia = await req(rota, { metodo: 'POST', corpo: {} });
    assert.equal(vazia.status, 400);
    const outraPessoa = await req(rota, { metodo: 'POST', como: 'ana', corpo: { observacao: 'Não fui eu' } });
    assert.equal(outraPessoa.status, 403);
    const inexistente = await req(rota, { metodo: 'POST', corpo: { produto_sugerido_id: '999999999' } });
    assert.equal(inexistente.status, 404);

    const nota = await req(rota, {
      metodo: 'POST', corpo: { observacao: 'Caixa azul, gôndola 3', produto_sugerido_id: produtoBipado },
    });
    assert.equal(nota.status, 201, JSON.stringify(nota.dados));
    // O aparelho reenvia: a mesma nota, sem perder o que já foi dito.
    await req(rota, { metodo: 'POST', corpo: { produto_sugerido_id: produtoBipado } });

    const fila = await req(`/auditorias/${auditoriaId}/contagem/pendencias`);
    const grupo = fila.dados.data.find((p) => p.codigo_lido === codigo);
    assert.equal(grupo.notas.length, 1);
    assert.equal(grupo.notas[0].observacao, 'Caixa azul, gôndola 3');
    assert.equal(String(grupo.notas[0].produto_sugerido.id), String(produtoBipado));

    const leitura = await query('SELECT produto_id, status FROM auditoria_scans WHERE client_uuid = $1', [uuid]);
    assert.equal(leitura.rows[0].produto_id, null, 'sugerir não vincula');
    assert.equal(leitura.rows[0].status, 'PRODUTO_NAO_ENCONTRADO');

    // `auditoria.finalizar_contagem` (Gestor e Auditor, RN-58) vincula; o Ajudante, não.
    const ajudanteVincula = await req(`/auditorias/${auditoriaId}/contagem/pendencias/${grupo.primeiro_scan_id}/vincular`, {
      metodo: 'POST', como: 'helena', corpo: { produto_id: produtoBipado },
    });
    assert.equal(ajudanteVincula.status, 403, JSON.stringify(ajudanteVincula.dados));

    const descarte = await req(`/auditorias/${auditoriaId}/contagem/pendencias/${grupo.primeiro_scan_id}/descartar`, {
      metodo: 'POST', corpo: { motivo: 'Só para o teste' },
    });
    assert.equal(descarte.status, 200, JSON.stringify(descarte.dados));
  });

  it('encerrar não abre recontagem por bipagem: a auditoria para nas divergências', async () => {
    // Código sem cadastro não segura o gestor: encerra e a leitura segue na fila.
    const codigoSemCadastro = `SEMCAD-${sufixo}`;
    const lida = await bipar('gestor', setor.c4, codigoSemCadastro, 1);
    assert.equal(lida.dados.aceitos.length, 1, JSON.stringify(lida.dados));

    const confirmado = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, {
      metodo: 'POST', corpo: { fechar_setores_abertos: true },
    });
    assert.equal(confirmado.status, 200, JSON.stringify(confirmado.dados));
    assert.equal(confirmado.dados.recontagem_gerada, null);
    assert.equal(confirmado.dados.auditoria.status, 'CONTAGEM_FINALIZADA');

    const { rows: naFila } = await query(
      `SELECT id FROM auditoria_scans WHERE auditoria_id = $1 AND codigo_lido = $2 AND status = 'PRODUTO_NAO_ENCONTRADO'`,
      [auditoriaId, codigoSemCadastro],
    );
    assert.equal(naFila.length, 1, 'a leitura não se perde');
    const trilha = await query(
      `SELECT valores_novos FROM audit_logs WHERE auditoria_id = $1 AND entidade = 'auditoria_contagens'
        AND valores_novos ? 'encerrada_com_leituras_nao_resolvidas'`,
      [auditoriaId],
    );
    assert.equal(trilha.rows[0].valores_novos.encerrada_com_leituras_nao_resolvidas, 1);

    // Continua sendo tratada depois: fechar a auditoria segue exigindo isso (RN-30).
    const descarte = await req(`/auditorias/${auditoriaId}/contagem/pendencias/${naFila[0].id}/descartar`, {
      metodo: 'POST', corpo: { motivo: 'Etiqueta de outro produto' },
    });
    assert.equal(descarte.status, 200, JSON.stringify(descarte.dados));

    const gerar = await req(`/auditorias/${auditoriaId}/recontagem`, { metodo: 'POST', corpo: { itens: [produtoBipado] } });
    assert.equal(gerar.status, 422);
    assert.equal(gerar.dados.error.codigo, 'RECONTAGEM_POR_EDICAO');

    // A SKU nunca bipada continua virando falta (o zero da área padrão segue lá).
    const { rows } = await query(
      'SELECT quantidade_final::float8 AS q FROM auditoria_itens_resultado WHERE auditoria_id = $1 AND produto_id = $2',
      [auditoriaId, produtoNuncaBipado],
    );
    assert.equal(rows[0].q, 0);
  });

  it('recontagem por edição: o auditor vê a divergência e corrige a quantidade', async () => {
    const lista = await req(`/auditorias/${auditoriaId}/divergencias`, { como: 'ana' });
    assert.equal(lista.status, 200, JSON.stringify(lista.dados));
    const esmalte = lista.dados.data.find((l) => l.produto.id === String(produtoNuncaBipado));
    assert.equal(Number(esmalte.teorico.quantidade_teorica_ajustada), 5);
    assert.equal(Number(esmalte.contagens.final), 0);

    const negativo = await req(`/auditorias/${auditoriaId}/itens/${produtoNuncaBipado}/quantidade`, {
      metodo: 'PUT', como: 'ana', corpo: { setores: [{ area_id: setor.c3, quantidade: -1 }] },
    });
    assert.equal(negativo.status, 400);

    // Desde 24/11/2026 o corpo traz o total (`quantidade`) OU os setores (`setores`), nunca os dois
    // nem nenhum. Com setores, cada um precisa ser um setor contado.
    const semNada = await req(`/auditorias/${auditoriaId}/itens/${produtoNuncaBipado}/quantidade`, {
      metodo: 'PUT', como: 'ana', corpo: { motivo: 'sem quantidade' },
    });
    assert.equal(semNada.status, 400, JSON.stringify(semNada.dados));
    const osDois = await req(`/auditorias/${auditoriaId}/itens/${produtoNuncaBipado}/quantidade`, {
      metodo: 'PUT', como: 'ana', corpo: { quantidade: 5, setores: [{ area_id: setor.c3, quantidade: 5 }] },
    });
    assert.equal(osDois.status, 400, JSON.stringify(osDois.dados));
    const setorFalso = await req(`/auditorias/${auditoriaId}/itens/${produtoNuncaBipado}/quantidade`, {
      metodo: 'PUT', como: 'ana', corpo: { setores: [{ area_id: '999999999', quantidade: 5 }] },
    });
    assert.equal(setorFalso.status, 422, JSON.stringify(setorFalso.dados));
    assert.equal(setorFalso.dados.error.codigo, 'SETOR_INVALIDO');
    const repetido = await req(`/auditorias/${auditoriaId}/itens/${produtoNuncaBipado}/quantidade`, {
      metodo: 'PUT', como: 'ana',
      corpo: { setores: [{ area_id: setor.c3, quantidade: 2 }, { area_id: setor.c3, quantidade: 3 }] },
    });
    assert.equal(repetido.status, 422, JSON.stringify(repetido.dados));
    assert.equal(repetido.dados.error.codigo, 'SETOR_REPETIDO');
    const contados = await req(`/auditorias/${auditoriaId}/divergencias/setores?produto_id=${produtoBipado}`, { como: 'ana' });
    assert.equal(contados.status, 200, JSON.stringify(contados.dados));
    const c3 = contados.dados.data.find((x) => String(x.id) === String(setor.c3));
    assert.ok(c3, 'o setor contado está na lista');
    const { rows: [liquido] } = await query(
      `SELECT COALESCE(SUM(quantidade_aplicada), 0)::float8 AS n FROM auditoria_scans
        WHERE auditoria_id = $1 AND area_id = $2 AND produto_id = $3 AND status IN ('APLICADO','ESTORNADO')`,
      [auditoriaId, setor.c3, produtoBipado],
    );
    assert.ok(liquido.n > 0);
    assert.equal(Number(c3.bipado), liquido.n, 'traz o que o produto teve nesse setor na contagem normal');

    const r = await req(`/auditorias/${auditoriaId}/itens/${produtoNuncaBipado}/quantidade`, {
      metodo: 'PUT', como: 'ana', corpo: {
        setores: [{ area_id: setor.c3, quantidade: 3 }, { area_id: setor.c4, quantidade: 2 }],
        motivo: 'Achei na prateleira de cima',
      },
    });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(Number(r.dados.item.contagens.final), 5);
    assert.equal(Number(r.dados.item.contagens.ajustada), 5);
    assert.equal(Number(r.dados.item.divergencia.quantidade), 0);
    assert.equal(r.dados.item.classificacao, 'CONFORME');

    // Continua na lista (foi editado), e o detalhe traz o histórico da edição.
    const depois = await req(`/auditorias/${auditoriaId}/divergencias`, { como: 'ana' });
    assert.ok(depois.dados.data.some((l) => l.produto.id === String(produtoNuncaBipado)));
    const item = await req(`/auditorias/${auditoriaId}/itens/${produtoNuncaBipado}`, { como: 'ana' });
    assert.equal(item.dados.ajustes.length, 1);
    assert.equal(Number(item.dados.ajustes[0].quantidade_anterior), 0);
    assert.equal(item.dados.ajustes[0].motivo, 'Achei na prateleira de cima');
    assert.deepEqual(
      // Na ordem da lista de setores (RN-59: o setor mais novo, o "4", vem acima).
      item.dados.ajustes[0].setores.map((x) => [x.nome, Number(x.quantidade)]).sort(),
      [['3', 3], ['4', 2]],
      'o ajuste guarda cada setor onde foi encontrado, com a quantidade',
    );

    // As leituras não mudaram: o ajuste fica ao lado delas.
    const { rows } = await query(
      'SELECT count(*)::int AS n FROM auditoria_scans WHERE auditoria_id = $1 AND produto_id = $2',
      [auditoriaId, produtoNuncaBipado],
    );
    assert.equal(rows[0].n, 0);

    // O relatório completo abre para quem tem `auditoria.analisar` (Auditor desde a RN-58); só
    // quem conta (Ajudante) fica de fora. A contagem já foi encerrada: não é a janela cega da RN-07.
    const resultado = await req(`/auditorias/${auditoriaId}/resultado`, { como: 'ana' });
    assert.equal(resultado.status, 200, JSON.stringify(resultado.dados));
    const doAjudante = await req(`/auditorias/${auditoriaId}/resultado`, { como: 'helena' });
    assert.equal(doAjudante.status, 403, JSON.stringify(doAjudante.dados));
  });

  it('o mapeamento sai do fim da contagem em diante (parcial), e lista SKU × auditor × coluna × linha', async () => {
    // Durante a contagem ainda não há resultado apurado.
    const { rows: [{ status: statusAtual }] } = await query('SELECT status FROM auditorias WHERE id = $1', [auditoriaId]);
    await query("UPDATE auditorias SET status = 'EM_CONTAGEM' WHERE id = $1", [auditoriaId]);
    const cedo = await req(`/auditorias/${auditoriaId}/mapeamento.xlsx`);
    await query('UPDATE auditorias SET status = $2 WHERE id = $1', [auditoriaId, statusAtual]);
    assert.equal(cedo.status, 422);
    assert.equal(cedo.dados.error.codigo, 'MAPEAMENTO_SEM_APURACAO');

    const { default: scanRepo } = await import('../../src/repositories/scan.repository.js');
    const linhas = await scanRepo.mapeamentoDaAuditoria(auditoriaId);
    const chave = (l) => `${l.sku}|${l.auditor}|${l.coluna}|${l.linha ?? ''}`;
    assert.deepEqual(linhas.map(chave).sort(), [
      `SB-${sufixo}|Pessoa ana|3|1`,
      `SB-${sufixo}|Pessoa bruno|4|`,
      `SB-${sufixo}|Pessoa gestor|4|`,
      `SB-${sufixo}|Pessoa gerson|4|`,
    ].sort(), 'o Bruno apagou o que bipou na coluna 3; o esmalte nunca foi bipado');
  });

  it('finalizada: o mapeamento traz saldo, bipado, divergência e quem bipou onde — na tela e na planilha', async () => {
    // Antes de finalizar já sai, marcado como parcial: a equipe o usa para ir atrás das divergências.
    const cedo = await req(`/auditorias/${auditoriaId}/mapeamento`);
    assert.equal(cedo.status, 200, JSON.stringify(cedo.dados));
    assert.equal(cedo.dados.auditoria.parcial, true);
    assert.notEqual(cedo.dados.auditoria.status, 'FINALIZADA');

    await query("UPDATE auditorias SET status = 'FINALIZADA', finalizada_em = now() WHERE id = $1", [auditoriaId]);

    // O auditor da equipe também consulta (mesma permissão das divergências).
    const r = await req(`/auditorias/${auditoriaId}/mapeamento`, { como: 'ana' });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.auditoria.numero.startsWith('AUD-'), true);
    assert.equal(r.dados.auditoria.setores_livres, true);
    assert.equal(r.dados.auditoria.parcial, false);
    assert.equal(r.dados.auditoria.status, 'FINALIZADA');

    const perfume = r.dados.itens.find((i) => i.sku === `SB-${sufixo}`);
    assert.equal(perfume.saldo_importado, 10);
    assert.equal(perfume.total_bipado, 7);
    assert.equal(perfume.divergencia, -3, 'a divergência é a do resultado apurado (final − teórico)');
    assert.equal(perfume.observacao, null, 'sem movimentação nem edição, nada a explicar');
    assert.deepEqual(
      perfume.leituras.map((l) => `${l.auditor}|${l.coluna}|${l.linha ?? ''}|${l.unidades}`),
      ['Pessoa ana|3|1|4', 'Pessoa bruno|4||1', 'Pessoa gerson|4||1', 'Pessoa gestor|4||1'],
      'o que o Bruno bipou e apagou na coluna 3 não conta; quem bipou mais de uma vez soma',
    );

    // O esmalte nunca foi bipado, mas a quantidade foi editada para 5 (RN-49): conforme, com o porquê.
    // Desde 24/11/2026 o mapeamento mostra a quantidade editada como total bipado (é ela que vale),
    // enquanto `leituras` segue só com o que as pessoas biparam.
    const esmalte = r.dados.itens.find((i) => i.sku === `SN-${sufixo}`);
    assert.equal(esmalte.saldo_importado, 5);
    assert.equal(esmalte.total_bipado, 5);
    assert.equal(esmalte.divergencia, 0);
    assert.deepEqual(esmalte.leituras, []);
    assert.match(esmalte.observacao, /Quantidade editada para 5/);

    assert.deepEqual(r.dados.totais, {
      saldo_importado: 15, total_bipado: 12, faltas: -3, sobras: 0,
      skus_no_saldo: 2, skus_bipados: 2, skus_com_falta: 1, skus_com_sobra: 0,
    });

    // A planilha mostra o mesmo.
    const resposta = await fetch(`${base}/auditorias/${auditoriaId}/mapeamento.xlsx`, {
      headers: { Authorization: `Bearer ${tokens.ana}` },
    });
    assert.equal(resposta.status, 200);
    assert.match(resposta.headers.get('content-type'), /spreadsheetml/);
    const livro = new ExcelJS.Workbook();
    await livro.xlsx.load(Buffer.from(await resposta.arrayBuffer()));
    const aba = livro.getWorksheet('Gerenciamento');
    const valor = (linha, coluna) => aba.getRow(linha).getCell(coluna).value;

    assert.deepEqual([3, 4, 5, 6].map((c) => valor(1, c)), [
      'Saldo importado', 'Total bipado', 'Faltas (1 SKUs)', 'Sobras (0 SKUs)',
    ]);
    assert.deepEqual([3, 4, 5, 6].map((c) => valor(2, c)), [15, 12, -3, 0], 'o total da auditoria fica no topo');
    assert.equal(valor(4, 1), 'SKU / auditor / setor');

    const linhaDoSku = (sku) => {
      let achada = null;
      aba.eachRow((linha, n) => { if (n > 4 && linha.getCell(1).value === sku) achada = n; });
      return achada;
    };
    const nPerfume = linhaDoSku(`SB-${sufixo}`);
    assert.deepEqual([3, 4, 5].map((c) => valor(nPerfume, c)), [10, 7, -3]);
    assert.deepEqual(
      [1, 2, 3, 4, 5, 6].map((n) => [valor(nPerfume + n, 1), valor(nPerfume + n, 4), aba.getRow(nPerfume + n).outlineLevel]),
      [
        // RN-63 (nome do setor único): o rótulo é o nome do setor, sem o prefixo "Coluna".
        ['Pessoa ana', 4, 1], ['3 · Linha 1', 4, 2],
        ['Pessoa bruno', 1, 1], ['4', 1, 2],
        ['Pessoa gerson', 1, 1], ['4', 1, 2],
      ],
      'SKU → auditor → setor, em níveis',
    );

    const nEsmalte = linhaDoSku(`SN-${sufixo}`);
    assert.deepEqual([3, 4, 5].map((c) => valor(nEsmalte, c)), [5, 5, 0]);
    assert.match(valor(nEsmalte, 6), /Quantidade editada para 5/);
    assert.equal(valor(nEsmalte + 1, 1), 'ninguém bipou este SKU');

    // Baixar a planilha é um evento da trilha; consultar na tela não é.
    const { rows } = await query(
      "SELECT contexto FROM audit_logs WHERE auditoria_id = $1 AND acao = 'EXPORTAR'", [auditoriaId],
    );
    assert.equal(rows.length, 1);
    assert.deepEqual(
      [rows[0].contexto.relatorio, rows[0].contexto.formato, rows[0].contexto.linhas],
      ['mapeamento', 'xlsx', 2],
    );
  });
});
