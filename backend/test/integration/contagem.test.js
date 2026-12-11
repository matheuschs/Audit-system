import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { ehProibido } from '../../src/middlewares/blindCountGuard.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * Contagem cega, offline e idempotente — as regras da Fase 3 no ar.
 *
 * Exige PostgreSQL com migrations e seeds aplicados. Cria os próprios
 * registros com sufixo único e limpa no final.
 *
 * O teste mais importante deste arquivo é o de reenvio (RN-09): é a garantia
 * de que um aparelho que passou a manhã em modo avião pode subir a fila
 * quantas vezes for preciso sem inflar o estoque contado.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

const EAN_UNIDADE = `789${Date.now().toString().slice(-10)}`;
const EAN_CAIXA = `1${EAN_UNIDADE}`.slice(0, 14);

let servidor;
let base;
let token;          // ADMIN / gestor da auditoria
let tokenAuditor;   // AUDITOR participante — o olhar cego
let tokenSemImportar; // Gestor de Loja: sem `auditoria.importar` (o Auditor tem desde 23/11/2026, RN-58)
let lojaId;
let auditoriaId;
let importacaoId;
let contagemId;
let areaId;
let produtoNoSaldo;
let produtoForaDoSaldo;
let uuidDesconhecido;

// PNG 1×1 válido — a foto do produto sem SKU (o conteúdo não importa ao teste).
const FOTO_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

function formFoto(observacao) {
  const form = new FormData();
  form.append('arquivo', new File([FOTO_PNG], 'produto.png', { type: 'image/png' }));
  if (observacao) form.append('observacao', observacao);
  return form;
}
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
    cnpj: cnpjTeste(`${sufixo}-${codigo}`),
    regional_id: regionalId,
    marca_id: marcaId,
    cidade: 'São Paulo',
    estado: 'SP',
  };
}

async function req(caminho, {
  metodo = 'GET', corpo, form, comoAuditor = false, comoSemImportar = false, comToken = null,
} = {}) {
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${comToken ?? (comoSemImportar ? tokenSemImportar : comoAuditor ? tokenAuditor : token)}`,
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
  const email = `contagem.${randomUUID().slice(0, 8)}@exemplo.local`;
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

/** Um lote pronto para envio, com UUIDs estáveis para poder reenviar igual. */
function lote(leituras) {
  return {
    contagem_id: contagemId,
    area_id: areaId,
    dispositivo_id: `teste-${sufixo}`,
    scans: leituras.map((l) => ({
      client_uuid: l.uuid,
      codigo_lido: l.codigo,
      quantidade: l.quantidade ?? 1,
      tipo_entrada: 'SCANNER',
      lido_em: new Date().toISOString(),
    })),
  };
}

async function quantidadeContada(produtoId) {
  const { rows } = await query(
    `SELECT COALESCE(SUM(quantidade), 0)::float8 AS total
       FROM auditoria_contagem_itens WHERE contagem_id = $1 AND produto_id = $2`,
    [contagemId, produtoId],
  );
  return rows[0].total;
}

/** Percorre o JSON inteiro procurando campo proibido pela RN-07. */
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

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  token = await entrar(admin.email);

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`CT${sufixo}`, `Regional Contagem ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`CTM${sufixo}`, `Marca Contagem ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: dadosLoja(`CT${sufixo}`, `Loja Contagem ${sufixo}`),
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  // Um produto que estará no saldo, com dois códigos: a unidade e a caixa
  // fechada com fator 12 (RN-10).
  const p1 = await req('/produtos', {
    metodo: 'POST',
    corpo: { codigo_produto: `CP1-${sufixo}`, descricao: 'Produto no saldo', loja_id: lojaId },
  });
  produtoNoSaldo = p1.dados.id;
  criados.produtos.push(produtoNoSaldo);

  await req(`/produtos/${produtoNoSaldo}/codigos-barras`, {
    metodo: 'POST',
    corpo: { codigo_barras: EAN_UNIDADE, tipo: 'EAN13', principal: true, fator_conversao: 1 },
  });
  await req(`/produtos/${produtoNoSaldo}/codigos-barras`, {
    metodo: 'POST',
    corpo: { codigo_barras: EAN_CAIXA, tipo: 'DUN14', fator_conversao: 12 },
  });

  // Cadastrado, mas fora do saldo importado: é o achado de auditoria (RN-11).
  const p2 = await req('/produtos', {
    metodo: 'POST',
    corpo: { codigo_produto: `CP2-${sufixo}`, descricao: 'Produto fora do saldo', loja_id: lojaId },
  });
  produtoForaDoSaldo = p2.dados.id;
  criados.produtos.push(produtoForaDoSaldo);

  // Auditoria completa até EM_CONTAGEM.
  const auditoria = await req('/auditorias', {
    metodo: 'POST',
    corpo: { loja_id: lojaId, data_prevista: '2026-09-15', descricao: 'Contagem' },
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
  tokenSemImportar = await entrar((await criarUsuario(PERFIS.GESTOR_LOJA)).email);

  await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });

  const linhas = [
    'Codigo;Descricao;Estoque;Custo',
    `CP1-${sufixo};Produto no saldo;10;5,00`,
  ];
  const form = new FormData();
  form.append('arquivo', new Blob([linhas.join('\n')], { type: 'text/csv' }), 'saldo.csv');
  const envio = await req(`/auditorias/${auditoriaId}/importacoes`, { metodo: 'POST', form });
  importacaoId = envio.dados.importacao.id;

  await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/validar`, {
    metodo: 'POST',
    corpo: {
      mapeamento: {
        Codigo: 'codigo_produto',
        Descricao: 'descricao',
        Estoque: 'quantidade',
        Custo: 'custo_unitario',
      },
      separador_decimal: ',',
    },
  });
  await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/aplicar`, { metodo: 'POST' });
  await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });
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

describe('abertura da contagem', () => {
  it('a contagem nº 1 nasce junto com o início da auditoria', async () => {
    const r = await req(`/auditorias/${auditoriaId}/contagem`, { comoAuditor: true });

    assert.equal(r.status, 200);
    assert.equal(r.dados.contagem.numero, 1);
    assert.equal(r.dados.contagem.status, 'ABERTA');
    assert.equal(r.dados.contagem.escopo, 'TOTAL');
    // O denominador do progresso vem do snapshot congelado (RN-08).
    assert.equal(r.dados.contagem.total_itens_previstos, 1);
    assert.equal(r.dados.progresso.skus_contados, 0);

    contagemId = r.dados.contagem.id;
  });
});

let tokenGestorAuditoria;

/** Admin e Gestor de Auditoria enxergam o saldo em qualquer status; `esperado` é o status HTTP. */
async function verSaldoComoGestor(esperado) {
  if (!tokenGestorAuditoria) {
    tokenGestorAuditoria = await entrar((await criarUsuario(PERFIS.GESTOR_AUDITORIA)).email);
  }
  const base_ = `/auditorias/${auditoriaId}`;
  for (const t of [token, tokenGestorAuditoria]) {
    for (const rota of [
      `${base_}/snapshot`,
      `${base_}/snapshot/resumo`,
      `${base_}/importacoes/${importacaoId}/linhas`,
      `${base_}/importacoes/${importacaoId}/ocorrencias`,
    ]) {
      const r = await req(rota, { comToken: t });
      assert.equal(r.status, esperado, `${rota} devolveu ${r.status}`);
    }
  }
}

describe('RN-07 — nada do gabarito chega ao auditor', () => {
  it('nenhuma rota de contagem devolve custo, preço ou quantidade esperada', async () => {
    const rotas = [
      `/auditorias/${auditoriaId}/contagem`,
      `/auditorias/${auditoriaId}/contagem/progresso`,
      `/auditorias/${auditoriaId}/contagem/areas`,
      `/auditorias/${auditoriaId}/contagem/meus-itens`,
      `/auditorias/${auditoriaId}/contagem/catalogo`,
      `/auditorias/${auditoriaId}/contagem/pendencias`,
      `/auditorias/${auditoriaId}/contagens`,
    ];

    for (const rota of rotas) {
      const r = await req(rota, { comoAuditor: true });
      assert.equal(r.status, 200, `${rota} devolveu ${r.status}`);
      assert.equal(campoProibidoEm(r.dados), null, `campo proibido em ${rota}`);
    }
  });

  it('quem não pode importar o saldo não o alcança', async () => {
    const r = await req(`/auditorias/${auditoriaId}/snapshot`, { comoSemImportar: true });
    assert.equal(r.status, 403);
  });

  it('o Auditor não lê saldo, custo nem preço durante a contagem: só o número de SKUs', async () => {
    const itens = await req(`/auditorias/${auditoriaId}/snapshot`, { comoAuditor: true });
    assert.equal(itens.status, 403);
    assert.equal(itens.dados.error.codigo, 'SALDO_OCULTO');

    const linhas = await req(
      `/auditorias/${auditoriaId}/importacoes/${importacaoId}/linhas`, { comoAuditor: true },
    );
    assert.equal(linhas.status, 403);
    assert.equal(linhas.dados.error.codigo, 'SALDO_OCULTO');

    // `valor_original` é o texto cru da célula e pode ser a quantidade/custo/preço.
    const ocorrencias = await req(
      `/auditorias/${auditoriaId}/importacoes/${importacaoId}/ocorrencias`, { comoAuditor: true },
    );
    assert.equal(ocorrencias.status, 403);
    assert.equal(ocorrencias.dados.error.codigo, 'SALDO_OCULTO');

    const resumo = await req(`/auditorias/${auditoriaId}/snapshot/resumo`, { comoAuditor: true });
    assert.equal(resumo.status, 200);
    assert.equal(resumo.dados.snapshot.total_skus, 1);
    assert.equal(resumo.dados.snapshot.saldo_oculto, true);

    const detalhe = await req(`/auditorias/${auditoriaId}`, { comoAuditor: true });
    assert.equal(detalhe.dados.snapshot.total_skus, 1);
    assert.equal(detalhe.dados.snapshot.saldo_oculto, true);

    const lista = await req('/auditorias?limit=100', { comoAuditor: true });
    const daLista = lista.dados.data.find((a) => a.id === String(auditoriaId));
    assert.equal(daLista.snapshot.total_skus, 1);

    // A lista traz auditorias de todos os status (e de outros testes no mesmo banco): só as que estão
    // em contagem são cegas. Em PREPARANDO, EM_ANALISE e CANCELADA os totais do saldo são legítimos.
    const listaEmContagem = {
      dados: {
        data: lista.dados.data.filter((a) => ['EM_CONTAGEM', 'EM_RECONTAGEM'].includes(a.status)),
      },
    };
    assert.ok(listaEmContagem.dados.data.length >= 1, 'a auditoria do teste está na lista');

    for (const [nome, r] of Object.entries({ resumo, detalhe, lista: listaEmContagem })) {
      // `parametros_congelados` (só no detalhe) tem limites `valor_max` que são configuração, não saldo.
      if (nome !== 'detalhe') assert.equal(campoProibidoEm(r.dados), null, `campo proibido em ${nome}`);
      const texto = JSON.stringify(r.dados);
      for (const campo of ['total_quantidade', 'total_valor_custo', 'total_valor_venda']) {
        assert.ok(!texto.includes(`"${campo}"`), `${campo} vazou em ${nome}`);
      }
    }
  });

  it('a tela da auditoria oculta os totais do saldo, durante a contagem, de quem não pode importar', async () => {
    const semImportar = await req(`/auditorias/${auditoriaId}`, { comoSemImportar: true });
    assert.equal(semImportar.dados.snapshot.saldo_oculto, true);
    assert.equal(semImportar.dados.snapshot.total_quantidade, undefined);
    // total_skus permanece: é o denominador do progresso, não o gabarito.
    assert.equal(semImportar.dados.snapshot.total_skus, 1);

    const comoGestor = await req(`/auditorias/${auditoriaId}`);
    assert.ok(comoGestor.dados.snapshot.total_valor_custo);
  });

  it('o Administrador segue vendo o saldo, o resumo e os itens', async () => {
    const resumo = await req(`/auditorias/${auditoriaId}/snapshot/resumo`);
    assert.equal(resumo.status, 200);
    assert.ok(resumo.dados.snapshot.total_valor_custo);
    const itens = await req(`/auditorias/${auditoriaId}/snapshot`);
    assert.equal(itens.status, 200);
  });

  it('o Gestor de Auditoria segue vendo o saldo, os itens, as linhas e as ocorrências', async () => {
    await verSaldoComoGestor(200);
  });
});

describe('RN-09 — reenviar o mesmo lote não conta duas vezes', () => {
  const uuids = [randomUUID(), randomUUID(), randomUUID()];

  it('aceita o lote na primeira vez', async () => {
    const r = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST',
      comoAuditor: true,
      corpo: lote(uuids.map((uuid) => ({ uuid, codigo: EAN_UNIDADE }))),
    });

    assert.equal(r.status, 207);
    assert.equal(r.dados.aceitos.length, 3);
    assert.equal(r.dados.duplicados.length, 0);
    assert.equal(await quantidadeContada(produtoNoSaldo), 3);
  });

  it('o mesmo lote, mais três vezes, mantém o total', async () => {
    for (let volta = 0; volta < 3; volta += 1) {
      const r = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
        metodo: 'POST',
        comoAuditor: true,
        corpo: lote(uuids.map((uuid) => ({ uuid, codigo: EAN_UNIDADE }))),
      });

      assert.equal(r.status, 207);
      assert.equal(r.dados.aceitos.length, 0, `volta ${volta + 1} não pode aceitar nada`);
      assert.equal(r.dados.duplicados.length, 3, 'o cliente precisa poder limpar a fila');
    }

    assert.equal(await quantidadeContada(produtoNoSaldo), 3);
  });

  it('UUID repetido dentro do próprio lote conta uma vez só', async () => {
    const uuid = randomUUID();
    const r = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST',
      comoAuditor: true,
      corpo: lote([
        { uuid, codigo: EAN_UNIDADE },
        { uuid, codigo: EAN_UNIDADE },
      ]),
    });

    assert.equal(r.dados.aceitos.length, 1);
    assert.equal(r.dados.duplicados.length, 1);
    assert.equal(await quantidadeContada(produtoNoSaldo), 4);
  });
});

describe('RN-10 — resolução do código bipado', () => {
  it('bipar a caixa fechada soma o fator do DUN-14', async () => {
    const antes = await quantidadeContada(produtoNoSaldo);

    await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST',
      comoAuditor: true,
      corpo: lote([{ uuid: randomUUID(), codigo: EAN_CAIXA }]),
    });

    assert.equal(await quantidadeContada(produtoNoSaldo), antes + 12);
  });

  it('código desconhecido vira pendência — a leitura NÃO se perde', async () => {
    const uuid = randomUUID();
    uuidDesconhecido = uuid;
    const r = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST',
      comoAuditor: true,
      corpo: lote([{ uuid, codigo: '000000000000000', quantidade: 5 }]),
    });

    // Entra em `aceitos` também: é isso que permite ao dispositivo limpar a
    // fila. Se aparecesse só em `nao_encontrados`, ele reenviaria para sempre.
    assert.ok(r.dados.aceitos.includes(uuid));
    assert.equal(r.dados.nao_encontrados.length, 1);
    assert.equal(r.dados.nao_encontrados[0].codigo_lido, '000000000000000');

    const { rows } = await query(
      `SELECT status, produto_id, quantidade::float8 FROM auditoria_scans
        WHERE contagem_id = $1 AND client_uuid = $2`,
      [contagemId, uuid],
    );
    assert.equal(rows[0].status, 'PRODUTO_NAO_ENCONTRADO');
    assert.equal(rows[0].produto_id, null);
    assert.equal(rows[0].quantidade, 5);
  });

  it('a pendência aparece agrupada por código para o gestor', async () => {
    const r = await req(`/auditorias/${auditoriaId}/contagem/pendencias`);
    const grupo = r.dados.data.find((p) => p.codigo_lido === '000000000000000');
    assert.ok(grupo, 'o código pendente precisa aparecer na fila');
    assert.equal(grupo.total_leituras, 1);
  });

  it('o auditor envia a foto do produto sem SKU; reenviar não duplica', async () => {
    const caminho = `/auditorias/${auditoriaId}/contagem/scans/${uuidDesconhecido}/foto`;
    const primeira = await req(caminho, {
      metodo: 'POST', comoAuditor: true, form: formFoto('Caixa azul, prateleira 3'),
    });
    assert.equal(primeira.status, 201, JSON.stringify(primeira.dados));
    assert.equal(primeira.dados.ignorada, false);

    const segunda = await req(caminho, { metodo: 'POST', comoAuditor: true, form: formFoto() });
    assert.equal(segunda.status, 200, JSON.stringify(segunda.dados));
    assert.equal(segunda.dados.duplicada, true);
    assert.equal(segunda.dados.evidencia_id, primeira.dados.evidencia_id);
  });

  it('a foto aparece na pendência para o gestor, com a observação do auditor', async () => {
    const r = await req(`/auditorias/${auditoriaId}/contagem/pendencias`);
    const grupo = r.dados.data.find((p) => p.codigo_lido === '000000000000000');
    assert.equal(grupo.fotos.length, 1);
    assert.equal(grupo.fotos[0].descricao, 'Caixa azul, prateleira 3');

    const arquivo = await fetch(`${base}/auditorias/${auditoriaId}/evidencias/${grupo.fotos[0].id}/arquivo`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(arquivo.status, 200);
  });

  it('o gestor da auditoria é notificado uma vez por código', async () => {
    const { rows } = await query(
      `SELECT count(*)::int AS total FROM notificacoes n
        WHERE n.auditoria_id = $1 AND n.tipo_codigo = 'AUDITORIA_CODIGO_NAO_IDENTIFICADO'`,
      [auditoriaId],
    );
    assert.equal(rows[0].total, 1);
  });

  it('só quem bipou envia a foto da leitura', async () => {
    const r = await req(`/auditorias/${auditoriaId}/contagem/scans/${uuidDesconhecido}/foto`, {
      metodo: 'POST', form: formFoto(),
    });
    assert.equal(r.status, 403, JSON.stringify(r.dados));
  });

  it('leitura reconhecida não recebe foto — a resposta manda o aparelho descartar', async () => {
    const uuid = randomUUID();
    await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST', comoAuditor: true, corpo: lote([{ uuid, codigo: EAN_UNIDADE }]),
    });
    const r = await req(`/auditorias/${auditoriaId}/contagem/scans/${uuid}/foto`, {
      metodo: 'POST', comoAuditor: true, form: formFoto(),
    });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.ignorada, true);
  });
});

describe('progresso por área (Contagem por Setores, S01)', () => {
  it('agrega SKUs contados/previstos por área, sem quantidade esperada por produto', async () => {
    const r = await req(`/auditorias/${auditoriaId}/contagem/areas`, { comoAuditor: true });

    assert.equal(r.status, 200);
    assert.equal(r.dados.contagem_id, String(contagemId));
    assert.equal(r.dados.areas.length, 1);

    const area = r.dados.areas[0];
    assert.equal(area.id, String(areaId));
    // total_previsto vem do escopo pré-semeado (1 produto no saldo); o
    // produto fora do saldo (RN-11) ainda não foi bipado neste ponto do
    // arquivo, então total_contado reflete só o que a suíte já registrou
    // até aqui (RN-10: a caixa fechada do produto no saldo).
    assert.equal(area.total_previsto, 1);
    assert.equal(area.total_contado, 1);
    assert.equal(campoProibidoEm(r.dados), null, 'campo proibido em /contagem/areas');
  });

  it('sem contagem ativa (RASCUNHO), devolve as áreas com progresso zerado em vez de falhar', async () => {
    const outraLoja = await req('/lojas', {
      metodo: 'POST',
      corpo: dadosLoja(`SET${sufixo}`, `Loja Setores ${sufixo}`),
    });
    criados.lojas.push(outraLoja.dados.id);

    const rascunho = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: outraLoja.dados.id, data_prevista: '2026-09-20', descricao: 'S01 sem contagem' },
    });
    criados.auditorias.push(rascunho.dados.id);

    await req(`/auditorias/${rascunho.dados.id}/participantes`, {
      metodo: 'POST',
      corpo: { usuario_id: (await req(`/auditorias/${auditoriaId}`)).dados.participantes
        .find((p) => p.papel === 'AUDITOR').usuario.id, papel: 'AUDITOR' },
    });

    const r = await req(`/auditorias/${rascunho.dados.id}/contagem/areas`, { comoAuditor: true });
    assert.equal(r.status, 200);
    assert.equal(r.dados.contagem_id, null);
    assert.equal(r.dados.areas.length, 1);
    assert.equal(r.dados.areas[0].total_previsto, 0);
    assert.equal(r.dados.areas[0].total_contado, 0);
    assert.equal(campoProibidoEm(r.dados), null, 'campo proibido em /contagem/areas sem contagem ativa');
  });
});

describe('RN-11 — produto fora do saldo é achado, não erro', () => {
  it('conta normalmente e fica marcado como inesperado', async () => {
    await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST',
      comoAuditor: true,
      corpo: lote([{ uuid: randomUUID(), codigo: `CP2-${sufixo}`, quantidade: 2 }]),
    });

    assert.equal(await quantidadeContada(produtoForaDoSaldo), 2);

    const { rows } = await query(
      `SELECT esperado_nesta_contagem FROM auditoria_contagem_itens
        WHERE contagem_id = $1 AND produto_id = $2`,
      [contagemId, produtoForaDoSaldo],
    );
    assert.equal(rows[0].esperado_nesta_contagem, false);

    const progresso = await req(`/auditorias/${auditoriaId}/contagem/progresso`, {
      comoAuditor: true,
    });
    assert.equal(progresso.dados.skus_inesperados, 1);
  });
});

describe('RN-13 — estorno corrige sem apagar', () => {
  let scanId;

  it('registra o estorno como leitura negativa ligada à original', async () => {
    const uuid = randomUUID();
    await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST',
      comoAuditor: true,
      corpo: lote([{ uuid, codigo: EAN_UNIDADE, quantidade: 3 }]),
    });

    const { rows } = await query(
      'SELECT id FROM auditoria_scans WHERE contagem_id = $1 AND client_uuid = $2',
      [contagemId, uuid],
    );
    scanId = rows[0].id;

    const antes = await quantidadeContada(produtoNoSaldo);

    const r = await req(`/auditorias/${auditoriaId}/contagem/estornar`, {
      metodo: 'POST',
      comoAuditor: true,
      corpo: { scan_id: String(scanId), motivo: 'Bipei a prateleira errada' },
    });

    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(await quantidadeContada(produtoNoSaldo), antes - 3);

    const { rows: original } = await query(
      'SELECT status FROM auditoria_scans WHERE id = $1', [scanId],
    );
    assert.equal(original[0].status, 'ESTORNADO', 'a leitura original permanece, marcada');

    const { rows: estorno } = await query(
      `SELECT quantidade::float8, tipo_entrada, status FROM auditoria_scans
        WHERE estorna_scan_id = $1`, [scanId],
    );
    assert.equal(estorno[0].quantidade, -3);
    assert.equal(estorno[0].tipo_entrada, 'AJUSTE');
  });

  it('a mesma leitura não é estornada duas vezes', async () => {
    const r = await req(`/auditorias/${auditoriaId}/contagem/estornar`, {
      metodo: 'POST',
      comoAuditor: true,
      corpo: { scan_id: String(scanId), motivo: 'tentativa repetida' },
    });

    assert.equal(r.status, 409);
    assert.equal(r.dados.error.codigo, 'LEITURA_NAO_ESTORNAVEL');
  });

  it('o banco recusa apagar uma leitura', async () => {
    await assert.rejects(
      () => query('DELETE FROM auditoria_scans WHERE id = $1', [scanId]),
      /SCAN_IMUTAVEL/,
    );
  });

  it('o banco recusa reescrever o que foi lido', async () => {
    await assert.rejects(
      () => query('UPDATE auditoria_scans SET quantidade = 999 WHERE id = $1', [scanId]),
      /SCAN_IMUTAVEL/,
    );
  });
});

describe('RN-14 — encerramento bloqueado enquanto falta algo', () => {
  it('recusa encerrar com leitura ainda na fila do dispositivo', async () => {
    const r = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, {
      metodo: 'POST',
      corpo: { scans_pendentes_no_dispositivo: 4 },
    });

    assert.equal(r.status, 422);
    const codigos = r.dados.error.detalhes.pendencias.map((p) => p.codigo);
    assert.ok(codigos.includes('SYNC_PENDENTE'));
  });

  it('recusa encerrar com código não identificado, e lista tudo que falta', async () => {
    const r = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, {
      metodo: 'POST',
      corpo: { scans_pendentes_no_dispositivo: 0 },
    });

    assert.equal(r.status, 422);
    const codigos = r.dados.error.detalhes.pendencias.map((p) => p.codigo);
    assert.ok(codigos.includes('LEITURAS_NAO_RESOLVIDAS'));
  });

  it('vincular a pendência soma ao produto e libera o encerramento', async () => {
    const pendencias = await req(`/auditorias/${auditoriaId}/contagem/pendencias`);
    const grupo = pendencias.dados.data.find((p) => p.codigo_lido === '000000000000000');

    const antes = await quantidadeContada(produtoForaDoSaldo);

    const r = await req(
      `/auditorias/${auditoriaId}/contagem/pendencias/${grupo.primeiro_scan_id}/vincular`,
      { metodo: 'POST', corpo: { produto_id: produtoForaDoSaldo } },
    );

    assert.equal(r.status, 200);
    assert.equal(r.dados.leituras_resolvidas, 1);
    // As 5 unidades bipadas com o código desconhecido passam a contar.
    assert.equal(await quantidadeContada(produtoForaDoSaldo), antes + 5);

    const restantes = await req(`/auditorias/${auditoriaId}/contagem/pendencias`);
    assert.equal(restantes.dados.data.length, 0);
  });

  it('encerra a contagem, apura o resultado e abre a recontagem', async () => {
    const r = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, {
      metodo: 'POST',
      corpo: { scans_pendentes_no_dispositivo: 0 },
    });

    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.contagem.status, 'FINALIZADA');
    assert.equal(r.dados.resumo.skus_inesperados, 1);

    // Fechar a contagem apura o resultado no mesmo COMMIT. Como sobrou
    // divergência, a próxima contagem já nasce aberta (RN-17), e a auditoria
    // atravessa CONTAGEM_FINALIZADA até EM_RECONTAGEM.
    assert.ok(r.dados.apuracao.divergentes > 0);
    assert.ok(r.dados.recontagem_gerada, 'a recontagem sai junto');
    assert.equal(r.dados.recontagem_gerada.numero, 2);
    assert.equal(r.dados.auditoria.status, 'EM_RECONTAGEM');
  });

  it('lote atrasado de uma contagem encerrada é rejeitado com código próprio', async () => {
    // O aparelho ficou offline durante o encerramento e volta com leituras
    // da contagem 1, que já virou prova. A contagem 2 está aberta, mas o lote
    // não pertence a ela.
    const r = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
      metodo: 'POST',
      comoAuditor: true,
      corpo: {
        contagem_id: contagemId,
        area_id: areaId,
        scans: [{
          client_uuid: randomUUID(),
          codigo_lido: EAN_UNIDADE,
          quantidade: 1,
          tipo_entrada: 'SCANNER',
          lido_em: new Date().toISOString(),
        }],
      },
    });

    assert.equal(r.status, 207);
    assert.equal(r.dados.aceitos.length, 0, 'nada pode entrar na contagem antiga');
    assert.equal(r.dados.rejeitados[0].codigo, 'CONTAGEM_DIVERGENTE');
  });

  it('o banco também recusa, caso alguém contorne o service', async () => {
    await assert.rejects(
      () => query(
        `INSERT INTO auditoria_scans
           (client_uuid, auditoria_id, contagem_id, area_id, produto_id, codigo_lido,
            quantidade, usuario_id, lido_em)
         VALUES ($1, $2, $3, $4, $5, $6, 1, $7, now())`,
        [
          randomUUID(), auditoriaId, contagemId, areaId, produtoNoSaldo,
          EAN_UNIDADE, criados.usuarios[0],
        ],
      ),
      /CONTAGEM_FECHADA/,
    );
  });
});

describe('RN-07 — em recontagem o Auditor segue sem saldo, custo nem preço', () => {
  it('a auditoria está em EM_RECONTAGEM', async () => {
    const r = await req(`/auditorias/${auditoriaId}`);
    assert.equal(r.dados.status, 'EM_RECONTAGEM');
  });

  it('o Auditor recebe 403 SALDO_OCULTO nas rotas de saldo e só total_skus no resumo', async () => {
    for (const rota of [
      `/auditorias/${auditoriaId}/snapshot`,
      `/auditorias/${auditoriaId}/importacoes/${importacaoId}/linhas`,
      `/auditorias/${auditoriaId}/importacoes/${importacaoId}/ocorrencias`,
    ]) {
      const r = await req(rota, { comoAuditor: true });
      assert.equal(r.status, 403, `${rota} devolveu ${r.status}`);
      assert.equal(r.dados.error.codigo, 'SALDO_OCULTO');
    }
    const resumo = await req(`/auditorias/${auditoriaId}/snapshot/resumo`, { comoAuditor: true });
    assert.equal(resumo.status, 200);
    assert.equal(resumo.dados.snapshot.total_skus, 1);
    assert.equal(resumo.dados.snapshot.saldo_oculto, true);
    const texto = JSON.stringify(resumo.dados);
    for (const campo of ['total_quantidade', 'total_valor_custo', 'total_valor_venda']) {
      assert.ok(!texto.includes(`"${campo}"`), `${campo} vazou no resumo`);
    }
  });

  it('o Administrador e o Gestor de Auditoria continuam vendo (200)', async () => {
    await verSaldoComoGestor(200);
  });
});
