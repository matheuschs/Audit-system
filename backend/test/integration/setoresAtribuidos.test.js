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
 * Setores atribuídos (migration 041) — as regras decididas pelo usuário em
 * 29/10/2026, contra o banco de verdade:
 * - só os setores são contados (sem "Loja (geral)");
 * - vários auditores por setor, vários setores por auditor, cada um só vê e
 *   só bipa nos seus, sem sequência;
 * - o setor fecha quando TODOS os seus auditores terminarem, e setor
 *   terminado nunca aceita leitura;
 * - depois do início, só a troca de auditor (com motivo);
 * - o Gestor finaliza com setor aberto só com confirmação;
 * - a recontagem vai para os setores em que a SKU foi bipada; a que não foi
 *   bipada em lugar nenhum vai para todos os setores.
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
const setor = {};        // nome → id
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
    [`Auditor ${apelido}`, email, await hashSenha(SENHA)],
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

function hojeISO() {
  const d = new Date();
  const dois = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`;
}

function lote(areaId, codigo, quantidade = 1) {
  return {
    contagem_id: contagemId,
    ...(areaId ? { area_id: areaId } : {}),
    dispositivo_id: `teste-${sufixo}`,
    scans: [{ client_uuid: randomUUID(), codigo_lido: codigo, quantidade, tipo_entrada: 'SCANNER', lido_em: new Date().toISOString() }],
  };
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  await criarUsuario('gestor', PERFIS.ADMIN);
  // `elena` nasce AUDITOR de escopo GLOBAL e NUNCA entra na equipe: é quem
  // prova que escopo não substitui participação (RN-47, trava de equipe).
  for (const apelido of ['ana', 'bruno', 'carla', 'davi', 'elena']) await criarUsuario(apelido, PERFIS.AUDITOR);
  // `helena` só conta (Ajudante): não tem `auditoria.pausar` nem as demais permissões do RN-58.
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

describe('setores atribuídos', () => {
  it('o cadastro aceita setor SEM auditor e a auditoria nasce com setores livres', async () => {
    const r = await req('/auditorias', {
      metodo: 'POST',
      corpo: {
        // Hoje: "Minhas auditorias" agrupa em HOJE pela data prevista, e uma data fixa envelhece
        // para ATRASADA (a `grupo` do SQL compara com CURRENT_DATE).
        loja_id: lojaId, data_prevista: hojeISO(),
        setores: [
          // Ana conta dois setores; Perfumaria tem dois auditores.
          { nome: 'Perfumaria', auditores: [usuarios.ana.id, usuarios.carla.id] },
          { nome: 'Depósito', auditores: [usuarios.bruno.id, usuarios.ana.id] },
          // Migration 043: o Gestor adianta o nome e deixa quem conta para a
          // contagem. Antes isto era recusado com 400.
          { nome: 'Vitrine' },
        ],
      },
    });
    assert.equal(r.status, 201, JSON.stringify(r.dados));
    auditoriaId = r.dados.id;
    criados.auditorias.push(auditoriaId);

    assert.equal(r.dados.setores_atribuidos, true);
    assert.equal(r.dados.setores_livres, true, 'auditoria nova nasce com setores livres');
    assert.equal(r.dados.usa_areas, true);
    assert.equal(r.dados.status, 'AGENDADA');
    assert.deepEqual(r.dados.areas.map((a) => a.nome), ['Perfumaria', 'Depósito', 'Vitrine']);
    assert.ok(r.dados.areas.every((a) => !a.padrao));
    assert.deepEqual(r.dados.areas.map((a) => a.codigo), ['S01', 'S02', 'S03']);
    for (const a of r.dados.areas) setor[a.nome] = a.id;
    assert.equal(r.dados.areas[0].auditores.length, 2);
    assert.deepEqual(r.dados.areas[2].auditores, [], 'Vitrine fica sem auditor até alguém contar');
  });

  it('setor sem auditor NÃO impede mais iniciar a contagem (migration 043)', async () => {
    const criado = await req(`/auditorias/${auditoriaId}/areas`, { metodo: 'POST', corpo: { nome: 'Cabelos' } });
    assert.equal(criado.status, 201, JSON.stringify(criado.dados));
    const cabelos = criado.dados.data.find((a) => a.nome === 'Cabelos');
    assert.equal(cabelos.codigo, 'S04');
    setor.Cabelos = cabelos.id;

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

    // Antes da 043 isto devolvia 422 SETOR_SEM_AUDITOR: Cabelos e Vitrine
    // estão sem ninguém. Agora a contagem começa assim mesmo — quem conta
    // cada setor se define na loja, no primeiro bip.
    const iniciou = await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });
    assert.equal(iniciou.status, 200, JSON.stringify(iniciou.dados));
    const painel = await req(`/auditorias/${auditoriaId}/contagem`);
    contagemId = painel.dados.contagem.id;
  });

  it('depois do início a lista de auditores do setor fica fixa', async () => {
    const r = await req(`/auditorias/${auditoriaId}/areas/${setor.Cabelos}/auditores`, {
      metodo: 'PUT', corpo: { usuario_ids: [usuarios.davi.id] },
    });
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'SETORES_FIXOS');
  });

  it('com setores livres todo auditor enxerga todos os setores, com a própria parte', async () => {
    // Antes da 043 o Bruno via só o Depósito. Esconder os setores do colega
    // obrigava a pedir que alguém "liberasse" o setor — a espera que a
    // mudança removeu. Ele continua vendo qual parte é dele.
    const bruno = await req(`/auditorias/${auditoriaId}/contagem`, { como: 'bruno' });
    assert.deepEqual(
      bruno.dados.areas.map((a) => a.nome).sort(),
      ['Cabelos', 'Depósito', 'Perfumaria', 'Vitrine'],
    );
    const deposito = bruno.dados.areas.find((a) => a.nome === 'Depósito');
    assert.equal(deposito.minha_parte, 'PENDENTE', 'a parte dele continua marcada');
    const perfumaria = bruno.dados.areas.find((a) => a.nome === 'Perfumaria');
    assert.equal(perfumaria.minha_parte, null, 'setor que ainda não é dele aparece sem parte');

    const gestor = await req(`/auditorias/${auditoriaId}/contagem`);
    assert.equal(gestor.dados.areas.length, 4);
    assert.ok(gestor.dados.areas.every((a) => !a.padrao));
  });

  it('"Minhas auditorias" traz as auditorias dele, com TODOS os setores e sem dado de contagem', async () => {
    const ana = await req('/auditorias/minhas', { como: 'ana' });
    assert.equal(ana.status, 200, JSON.stringify(ana.dados));
    const dela = ana.dados.data.find((a) => a.id === String(auditoriaId));
    assert.ok(dela, 'a auditoria aparece para a Ana');
    assert.equal(dela.grupo, 'HOJE', 'em contagem fora do prazo ou do dia entra em "hoje"/"atrasada"');
    // Setores livres: vêm todos. O Gestor adiantou a equipe destes dois no
    // cadastro, então a parte dela já existe só neles.
    assert.deepEqual(dela.meus_setores.map((s) => s.nome).sort(), ['Cabelos', 'Depósito', 'Perfumaria', 'Vitrine']);
    assert.deepEqual(
      dela.meus_setores.filter((s) => s.minha_parte === 'PENDENTE').map((s) => s.nome).sort(),
      ['Depósito', 'Perfumaria'],
    );
    // Contagem cega: nada de saldo, custo ou divergência na tela inicial.
    assert.ok(!JSON.stringify(ana.dados).match(/custo|saldo|divergen|esperad/i));

    // O Bruno também vê todos; a parte dele, só no Depósito.
    const bruno = await req('/auditorias/minhas', { como: 'bruno' });
    const doBruno = bruno.dados.data.find((a) => a.id === String(auditoriaId));
    assert.equal(doBruno.meus_setores.length, 4);
    assert.deepEqual(doBruno.meus_setores.filter((s) => s.minha_parte).map((s) => s.nome), ['Depósito']);

    // Quem não está na equipe não vê a auditoria. A regra continua sendo o
    // vínculo de AUDITOR — o que mudou é que ter PARTE deixou de ser
    // exigido, senão quem ainda não bipou perderia a auditoria de vista.
    const davi = await req('/auditorias/minhas', { como: 'davi' });
    assert.ok(!davi.dados.data.some((a) => a.id === String(auditoriaId)));
  });

  it('bipar continua exigindo setor, mas qualquer auditor da equipe bipa em qualquer um', async () => {
    const semSetor = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST', como: 'ana', corpo: lote(null, `SB-${sufixo}`),
    });
    assert.equal(semSetor.dados.rejeitados[0].codigo, 'SETOR_OBRIGATORIO');

    // Antes da 043 isto era 403 SETOR_NAO_ATRIBUIDO — e, por ser 4xx, o
    // aplicativo tratava como erro definitivo e PARAVA a fila de envio do
    // aparelho. Agora a parte do Bruno na Perfumaria nasce neste bip.
    const outroSetor = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST', como: 'bruno', corpo: lote(setor.Perfumaria, `SB-${sufixo}`),
    });
    assert.equal(outroSetor.status, 207, JSON.stringify(outroSetor.dados));
    assert.equal(outroSetor.dados.aceitos.length, 1, JSON.stringify(outroSetor.dados));

    const comParte = await req(`/auditorias/${auditoriaId}/contagem`, { como: 'bruno' });
    assert.equal(
      comParte.dados.areas.find((a) => a.nome === 'Perfumaria').minha_parte,
      'EM_CONTAGEM',
      'a parte nasceu no primeiro bip e registra quem contou',
    );

    const ok = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST', como: 'ana', corpo: lote(setor.Perfumaria, `SB-${sufixo}`, 3),
    });
    assert.equal(ok.dados.aceitos.length, 1, JSON.stringify(ok.dados));
  });

  it('não há sequência: o Depósito começa antes da Perfumaria terminar', async () => {
    const r = await req(`/auditorias/${auditoriaId}/areas/${setor['Depósito']}/iniciar`, { metodo: 'POST', como: 'bruno' });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
  });

  it('"Pausar" do auditor pausa só ele: o colega continua bipando e a contagem segue aberta', async () => {
    const pausou = await req(`/auditorias/${auditoriaId}/contagem/minha-pausa`, { metodo: 'POST', como: 'ana' });
    assert.equal(pausou.status, 200, JSON.stringify(pausou.dados));
    assert.equal(pausou.dados.ativa, true);

    // Pausar de novo é idempotente: não abre uma segunda pausa nem outra linha na trilha.
    await req(`/auditorias/${auditoriaId}/contagem/minha-pausa`, { metodo: 'POST', como: 'ana' });
    const { rows: abertas } = await query(
      'SELECT count(*)::int AS n FROM auditoria_pausas_pessoais WHERE auditoria_id = $1 AND encerrada_em IS NULL',
      [auditoriaId],
    );
    assert.equal(abertas[0].n, 1);

    // O estado aparece no painel dela — e só no dela.
    const dela = await req(`/auditorias/${auditoriaId}/contagem`, { como: 'ana' });
    assert.equal(dela.dados.minha_pausa?.ativa, true);
    assert.equal(dela.dados.contagem.status, 'ABERTA', 'a contagem NÃO foi pausada');
    const doColega = await req(`/auditorias/${auditoriaId}/contagem`, { como: 'carla' });
    assert.equal(doColega.dados.minha_pausa, null);

    const colega = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST', como: 'carla', corpo: lote(setor.Perfumaria, `SB-${sufixo}`),
    });
    assert.equal(colega.dados.aceitos.length, 1, 'a Carla continua bipando');

    const retomou = await req(`/auditorias/${auditoriaId}/contagem/minha-pausa`, { metodo: 'DELETE', como: 'ana' });
    assert.equal(retomou.dados.ativa, false);
    const depois = await req(`/auditorias/${auditoriaId}/contagem`, { como: 'ana' });
    assert.equal(depois.dados.minha_pausa, null);

    // Na trilha: o par PAUSADA→ABERTA, marcado como pessoal e com a Ana como autora
    // (é o que o "Meu Desempenho" lê para descontar o tempo pausado).
    const { rows: trilha } = await query(
      `SELECT valores_anteriores->>'status' AS de, valores_novos->>'status' AS para,
              valores_novos->>'pessoal' AS pessoal, usuario_id::text AS autor
         FROM audit_logs
        WHERE auditoria_id = $1 AND entidade = 'auditoria_contagens' AND valores_novos ? 'pessoal'
        ORDER BY id`,
      [auditoriaId],
    );
    assert.deepEqual(trilha.map((t) => `${t.de}>${t.para}`), ['ABERTA>PAUSADA', 'PAUSADA>ABERTA']);
    assert.ok(trilha.every((t) => t.pessoal === 'true' && t.autor === usuarios.ana.id));

    // O que prova o desconto de tempo: a jornada recebe o par PAUSADA/RETOMADA
    // na linha do tempo da Ana (e de mais ninguém) — `calculo/jornada.js` já
    // transforma esse par em segundos de pausa.
    const { eventosDaAuditoria } = await import('../../src/repositories/jornada.repository.js');
    const eventos = await eventosDaAuditoria(auditoriaId);
    const pausasDaJornada = eventos.filter((e) => /^CONTAGEM_(PAUSADA|RETOMADA)$/.test(e.tipo));
    assert.deepEqual(pausasDaJornada.map((e) => e.tipo), ['CONTAGEM_PAUSADA', 'CONTAGEM_RETOMADA']);
    assert.ok(pausasDaJornada.every((e) => String(e.usuario_id) === usuarios.ana.id));
  });

  it('a pausa da auditoria inteira é de quem tem auditoria.pausar (Auditor e Gestor, RN-58), não de quem só conta', async () => {
    // RN-58 (23/11/2026): o Auditor conduz a auditoria e ganhou `auditoria.pausar`.
    // Quem só conta (Ajudante) continua sem ela.
    const ajudante = await req(`/auditorias/${auditoriaId}/contagem/pausar`, { metodo: 'POST', como: 'helena' });
    assert.equal(ajudante.status, 403, JSON.stringify(ajudante.dados));

    const auditor = await req(`/auditorias/${auditoriaId}/contagem/pausar`, { metodo: 'POST', como: 'ana' });
    assert.equal(auditor.status, 200, JSON.stringify(auditor.dados));
    // Com a contagem pausada, a pausa pessoal não faz sentido.
    const pessoal = await req(`/auditorias/${auditoriaId}/contagem/minha-pausa`, { metodo: 'POST', como: 'ana' });
    assert.equal(pessoal.status, 409);
    const retomou = await req(`/auditorias/${auditoriaId}/contagem/retomar`, { metodo: 'POST', como: 'ana' });
    assert.equal(retomou.status, 200, JSON.stringify(retomou.dados));

    // O Gestor faz o mesmo.
    const gestor = await req(`/auditorias/${auditoriaId}/contagem/pausar`, { metodo: 'POST' });
    assert.equal(gestor.status, 200, JSON.stringify(gestor.dados));
    const retomouGestor = await req(`/auditorias/${auditoriaId}/contagem/retomar`, { metodo: 'POST' });
    assert.equal(retomouGestor.status, 200);
  });

  it('o setor só fecha quando todos os auditores dele terminam, e não aceita mais leitura', async () => {
    const ana = await req(`/auditorias/${auditoriaId}/areas/${setor.Perfumaria}/concluir`, { metodo: 'POST', como: 'ana' });
    assert.equal(ana.status, 200, JSON.stringify(ana.dados));
    const perfumaria = ana.dados.data.find((a) => a.nome === 'Perfumaria');
    assert.equal(perfumaria.status, 'EM_CONTAGEM', 'Carla e Bruno ainda não terminaram');
    // Com setores livres a resposta traz TODOS os setores; o que diz o que é
    // dela é `minha_parte`, não a presença na lista.
    assert.deepEqual(
      ana.dados.data.map((a) => a.nome).sort(),
      ['Cabelos', 'Depósito', 'Perfumaria', 'Vitrine'],
    );

    // O setor ainda está aberto: voltar a bipar reabre a parte dela (RN-48).
    const depoisDeTerminar = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST', como: 'ana', corpo: lote(setor.Perfumaria, `SB-${sufixo}`),
    });
    assert.equal(depoisDeTerminar.dados.aceitos.length, 1, JSON.stringify(depoisDeTerminar.dados));
    await req(`/auditorias/${auditoriaId}/areas/${setor.Perfumaria}/concluir`, { metodo: 'POST', como: 'ana' });

    const carla = await req(`/auditorias/${auditoriaId}/areas/${setor.Perfumaria}/concluir`, { metodo: 'POST', como: 'carla' });
    assert.equal(
      carla.dados.data.find((a) => a.nome === 'Perfumaria').status,
      'EM_CONTAGEM',
      'o Bruno ganhou parte na Perfumaria ao bipar nela, e ainda não terminou',
    );

    // O setor só fecha quando a ÚLTIMA parte ativa fecha — inclusive a que
    // nasceu sozinha, de quem passou por ali e bipou.
    const bruno = await req(`/auditorias/${auditoriaId}/areas/${setor.Perfumaria}/concluir`, { metodo: 'POST', como: 'bruno' });
    assert.equal(bruno.dados.data.find((a) => a.nome === 'Perfumaria').status, 'CONCLUIDA');

    // Setor fechado não aceita leitura direta...
    const fechado = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST', como: 'ana', corpo: lote(setor.Perfumaria, `SB-${sufixo}`),
    });
    assert.equal(fechado.dados.rejeitados[0].codigo, 'SETOR_CONCLUIDO');

    // ...mas "Revisar" reabre enquanto a contagem está aberta, e fecha de novo.
    const revisar = await req(`/auditorias/${auditoriaId}/areas/${setor.Perfumaria}/iniciar`, { metodo: 'POST', como: 'ana' });
    assert.equal(revisar.status, 200, JSON.stringify(revisar.dados));
    assert.equal(revisar.dados.data.find((a) => a.nome === 'Perfumaria').status, 'EM_CONTAGEM');
    const denovo = await req(`/auditorias/${auditoriaId}/areas/${setor.Perfumaria}/concluir`, { metodo: 'POST', como: 'ana' });
    assert.equal(denovo.dados.data.find((a) => a.nome === 'Perfumaria').status, 'CONCLUIDA');
  });

  it('a troca de auditor passa o setor para quem entra, registra o motivo e recusa trocar a pessoa por ela mesma', async () => {
    // O motivo é opcional desde 30/11/2026 (RN-57: não se exige texto). O que continua
    // inválido é quem sai e quem entra serem a mesma pessoa.
    const mesmaPessoa = await req(`/auditorias/${auditoriaId}/areas/${setor['Depósito']}/trocar-auditor`, {
      metodo: 'POST', corpo: { sai_usuario_id: usuarios.bruno.id, entra_usuario_id: usuarios.bruno.id },
    });
    assert.equal(mesmaPessoa.status, 400, JSON.stringify(mesmaPessoa.dados));

    const troca = await req(`/auditorias/${auditoriaId}/areas/${setor['Depósito']}/trocar-auditor`, {
      metodo: 'POST', corpo: { sai_usuario_id: usuarios.bruno.id, entra_usuario_id: usuarios.davi.id, motivo: 'Bruno faltou por motivo de saúde' },
    });
    assert.equal(troca.status, 200, JSON.stringify(troca.dados));

    // Consequência da decisão "setor aberto" (043): a troca REGISTRA quem
    // saiu e por quê, mas não vira tranca — se o Bruno voltar e bipar, a
    // parte dele renasce. A linha desativada fica de prova na trilha, e é
    // isso que o relatório lê. No modelo atribuído isto era 403.
    const bruno = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST', como: 'bruno', corpo: lote(setor['Depósito'], `SB-${sufixo}`),
    });
    assert.equal(bruno.status, 207, JSON.stringify(bruno.dados));
    const davi = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST', como: 'davi', corpo: lote(setor['Depósito'], `SB-${sufixo}`, 2),
    });
    assert.equal(davi.dados.aceitos.length, 1);

    const { rows } = await query(
      `SELECT motivo_substituicao FROM auditoria_area_auditores
        WHERE area_id = $1 AND usuario_id = $2 AND NOT ativo`,
      [setor['Depósito'], usuarios.bruno.id],
    );
    assert.equal(rows[0].motivo_substituicao, 'Bruno faltou por motivo de saúde');
  });

  it('finalizar com setor aberto exige confirmação e então fecha os abertos', async () => {
    const semConfirmar = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, { metodo: 'POST', corpo: {} });
    assert.equal(semConfirmar.status, 422);
    const pend = semConfirmar.dados.error.detalhes.pendencias.find((p) => p.codigo === 'AREAS_PENDENTES');
    // A Vitrine entra na lista: foi criada no cadastro sem auditor e ninguém
    // chegou a contá-la. É exatamente o caso que o modelo livre torna comum.
    assert.deepEqual(pend.detalhes.nomes.sort(), ['Cabelos', 'Depósito', 'Vitrine']);

    const confirmado = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, {
      metodo: 'POST', corpo: { fechar_setores_abertos: true },
    });
    assert.equal(confirmado.status, 200, JSON.stringify(confirmado.dados));
    // Os abertos fecharam como estavam, e isso ficou na trilha. (Se a
    // recontagem automática saiu, ela reabre em seguida só os setores que
    // receberam itens — é o teste seguinte.)
    const { rows } = await query(
      `SELECT valores_novos->'fechados_pelo_gestor' AS fechados FROM audit_logs
        WHERE auditoria_id = $1 AND valores_novos ? 'fechados_pelo_gestor'`,
      [auditoriaId],
    );
    assert.deepEqual(rows[0].fechados.sort(), ['Cabelos', 'Depósito', 'Vitrine']);

    // A SKU nunca bipada continua virando falta (o zero da área padrão segue lá).
    const { rows: r2 } = await query(
      'SELECT quantidade_final::float8 AS q FROM auditoria_itens_resultado WHERE auditoria_id = $1 AND produto_id = $2',
      [auditoriaId, produtoNuncaBipado],
    );
    assert.equal(r2[0].q, 0);
  });

  it('a prévia da recontagem lista os setores com seus auditores, sem gravar nada', async () => {
    const previa = await req(`/auditorias/${auditoriaId}/recontagem/previa`);
    assert.equal(previa.status, 200, JSON.stringify(previa.dados));
    assert.equal(previa.dados.setores_atribuidos, true);
    assert.deepEqual(
      previa.dados.setores.map((x) => x.nome).sort(),
      ['Cabelos', 'Depósito', 'Perfumaria', 'Vitrine'],
    );
    // A Vitrine nunca teve auditor: no modelo livre um setor pode chegar ao
    // fim sem ninguém atribuído, e a prévia precisa mostrá-lo assim mesmo.
    const comAuditor = previa.dados.setores.filter((x) => x.auditores.length >= 1);
    assert.ok(comAuditor.length >= 2, JSON.stringify(previa.dados.setores));
    assert.ok(Array.isArray(previa.dados.sem_setor));
  });

  it('a recontagem vai para os setores onde a SKU foi bipada; a nunca bipada, para todos', async () => {
    // Setores livres: a recontagem é a edição da quantidade (RN-49); não se
    // abre nova rodada de bipagem.
    const recusada = await req(`/auditorias/${auditoriaId}/recontagem`, {
      metodo: 'POST', corpo: { itens: [produtoBipado, produtoNuncaBipado] },
    });
    assert.equal(recusada.status, 422);
    assert.equal(recusada.dados.error.codigo, 'RECONTAGEM_POR_EDICAO');

    // O roteamento continua valendo para as auditorias de antes da 043, que
    // terminam na regra em que começaram: simula uma delas só neste passo.
    await query('UPDATE auditorias SET setores_livres = FALSE WHERE id = $1', [auditoriaId]);
    const gerada = await req(`/auditorias/${auditoriaId}/recontagem`, {
      metodo: 'POST', corpo: { itens: [produtoBipado, produtoNuncaBipado] },
    });
    await query('UPDATE auditorias SET setores_livres = TRUE WHERE id = $1', [auditoriaId]);
    assert.equal(gerada.status, 201, JSON.stringify(gerada.dados));
    const numero = gerada.dados.contagem.numero;

    const { rows } = await query(
      `SELECT ci.produto_id::text, ar.nome
         FROM auditoria_contagem_itens ci
         JOIN auditoria_contagens c ON c.id = ci.contagem_id
         JOIN auditoria_areas ar ON ar.id = ci.area_id
        WHERE c.auditoria_id = $1 AND c.numero = $2`,
      [auditoriaId, numero],
    );
    const onde = (produto) => rows.filter((x) => x.produto_id === String(produto)).map((x) => x.nome).sort();
    assert.deepEqual(onde(produtoBipado), ['Depósito', 'Perfumaria']);
    // A que nunca foi bipada volta para TODOS os setores — agora são quatro.
    assert.deepEqual(onde(produtoNuncaBipado), ['Cabelos', 'Depósito', 'Perfumaria', 'Vitrine']);

    // A lista do auditor continua CEGA (só nome e código), mas com setores
    // livres ela não é mais recortada por "setor meu": todo mundo vê todos os
    // setores que têm item a recontar, e pega o que estiver mais perto.
    const ana = await req(`/auditorias/${auditoriaId}/contagem/recontagem`, { como: 'ana' });
    assert.equal(ana.status, 200, JSON.stringify(ana.dados));
    assert.equal(ana.dados.contagem.numero, 2);
    assert.deepEqual(
      ana.dados.setores.map((s) => s.nome).sort(),
      ['Cabelos', 'Depósito', 'Perfumaria', 'Vitrine'],
    );
    const dela = ana.dados.setores.find((s) => s.nome === 'Perfumaria');
    assert.deepEqual(dela.itens.map((i) => i.codigo).sort(), [`SB-${sufixo}`, `SN-${sufixo}`].sort());
    assert.ok(dela.itens.every((i) => i.contado === false));
    assert.ok(!JSON.stringify(ana.dados).match(/custo|saldo|quantidade|divergen|esperad/i), 'lista cega');

    // Mesmo o Bruno, trocado no Depósito, enxerga a recontagem: no modelo
    // livre a troca é registro, não tranca.
    const bruno = await req(`/auditorias/${auditoriaId}/contagem/recontagem`, { como: 'bruno' });
    assert.equal(bruno.dados.setores.length, 4, JSON.stringify(bruno.dados.setores.map((x) => x.nome)));

    // Reabriu quem tem item: a parte do Davi no Depósito voltou a PENDENTE.
    const painelDavi = await req(`/auditorias/${auditoriaId}/contagem`, { como: 'davi' });
    assert.equal(painelDavi.dados.areas.find((a) => a.nome === 'Depósito').minha_parte, 'PENDENTE');
  });

  // --- setor criado na contagem (migration 043) --------------------------

  it('o Auditor cria o setor na hora de bipar, vira dono dele e já consegue contar', async () => {
    const criado = await req(`/auditorias/${auditoriaId}/setores`, {
      metodo: 'POST', como: 'carla', corpo: { nome: 'Gôndola do meio' },
    });
    assert.equal(criado.status, 201, JSON.stringify(criado.dados));
    assert.equal(criado.dados.nome, 'Gôndola do meio');
    assert.ok(criado.dados.codigo.startsWith('S'), 'o código é gerado, não digitado');
    setor['Gôndola do meio'] = criado.dados.id;

    // A parte nasce junto: o setor aparece para os colegas com dono, não órfão.
    const painel = await req(`/auditorias/${auditoriaId}/contagem`, { como: 'carla' });
    const novo = painel.dados.areas.find((a) => a.nome === 'Gôndola do meio');
    assert.equal(novo.minha_parte, 'PENDENTE');
    assert.deepEqual(novo.auditores.map((x) => x.nome), ['Auditor carla']);

    // E já aceita leitura, sem ninguém precisar atribuir nada. A contagem
    // vigente é relida aqui porque a auditoria já entrou em recontagem: o
    // setor criado durante a rodada 2 vale como qualquer outro.
    const painelAtual = await req(`/auditorias/${auditoriaId}/contagem`);
    const bipou = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST',
      como: 'carla',
      corpo: { ...lote(criado.dados.id, `SB-${sufixo}`), contagem_id: painelAtual.dados.contagem.id },
    });
    assert.equal(bipou.dados.aceitos.length, 1, JSON.stringify(bipou.dados));

    // A trilha registra que o setor nasceu durante a contagem.
    const { rows } = await query(
      `SELECT valores_novos FROM audit_logs
        WHERE auditoria_id = $1 AND entidade = 'auditoria_areas' AND entidade_id = $2`,
      [auditoriaId, criado.dados.id],
    );
    assert.equal(rows[0].valores_novos.criado_na_contagem, true);
  });

  it('quem só conta e não é da equipe não bipa nem cria setor; o Auditor de fora entra na equipe ao bipar (RN-58)', async () => {
    // A Helena é AJUDANTE com escopo GLOBAL: ela ALCANÇA esta loja, então passa por
    // `garantirAcesso`. No modelo atribuído a exigência de atribuição a barrava; ao abrir o
    // setor essa trava precisou virar explícita, senão qualquer ajudante da rede bipava em
    // qualquer auditoria e passava a constar como quem contou o setor.
    const painel = await req(`/auditorias/${auditoriaId}/contagem`);
    const contagemAtual = painel.dados?.contagem?.id;

    const bipou = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST',
      como: 'helena',
      corpo: { ...lote(setor.Perfumaria, `SB-${sufixo}`), contagem_id: contagemAtual },
    });
    assert.equal(bipou.status, 403, JSON.stringify(bipou.dados));
    assert.equal(bipou.dados.error.detalhes.codigo, 'SETOR_NAO_ATRIBUIDO');

    const criou = await req(`/auditorias/${auditoriaId}/setores`, {
      metodo: 'POST', como: 'helena', corpo: { nome: `Setor da Helena ${sufixo}` },
    });
    assert.equal(criou.status, 403, JSON.stringify(criou.dados));

    // E nenhuma parte foi criada em nome dela.
    const { rows } = await query(
      'SELECT 1 FROM auditoria_area_auditores WHERE auditoria_id = $1 AND usuario_id = $2',
      [auditoriaId, usuarios.helena.id],
    );
    assert.equal(rows.length, 0, 'não pode nascer parte para quem está fora da equipe');

    // RN-58: a Elena é AUDITOR e tem `auditoria.finalizar_contagem`, como o Gestor. Fora da
    // equipe, ela ENTRA como GESTOR ao bipar (com registro na trilha) e conta normalmente.
    const painelElena = await req(`/auditorias/${auditoriaId}/contagem`, { como: 'elena' });
    const entrou = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST',
      como: 'elena',
      corpo: { ...lote(setor.Perfumaria, `SB-${sufixo}`), contagem_id: painelElena.dados?.contagem?.id },
    });
    assert.equal(entrou.status, 207, JSON.stringify(entrou.dados));
    assert.equal(entrou.dados.aceitos.length, 1, JSON.stringify(entrou.dados));
    const { rows: papeis } = await query(
      `SELECT papel FROM auditoria_participantes WHERE auditoria_id = $1 AND usuario_id = $2`,
      [auditoriaId, usuarios.elena.id],
    );
    assert.deepEqual(papeis.map((x) => x.papel), ['GESTOR']);
  });

  it('recusa setor repetido, ignorando acento e caixa', async () => {
    const r = await req(`/auditorias/${auditoriaId}/setores`, {
      metodo: 'POST', como: 'ana', corpo: { nome: 'gondola do MEIO' },
    });
    assert.equal(r.status, 409, JSON.stringify(r.dados));
    assert.equal(r.dados.error.codigo, 'SETOR_DUPLICADO');
    assert.equal(r.dados.error.detalhes.setor.nome, 'Gôndola do meio');
  });

  it('as sugestões vêm das auditorias anteriores da loja e omitem o que já está na tela', async () => {
    const r = await req(`/auditorias/${auditoriaId}/setores/sugestoes`, { como: 'ana' });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.ok(Array.isArray(r.dados.sugestoes));
    // Esta é a primeira auditoria da loja, então nada vem do histórico — e
    // nenhum setor desta auditoria pode aparecer como sugestão.
    const nomes = r.dados.sugestoes.map((x) => x.nome);
    assert.ok(!nomes.includes('Perfumaria'), JSON.stringify(nomes));
    assert.ok(!nomes.includes('Gôndola do meio'), JSON.stringify(nomes));
  });
});
