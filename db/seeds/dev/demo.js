/**
 * Massa de demonstração — SOMENTE DESENVOLVIMENTO.
 *
 * ATENÇÃO: apaga lojas, produtos, auditorias e usuários (exceto o
 * administrador). Recusa rodar com NODE_ENV=production.
 *
 * Os registros são criados pelos SERVICES, não por INSERT direto: a massa
 * passa pelas mesmas regras de negócio da aplicação, e portanto tem histórico
 * de status, trilha de auditoria e snapshot com hash — do jeito que um dado
 * real teria. Um seed que insere direto no banco produz massa que a aplicação
 * jamais geraria, e esconde exatamente os defeitos que ela deveria revelar.
 *
 *   node --env-file-if-exists=../.env ../db/seeds/dev/demo.js
 */

import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import env from '../../../backend/src/config/env.js';
import logger from '../../../backend/src/config/logger.js';
import { pool, query, withTransaction } from '../../../backend/src/config/database.js';
import { PERFIS, PERM, PERMISSOES_POR_PERFIL } from '../../../backend/src/config/constants.js';
import { hashSenha } from '../../../backend/src/utils/hash.js';

import auditoriaRepo from '../../../backend/src/repositories/auditoria.repository.js';
import lojaRepo from '../../../backend/src/repositories/loja.repository.js';
import produtoRepo from '../../../backend/src/repositories/produto.repository.js';
import { marcas, regionais } from '../../../backend/src/repositories/cadastrosBasicos.repository.js';
import auditoriaService from '../../../backend/src/services/auditoria/auditoriaService.js';
import cicloVidaService from '../../../backend/src/services/auditoria/cicloVidaService.js';
import importacaoService from '../../../backend/src/services/importacao/importacaoService.js';
import scanService from '../../../backend/src/services/contagem/scanService.js';
import encerramentoService from '../../../backend/src/services/auditoria/encerramentoService.js';
import evidenciaService from '../../../backend/src/services/tratativa/evidenciaService.js';
import analiseService from '../../../backend/src/services/auditoria/analiseService.js';
import aprovacaoService from '../../../backend/src/services/auditoria/aprovacaoService.js';
import reaberturaService from '../../../backend/src/services/auditoria/reaberturaService.js';
import painelRepo from '../../../backend/src/repositories/painelIndicadores.repository.js';

const SENHA_DEMO = 'StockLensDemo2026';

if (env.isProducao) {
  logger.fatal('demo.js é exclusivo de desenvolvimento e não roda em produção.');
  process.exit(1);
}

// --- dados de demonstração --------------------------------------------------

const REGIONAIS = [
  { codigo: 'NORTE', nome: 'Regional Norte' },
  { codigo: 'SUDESTE', nome: 'Regional Sudeste' },
  { codigo: 'SUL', nome: 'Regional Sul' },
];

const MARCAS = [
  { codigo: 'MARCAUM', nome: 'Marca Um' },
  { codigo: 'MARCADOIS', nome: 'Marca Dois' },
];

const LOJAS = [
  { codigo_loja: '17908', nome_loja: 'Exemplo Comércio de Cosméticos Ltda', nome_fantasia: 'Marca Um Centro', cnpj: '11222333000181', regional: 'SUDESTE', marca: 'MARCAUM', estado: 'SP', cidade: 'São Paulo', tipo_loja: 'PROPRIA' },
  { codigo_loja: '20114', nome_loja: 'Exemplo Shopping Norte Ltda', nome_fantasia: 'Marca Um Shopping Norte', cnpj: '19131243000197', regional: 'SUDESTE', marca: 'MARCAUM', estado: 'SP', cidade: 'Guarulhos', tipo_loja: 'PROPRIA' },
  { codigo_loja: '31450', nome_loja: 'Exemplo Beleza Recife Ltda', nome_fantasia: 'Marca Dois Boa Viagem', cnpj: '34028316000103', regional: 'NORTE', marca: 'MARCADOIS', estado: 'PE', cidade: 'Recife', tipo_loja: 'FRANQUIA' },
  { codigo_loja: '40233', nome_loja: 'Exemplo Curitiba Ltda', nome_fantasia: 'Marca Um Batel', cnpj: '76535764000143', regional: 'SUL', marca: 'MARCAUM', estado: 'PR', cidade: 'Curitiba', tipo_loja: 'PROPRIA' },
  { codigo_loja: '52801', nome_loja: 'Exemplo Quiosque Porto Alegre', nome_fantasia: 'Marca Dois Quiosque', cnpj: '92660989000114', regional: 'SUL', marca: 'MARCADOIS', estado: 'RS', cidade: 'Porto Alegre', tipo_loja: 'QUIOSQUE' },
  { codigo_loja: 'CD001', nome_loja: 'Exemplo Centro de Distribuição', nome_fantasia: 'CD Cajamar', cnpj: '60746948000112', regional: 'SUDESTE', marca: 'MARCAUM', estado: 'SP', cidade: 'Cajamar', tipo_loja: 'CD' },
];

const FAMILIAS = [
  { prefixo: 'PERF', nome: 'Perfume', categoria: 'PERFUMARIA', custoBase: 68, margem: 2.1, itens: ['Amadeirado 100ml', 'Floral 50ml', 'Cítrico 100ml', 'Oriental 75ml', 'Fougère 100ml', 'Chipre 50ml'] },
  { prefixo: 'HIDR', nome: 'Hidratante', categoria: 'CORPO E BANHO', custoBase: 12, margem: 2.4, itens: ['Corporal 400ml', 'Mãos 75ml', 'Facial 50ml', 'Pós-banho 250ml'] },
  { prefixo: 'MAQU', nome: 'Maquiagem', categoria: 'MAQUIAGEM', custoBase: 22, margem: 2.6, itens: ['Base Líquida 30ml', 'Batom Matte', 'Máscara de Cílios', 'Pó Compacto', 'Delineador'] },
  { prefixo: 'CAPI', nome: 'Cabelos', categoria: 'CABELOS', custoBase: 15, margem: 2.2, itens: ['Shampoo 300ml', 'Condicionador 300ml', 'Máscara Capilar 250g', 'Óleo de Argan 60ml'] },
  { prefixo: 'KITS', nome: 'Kit', categoria: 'KITS E PRESENTES', custoBase: 95, margem: 1.9, itens: ['Presente Clássico', 'Presente Premium', 'Viagem'] },
];

/** Principal de administrador, para os services aplicarem as regras normalmente. */
/**
 * Dígito verificador GS1 (mod-10) — o que transforma um número sequencial num
 * código de barras de verdade.
 *
 * Não é preciosismo de dado bonito: a leitura por câmera
 * (`frontend/src/components/contagem/decodificadorEan.js`) **exige** que a
 * conta feche, porque é a única defesa contra ler o produto errado a partir de
 * um quadro borrado. Enquanto a demonstração gerava `789` + sequencial sem
 * verificador, nenhum produto do catálogo de demonstração podia ser bipado
 * pela câmera — o recurso parecia quebrado quando o dado é que era.
 * O leitor físico e a digitação nunca notaram, porque nenhum dos dois confere.
 */
function comDigitoVerificador(base) {
  let acumulado = 0;
  let peso = 3;
  for (let i = base.length - 1; i >= 0; i -= 1) {
    acumulado += Number(base[i]) * peso;
    peso = peso === 3 ? 1 : 3;
  }
  return `${base}${(10 - (acumulado % 10)) % 10}`;
}

function principalAdmin(usuarioId) {
  return {
    sub: String(usuarioId),
    nome: 'Seed de demonstração',
    perms: Object.values(PERM),
    escopos: [{ p: PERFIS.ADMIN, t: 'GLOBAL', i: null }],
  };
}

function autorDe(usuarioId, nome = 'Seed de demonstração') {
  return { id: String(usuarioId), nome, ip: '127.0.0.1', userAgent: 'seed' };
}

/**
 * Principal de auditor — com as permissões e o escopo que o perfil AUDITOR
 * realmente recebe no seed, não os do administrador.
 *
 * Importa para as bipagens ficarem no nome de quem contaria de verdade: é o
 * que faz a tela "o que EU bipei" ter conteúdo quando o avaliador entra como
 * Camila, e o que faz o painel do gestor mostrar dois auditores em campo.
 */
function principalAuditor(usuarioId, nome) {
  return {
    sub: String(usuarioId),
    nome,
    perms: PERMISSOES_POR_PERFIL[PERFIS.AUDITOR],
    escopos: [{ p: PERFIS.AUDITOR, t: 'GLOBAL', i: null }],
  };
}

// ---------------------------------------------------------------------------

/**
 * Triggers da migration 069 que o reset precisa desligar (e religar) na mesma transação.
 * Mesma lista de `GATILHOS_DO_TEARDOWN` em `backend/test/limpeza.js` (os que a 069 criou).
 */
const GATILHOS_069 = [
  ['auditorias', 'auditorias_finalizada_imutavel'],
  ['auditoria_contagem_itens', 'contagem_itens_imutaveis_pos_encerramento'],
  ['auditoria_movimentacoes', 'movimentacoes_fato_imutavel'],
  ['auditoria_ajustes_quantidade', 'ajustes_quantidade_so_anexar'],
  ['auditoria_snapshot_itens', 'snapshot_itens_versao_substituida'],
  ['auditoria_snapshots', 'snapshots_cabecalho_congelado'],
];

async function limpar(log) {
  await withTransaction(async (client) => {
    // A trilha de auditoria é imutável por trigger — inclusive contra as
    // atualizações que o ON DELETE faria. Só um reset de desenvolvimento
    // pode desabilitar isso, e apenas dentro desta transação.
    await client.query('ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_imutavel');
    await client.query('ALTER TABLE auditoria_status_historico DISABLE TRIGGER status_historico_imutavel');
    await client.query('ALTER TABLE auditoria_snapshot_itens DISABLE TRIGGER snapshot_itens_imutaveis');
    await client.query('ALTER TABLE auditoria_snapshots DISABLE TRIGGER snapshots_congelamento_definitivo');
    // As leituras também são imutáveis por trigger — o banco recusa DELETE
    // até para este reset. Só um seed de desenvolvimento pode desligar isso.
    await client.query('ALTER TABLE auditoria_scans DISABLE TRIGGER scans_imutaveis');
    // Fase 5: uma auditoria FINALIZADA (a que este mesmo seed monta no bloco
    // 7/8) tem resultado, evidências, indicadores e justificativas protegidos
    // pela imutabilidade pós-encerramento (RN-32) — sem desligar, o DELETE
    // abaixo esbarra no mesmo trigger que impede alterar prova já fechada.
    await client.query(
      'ALTER TABLE auditoria_itens_resultado DISABLE TRIGGER resultado_imutavel_pos_encerramento',
    );
    await client.query(
      'ALTER TABLE auditoria_evidencias DISABLE TRIGGER evidencias_imutaveis_pos_encerramento',
    );
    await client.query(
      'ALTER TABLE auditoria_indicadores DISABLE TRIGGER indicadores_imutaveis_pos_encerramento',
    );
    await client.query(
      'ALTER TABLE auditoria_justificativas DISABLE TRIGGER justificativas_imutaveis_pos_encerramento',
    );

    const emailAdmin = process.env.SEED_ADMIN_EMAIL ?? '';

    // Ordem obrigatória: `auditorias.snapshot_id` referencia os snapshots, e
    // os snapshots referenciam as auditorias. Desfazemos o vínculo antes de
    // apagar qualquer um dos dois lados.
    // Migration 069 (imutabilidade por SQL direto): auditoria FINALIZADA, cabeçalho e versões do
    // snapshot, ajustes, movimentações e agregado da contagem também recusam este reset.
    for (const [tabela, gatilho] of GATILHOS_069) {
      await client.query(`ALTER TABLE ${tabela} DISABLE TRIGGER ${gatilho}`);
    }
    await client.query('UPDATE auditorias SET snapshot_id = NULL');

    await client.query('DELETE FROM audit_logs');
    await client.query('DELETE FROM auditoria_status_historico');
    await client.query('DELETE FROM auditoria_snapshot_itens');
    await client.query('DELETE FROM auditoria_snapshots');
    await client.query('DELETE FROM auditoria_importacao_erros');
    await client.query('DELETE FROM auditoria_importacoes');
    await client.query('DELETE FROM auditoria_itens_resultado');
    await client.query('DELETE FROM auditoria_movimentacoes');
    await client.query('DELETE FROM auditoria_scans');
    await client.query('DELETE FROM auditoria_contagem_itens');
    await client.query('DELETE FROM auditoria_contagens');
    await client.query('DELETE FROM auditoria_participantes');
    await client.query('DELETE FROM auditoria_areas');
    await client.query('DELETE FROM auditorias');
    await client.query('DELETE FROM produtos_codigos_barras');
    await client.query('DELETE FROM produtos');
    await client.query('DELETE FROM lojas');
    await client.query('DELETE FROM regionais');
    await client.query('DELETE FROM marcas');
    await client.query('DELETE FROM importacao_mapeamentos');
    await client.query('DELETE FROM refresh_tokens');
    // Sobras de sessões de teste manual (ex.: uma configuração por loja
    // criada num script avulso) referenciam `created_by` de um usuário que
    // está prestes a ser apagado — sem isto, o DELETE de usuarios abaixo
    // esbarra na FK `configuracoes_created_by_fkey`.
    await client.query(
      `DELETE FROM configuracoes
        WHERE created_by IS NOT NULL
          AND created_by NOT IN (SELECT id FROM usuarios WHERE email = $1)`,
      [emailAdmin],
    );
    await client.query(
      `DELETE FROM usuarios_perfis WHERE usuario_id IN
         (SELECT id FROM usuarios WHERE email <> $1)`,
      [emailAdmin],
    );
    await client.query('DELETE FROM usuarios WHERE email <> $1', [emailAdmin]);
    await client.query('ALTER SEQUENCE auditoria_numero_seq RESTART WITH 1');

    // Sem `finally`: se algo acima falhar, a transação já está abortada e
    // qualquer comando adicional falharia com 25P02, mascarando o erro real.
    // O ROLLBACK desfaz o DISABLE TRIGGER junto com o resto.
    await client.query('ALTER TABLE auditoria_scans ENABLE TRIGGER scans_imutaveis');
    await client.query('ALTER TABLE auditoria_snapshots ENABLE TRIGGER snapshots_congelamento_definitivo');
    await client.query('ALTER TABLE auditoria_snapshot_itens ENABLE TRIGGER snapshot_itens_imutaveis');
    await client.query('ALTER TABLE auditoria_status_historico ENABLE TRIGGER status_historico_imutavel');
    await client.query('ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_imutavel');
    for (const [tabela, gatilho] of GATILHOS_069) {
      await client.query(`ALTER TABLE ${tabela} ENABLE TRIGGER ${gatilho}`);
    }
    await client.query(
      'ALTER TABLE auditoria_itens_resultado ENABLE TRIGGER resultado_imutavel_pos_encerramento',
    );
    await client.query(
      'ALTER TABLE auditoria_evidencias ENABLE TRIGGER evidencias_imutaveis_pos_encerramento',
    );
    await client.query(
      'ALTER TABLE auditoria_indicadores ENABLE TRIGGER indicadores_imutaveis_pos_encerramento',
    );
    await client.query(
      'ALTER TABLE auditoria_justificativas ENABLE TRIGGER justificativas_imutaveis_pos_encerramento',
    );
  });

  log('dados anteriores removidos');
}

async function criarUsuario({ nome, email, perfil, escopoTipo = 'GLOBAL', escopoId = null }) {
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [nome, email, await hashSenha(SENHA_DEMO)],
  );
  const id = rows[0].id;

  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, $3, $4 FROM perfis WHERE codigo = $2`,
    [id, perfil, escopoTipo, escopoId],
  );
  return id;
}

/** Gera o CSV de saldo de uma loja, no formato do arquivo da empresa. */
function csvDeSaldo(produtos, { semear }) {
  const linhas = [
    'Código do Produto;Descrição;Estoque;Estoque Mínimo;Estoque Máximo;Custo;Preço de Venda;Total a Custo;Total a Venda',
  ];

  for (const [indice, p] of produtos.entries()) {
    // Pseudoaleatório determinístico: a mesma loja gera sempre o mesmo saldo,
    // então dá para comparar execuções.
    const n = (semear * 31 + indice * 17) % 97;
    const quantidade = 3 + (n % 45);
    const custo = p.custo;
    const preco = p.preco;

    linhas.push([
      p.codigo,
      p.descricao,
      quantidade,
      2,
      120,
      custo.toFixed(2).replace('.', ','),
      preco.toFixed(2).replace('.', ','),
      (quantidade * custo).toFixed(2).replace('.', ','),
      (quantidade * preco).toFixed(2).replace('.', ','),
    ].join(';'));
  }

  return linhas.join('\n');
}

async function importarSaldo({ auditoriaId, produtos, semear, autor, principal, log }) {
  const dir = await mkdtemp(join(tmpdir(), 'sl-demo-'));
  const caminho = join(dir, 'saldo.csv');
  const conteudo = csvDeSaldo(produtos, { semear });
  await writeFile(caminho, conteudo, 'utf-8');

  try {
    const envio = await importacaoService.enviar({
      auditoriaId,
      arquivo: { originalname: 'saldo-estoque.csv', buffer: Buffer.from(conteudo, 'utf-8') },
      autor,
      principal,
    });

    const mapa = envio.sugestao.mapa;
    await importacaoService.validar({
      auditoriaId,
      importacaoId: envio.importacao.id,
      mapa,
      separadorDecimal: ',',
      autor,
      principal,
    });

    const resultado = await importacaoService.aplicar({
      auditoriaId,
      importacaoId: envio.importacao.id,
      autor,
      principal,
    });

    log(`saldo importado: ${resultado.snapshot.total_skus} SKUs`);
    return resultado;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Bipagens de demonstração na auditoria que está em contagem.
 *
 * Passa pelo `scanService`, como um coletor real: idempotência, resolução de
 * código e agregado saem exatamente do caminho que a aplicação usa. Um seed
 * que inserisse scans direto no banco produziria uma contagem que a aplicação
 * jamais geraria — e esconderia justamente os defeitos que ela revelaria.
 *
 * A massa é montada para exercitar os três casos que a tela precisa mostrar:
 * leitura normal, caixa fechada com fator de conversão, e um código que o
 * sistema não reconhece — deixado sem tratativa de propósito, para que a fila
 * de pendências tenha o que resolver.
 */
async function semearContagem({ auditoriaId, equipe, log }) {
  const { rows: itens } = await query(
    `SELECT si.produto_id,
            cb.codigo_barras,
            COALESCE(cb.fator_conversao, 1) AS fator
       FROM auditoria_snapshot_itens si
       JOIN auditorias a ON a.snapshot_id = si.snapshot_id
       LEFT JOIN LATERAL (
         SELECT codigo_barras, fator_conversao
           FROM produtos_codigos_barras
          WHERE produto_id = si.produto_id AND ativo
          ORDER BY principal DESC, id
          LIMIT 1
       ) cb ON TRUE
      WHERE a.id = $1 AND cb.codigo_barras IS NOT NULL
      ORDER BY si.id
      LIMIT 13`,
    [auditoriaId],
  );

  if (!itens.length) return;

  const { rows: fora } = await query(
    `SELECT p.id, cb.codigo_barras
       FROM produtos p
       JOIN produtos_codigos_barras cb ON cb.produto_id = p.id AND cb.ativo AND cb.principal
      WHERE p.ativo AND p.deleted_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM auditoria_snapshot_itens si
           JOIN auditorias a ON a.snapshot_id = si.snapshot_id
          WHERE a.id = $1 AND si.produto_id = p.id
        )
      LIMIT 1`,
    [auditoriaId],
  );

  const areas = await auditoriaRepo.listarAreas(auditoriaId);
  const setores = areas.filter((a) => !a.padrao);
  const deposito = areas.find((a) => a.codigo === 'DEPOSITO') ?? setores[0] ?? areas[0];
  const vitrine = areas.find((a) => a.codigo === 'VITRINE') ?? setores[1] ?? setores[0] ?? areas[0];

  const leitura = (codigo, quantidade = 1) => ({
    client_uuid: randomUUID(),
    codigo_lido: codigo,
    quantidade,
    tipo_entrada: 'SCANNER',
    lido_em: new Date().toISOString(),
  });

  // A contagem fica deliberadamente incompleta: o estado interessante de
  // demonstrar é uma auditoria EM ANDAMENTO, com a barra de progresso no meio
  // do caminho e áreas ainda por percorrer. Contagem 100% concluída na massa
  // esconderia justamente o que a tela precisa mostrar.
  const corte = Math.ceil(itens.length * 0.6);

  // Depósito: alguns itens bipados mais de uma vez — é o que acontece quando o
  // mesmo produto está em duas prateleiras.
  const noDeposito = itens.slice(0, corte).flatMap((item, indice) =>
    indice % 5 === 0
      ? [leitura(item.codigo_barras), leitura(item.codigo_barras, 2)]
      : [leitura(item.codigo_barras)]);

  await scanService.registrarLote({
    auditoriaId,
    corpo: {
      area_id: String(deposito.id),
      dispositivo_id: 'demo-coletor-01',
      scans: noDeposito,
    },
    autor: autorDe(equipe.auditor1.id, equipe.auditor1.nome),
    principal: principalAuditor(equipe.auditor1.id, equipe.auditor1.nome),
  });

  // Vitrine: o restante, mais um produto que não está no saldo (RN-11) e um
  // código que ninguém reconhece (RN-10).
  const naVitrine = [
    ...itens.slice(corte).map((item) => leitura(item.codigo_barras)),
    ...(fora[0] ? [leitura(fora[0].codigo_barras, 3)] : []),
    leitura('7899999999999', 2),
  ];

  const resultado = await scanService.registrarLote({
    auditoriaId,
    corpo: {
      area_id: String(vitrine.id),
      dispositivo_id: 'demo-coletor-02',
      scans: naVitrine,
    },
    autor: autorDe(equipe.auditor2.id, equipe.auditor2.nome),
    principal: principalAuditor(equipe.auditor2.id, equipe.auditor2.nome),
  });

  if (!resultado.progresso) throw new Error('lote recusado: ' + JSON.stringify(resultado.rejeitados?.slice(0,2)));
  log(
    `contagem semeada: ${resultado.progresso.skus_contados} SKUs bipados, `
    + `${resultado.progresso.skus_inesperados} fora do saldo, `
    + `${resultado.progresso.pendencias} código não identificado`,
  );
}

/**
 * Uma auditoria levada até a apuração, com divergências de verdade.
 *
 * Conta a loja inteira introduzindo desvios propositais, encerra (o que apura
 * o resultado e abre a recontagem sozinho), reconta e encerra de novo. O
 * resultado é uma auditoria em análise com uma de cada classificação — que é o
 * que a tela de divergências precisa para ser avaliada.
 *
 * Os desvios são determinísticos: a mesma execução produz sempre os mesmos
 * números, e dá para conferir a conta à mão.
 */
async function semearApuracao({ auditoriaId, equipe, gestor, autor, principal, log }) {
  const { rows: itens } = await query(
    `SELECT si.produto_id, si.quantidade::float8 AS esperado, cb.codigo_barras
       FROM auditoria_snapshot_itens si
       JOIN auditorias a ON a.snapshot_id = si.snapshot_id
       JOIN LATERAL (
         SELECT codigo_barras FROM produtos_codigos_barras
          WHERE produto_id = si.produto_id AND ativo AND principal LIMIT 1
       ) cb ON TRUE
      WHERE a.id = $1
      ORDER BY si.id`,
    [auditoriaId],
  );

  const areas = await auditoriaRepo.listarAreas(auditoriaId);
  const area = areas.find((a) => !a.padrao) ?? areas[0];

  const comoAuditor = (quem) => ({
    autor: autorDe(quem.id, quem.nome),
    principal: principalAuditor(quem.id, quem.nome),
  });

  const leitura = (codigo, quantidade) => ({
    client_uuid: randomUUID(),
    codigo_lido: codigo,
    quantidade,
    tipo_entrada: 'SCANNER',
    lido_em: new Date().toISOString(),
  });

  /**
   * Desvio de cada item na primeira contagem. Um de cada tipo, e o resto
   * conforme — a proporção de uma loja que funciona.
   */
  const desvio = (indice) => {
    if (indice === 0) return -2;                    // falta pequena
    if (indice === 1) return -Number.MAX_SAFE_INTEGER; // não localizado
    if (indice === 2) return 3;                     // sobra
    if (indice === 3) return -5;                    // falta que a 2ª desmente
    return 0;                                       // conforme
  };

  const contar = (numero) => {
    const scans = [];
    for (const [indice, item] of itens.entries()) {
      const ajuste = desvio(indice);
      // Da 2ª rodada em diante o item 3 aparece inteiro: a 1ª é que errou.
      const quantidade = numero >= 2 && indice === 3
        ? item.esperado
        : Math.max(
            0,
            item.esperado + (ajuste === -Number.MAX_SAFE_INTEGER ? -item.esperado : ajuste),
          );

      if (quantidade > 0) scans.push(leitura(item.codigo_barras, quantidade));
    }
    return scans;
  };

  // Percorre as rodadas até a auditoria sair da contagem. Costuma dar três:
  // o item não localizado tem valor alto, cai na faixa crítica e a faixa
  // manda reconferir mesmo com duas contagens concordando (RN-19).
  let contagemAberta = { id: null, numero: 1 };
  let rodada = 1;
  let ultimo = null;

  while (contagemAberta && rodada <= 4) {
    const scans = contar(rodada);

    // A partir da 2ª rodada, só os itens no escopo da recontagem.
    const noEscopo = contagemAberta.id
      ? new Set((await query(
          'SELECT produto_id FROM auditoria_contagem_itens WHERE contagem_id = $1',
          [contagemAberta.id],
        )).rows.map((r) => String(r.produto_id)))
      : null;

    const doEscopo = noEscopo
      ? scans.filter((s) => itens.some(
          (i) => i.codigo_barras === s.codigo_lido && noEscopo.has(String(i.produto_id)),
        ))
      : scans;

    if (doEscopo.length) {
      const quem = rodada % 2 === 1 ? equipe.auditor1 : equipe.auditor2;
      await scanService.registrarLote({
        auditoriaId,
        corpo: {
          area_id: String(area.id),
          dispositivo_id: `demo-coletor-0${rodada % 2 === 1 ? 1 : 2}`,
          scans: doEscopo,
        },
        ...comoAuditor(quem),
      });
    }

    for (const a of await auditoriaRepo.listarAreas(auditoriaId)) {
      await auditoriaService.concluirArea(auditoriaId, a.id, autor, principal).catch(() => {});
    }

    ultimo = await cicloVidaService.finalizarContagem(
      auditoriaId, { scansNaoSincronizados: 0 }, autorDe(gestor.id, gestor.nome), principal,
    );

    log(
      `${ultimo.auditoria.numero} — contagem ${rodada} encerrada: `
      + `${ultimo.apuracao.divergentes} divergência(s)`,
    );

    contagemAberta = ultimo.recontagem_gerada;
    rodada += 1;
  }

  log(`${ultimo.auditoria.numero} — ${ultimo.auditoria.status} (apuração concluída)`);
}

/**
 * Leva uma auditoria já apurada (EM_ANALISE, como a que `semearApuracao`
 * produz) até FINALIZADA pelo fluxo atual (RN-57: sem justificativa nem
 * aprovação) e, em seguida, faz uma reabertura seguida de novo encerramento,
 * para a tela de encerramento ter histórico de reabertura para mostrar.
 *
 * Roda com o principal do administrador: o objetivo é só produzir o estado
 * final para a demonstração (os testes de integração cobrem os papéis).
 */
async function semearTratativa({ auditoriaId, autor, principal, log }) {
  const final = await encerramentoService.finalizar(
    auditoriaId,
    { justificativa: 'Massa de demonstração: conferência concluída.' },
    autor,
    principal,
  );
  log(`${final.numero ?? auditoriaId} — FINALIZADA`);

  const reaberta = await reaberturaService.reabrir(
    auditoriaId,
    'Demonstração: nota fiscal de ajuste encontrada após o encerramento, reabertura para revisão '
      + 'do gestor de auditoria antes de fechar de novo.',
    autor,
    principal,
  );
  log(`${reaberta.numero} — reaberta (voltou para ${reaberta.status})`);

  await encerramentoService.finalizar(
    auditoriaId,
    { justificativa: 'Massa de demonstração: revisão concluída.' },
    autor,
    principal,
  );
  log(`${reaberta.numero} — FINALIZADA de novo (histórico de reabertura preservado)`);
}

// ---------------------------------------------------------------------------

async function main() {
  logger.info('gerando massa de demonstração...');
  const log = (mensagem) => logger.info(`  · ${mensagem}`);

  await limpar(log);

  // --- administrador existente ---------------------------------------------
  const { rows: admins } = await query(
    `SELECT u.id FROM usuarios u
       JOIN usuarios_perfis up ON up.usuario_id = u.id
       JOIN perfis p ON p.id = up.perfil_id AND p.codigo = $1
      WHERE u.ativo AND u.deleted_at IS NULL LIMIT 1`,
    [PERFIS.ADMIN],
  );
  if (!admins.length) throw new Error('Nenhum administrador ativo. Rode `npm run seed` antes.');

  const adminId = admins[0].id;
  const autor = autorDe(adminId);
  const principal = principalAdmin(adminId);

  // --- cadastros base -------------------------------------------------------
  const idsRegionais = new Map();
  for (const r of REGIONAIS) {
    const criada = await regionais.criar({ ...r, autorId: adminId });
    idsRegionais.set(r.codigo, criada.id);
  }

  const idsMarcas = new Map();
  for (const m of MARCAS) {
    const criada = await marcas.criar({ ...m, autorId: adminId });
    idsMarcas.set(m.codigo, criada.id);
  }
  log(`${REGIONAIS.length} regionais e ${MARCAS.length} marcas`);

  const idsLojas = new Map();
  await withTransaction(async (client) => {
    for (const l of LOJAS) {
      const criada = await lojaRepo.criar(
        {
          ...l,
          regional_id: idsRegionais.get(l.regional),
          marca_id: idsMarcas.get(l.marca),
          autor_id: adminId,
        },
        { client },
      );
      idsLojas.set(l.codigo_loja, criada.id);
    }
  });
  log(`${LOJAS.length} lojas`);

  // --- produtos -------------------------------------------------------------
  const produtos = [];
  let sequencial = 0;

  await withTransaction(async (client) => {
    for (const familia of FAMILIAS) {
      for (const item of familia.itens) {
        sequencial += 1;
        const codigo = `${familia.prefixo}-${String(sequencial).padStart(4, '0')}`;
        const descricao = `${familia.nome} ${item}`;
        const custo = Number((familia.custoBase * (0.8 + ((sequencial % 7) / 10))).toFixed(2));
        const preco = Number((custo * familia.margem).toFixed(2));

        const id = await produtoRepo.criar(
          {
            codigo_produto: codigo,
            descricao,
            categoria: familia.categoria,
            unidade_medida: 'UN',
            // Kits e perfumes caros entram como críticos.
            marcado_critico: familia.prefixo === 'KITS' || custo > 70,
            autor_id: adminId,
          },
          { client },
        );

        // EAN-13 de verdade: 12 dígitos de corpo + verificador. Antes eram 12
        // dígitos no total e sem verificador — passava no cadastro, mas nenhuma
        // câmera conseguia ler.
        const ean = comDigitoVerificador(`789${String(1000000 + sequencial).padStart(9, '0')}`);
        await produtoRepo.adicionarCodigoBarras(
          { produto_id: id, codigo_barras: ean, tipo: 'EAN13', principal: true, autor_id: adminId },
          { client },
        );

        // Alguns produtos também têm código de caixa fechada (DUN-14): 13
        // dígitos de corpo + verificador, começando pelo indicador logístico.
        if (sequencial % 4 === 0) {
          await produtoRepo.adicionarCodigoBarras(
            {
              produto_id: id,
              codigo_barras: comDigitoVerificador(`1${ean.slice(0, 12)}`),
              tipo: 'DUN14',
              fator_conversao: 12,
              autor_id: adminId,
            },
            { client },
          );
        }

        produtos.push({ id, codigo, descricao, custo, preco });
      }
    }
  });
  log(`${produtos.length} produtos com códigos de barras`);

  // --- equipe ---------------------------------------------------------------
  const gestor = await criarUsuario({
    nome: 'Bruno Carvalho', email: 'bruno.carvalho@example.com',
    perfil: PERFIS.GESTOR_AUDITORIA,
  });
  const auditor1 = await criarUsuario({
    nome: 'Carla Mendes', email: 'carla.mendes@example.com', perfil: PERFIS.AUDITOR,
  });
  const auditor2 = await criarUsuario({
    nome: 'Diego Moreira', email: 'diego.moreira@example.com', perfil: PERFIS.AUDITOR,
  });
  await criarUsuario({
    nome: 'Elisa Barros', email: 'elisa.barros@example.com',
    perfil: PERFIS.GESTOR_LOJA, escopoTipo: 'LOJA', escopoId: idsLojas.get('17908'),
  });
  await criarUsuario({
    nome: 'Diretoria', email: 'diretoria@example.com', perfil: PERFIS.DIRETORIA,
  });
  log('5 usuários de demonstração (senha: ' + SENHA_DEMO + ')');

  // --- auditorias em estados diferentes ------------------------------------
  async function montarAuditoria({
    codigoLoja, dataPrevista, descricao, usaAreas = false, horaInicio, horaFim,
  }) {
    const auditoria = await auditoriaService.criar(
      {
        loja_id: idsLojas.get(codigoLoja), data_prevista: dataPrevista, descricao, usa_areas: usaAreas,
        // Opcionais (Agenda de Auditorias, RN-42) — só as auditorias que ainda
        // não começaram a contar ganham horário na massa de demonstração; as
        // datas fixas continuam intocadas.
        hora_inicio_prevista: horaInicio, hora_fim_prevista: horaFim,
      },
      autor,
      principal,
    );

    for (const usuarioId of [gestor, auditor1, auditor2]) {
      await auditoriaService.adicionarParticipante(
        auditoria.id,
        { usuario_id: usuarioId, papel: usuarioId === gestor ? 'GESTOR' : 'AUDITOR' },
        autor,
        principal,
      );
    }
    return auditoria;
  }

  // 1) Em contagem, com snapshot congelado — o estado mais rico.
  const emContagem = await montarAuditoria({
    codigoLoja: '17908', dataPrevista: '2026-08-20',
    descricao: 'Inventário geral — 3º trimestre', usaAreas: true,
  });
  for (const area of [
    { codigo: 'DEPOSITO', nome: 'Depósito', ordem: 1 },
    { codigo: 'VITRINE', nome: 'Área de vendas', ordem: 2 },
    { codigo: 'ESTOQUE', nome: 'Estoque', ordem: 3 },
  ]) {
    await auditoriaService.criarArea(emContagem.id, area, autor, principal);
  }
  await cicloVidaService.agendar(emContagem.id, autor, principal);
  // O saldo cobre parte do catálogo, não o catálogo inteiro: nenhuma loja
  // carrega tudo o que a rede cadastra. É isso que deixa a contagem encontrar
  // produto que não estava no saldo — o achado da RN-11, que é o caso mais
  // interessante da tela e sumiria se a loja importasse todos os produtos.
  await importarSaldo({
    auditoriaId: emContagem.id, produtos: produtos.slice(0, 19), semear: 3, autor, principal, log,
  });
  await cicloVidaService.iniciar(emContagem.id, autor, principal);
  log(`${emContagem.numero} — EM_CONTAGEM (snapshot congelado)`);
  await semearContagem({
    auditoriaId: emContagem.id,
    equipe: {
      auditor1: { id: auditor1, nome: 'Carla Mendes' },
      auditor2: { id: auditor2, nome: 'Diego Moreira' },
    },
    log,
  });

  // 2) Preparando: saldo importado, ainda editável.
  const preparando = await montarAuditoria({
    codigoLoja: '20114', dataPrevista: '2026-09-02', descricao: 'Inventário geral',
    horaInicio: '08:00', horaFim: '12:00',
  });
  await cicloVidaService.agendar(preparando.id, autor, principal);
  await importarSaldo({ auditoriaId: preparando.id, produtos: produtos.slice(0, 14), semear: 11, autor, principal, log });
  log(`${preparando.numero} — PREPARANDO (saldo ainda editável)`);

  // 3) Agendada, sem saldo.
  const agendada = await montarAuditoria({
    codigoLoja: '40233', dataPrevista: '2026-09-10', descricao: 'Inventário cíclico',
    horaInicio: '14:00', horaFim: '17:30',
  });
  await cicloVidaService.agendar(agendada.id, autor, principal);
  log(`${agendada.numero} — AGENDADA (aguardando importação)`);

  // 4) Rascunho.
  const rascunho = await montarAuditoria({
    codigoLoja: '31450', dataPrevista: '2026-09-18', descricao: 'Inventário de franquia',
    horaInicio: '09:00',
  });
  log(`${rascunho.numero} — RASCUNHO`);

  // 5) Apurada: contagem encerrada, recontagem feita, divergências fechadas.
  //    É o estado que a tela de divergências precisa para dizer alguma coisa.
  const apurada = await montarAuditoria({
    codigoLoja: 'CD001', dataPrevista: '2026-08-12', descricao: 'Inventário do CD',
  });
  await cicloVidaService.agendar(apurada.id, autor, principal);
  await importarSaldo({
    auditoriaId: apurada.id, produtos: produtos.slice(0, 16), semear: 7, autor, principal, log,
  });
  await cicloVidaService.iniciar(apurada.id, autor, principal);
  await semearApuracao({
    auditoriaId: apurada.id,
    equipe: {
      auditor1: { id: auditor1, nome: 'Carla Mendes' },
      auditor2: { id: auditor2, nome: 'Diego Moreira' },
    },
    gestor: { id: gestor, nome: 'Bruno Carvalho' },
    autor,
    principal,
    log,
  });

  // 6) Cancelada, para a tela mostrar o motivo registrado.
  const cancelada = await montarAuditoria({
    codigoLoja: '52801', dataPrevista: '2026-08-05', descricao: 'Inventário do quiosque',
  });
  await cicloVidaService.cancelar(
    cancelada.id,
    'Quiosque fechado para reforma no periodo previsto; auditoria remarcada para outubro.',
    autor,
    principal,
  );
  log(`${cancelada.numero} — CANCELADA`);

  // 7) Encerrada: apurada, justificada, aprovada, finalizada — e depois
  //    reaberta e finalizada de novo, para a tela de encerramento ter
  //    checklist zerado, cadeia de aprovação decidida E histórico de
  //    reabertura, tudo ao mesmo tempo. Reusa a loja do quiosque: a auditoria
  //    cancelada ali já está em status terminal, então a loja está livre para
  //    uma nova auditoria — como aconteceria de verdade ao longo do ano.
  const encerrada = await montarAuditoria({
    codigoLoja: '52801', dataPrevista: '2026-07-15', descricao: 'Inventário geral — 2º trimestre',
  });
  await cicloVidaService.agendar(encerrada.id, autor, principal);
  await importarSaldo({
    auditoriaId: encerrada.id, produtos: produtos.slice(0, 16), semear: 13, autor, principal, log,
  });
  await cicloVidaService.iniciar(encerrada.id, autor, principal);
  await semearApuracao({
    auditoriaId: encerrada.id,
    equipe: {
      auditor1: { id: auditor1, nome: 'Carla Mendes' },
      auditor2: { id: auditor2, nome: 'Diego Moreira' },
    },
    gestor: { id: gestor, nome: 'Bruno Carvalho' },
    autor,
    principal,
    log,
  });
  await semearTratativa({ auditoriaId: encerrada.id, autor, principal, log });

  // 8) Segunda auditoria finalizada da MESMA loja, com o MESMO subconjunto de
  //    produtos — o item que sempre cai em falta pequena (índice 0 de
  //    `semearApuracao`) se repete, e dá ao produto duas ocorrências
  //    confirmadas na mesma loja: o limiar padrão da RN-26 (≥2) é cruzado, e
  //    o dashboard/ranking da Fase 6 têm reincidência de verdade para mostrar,
  //    não uma tela vazia.
  const reincidente = await montarAuditoria({
    codigoLoja: '52801', dataPrevista: '2026-08-10', descricao: 'Inventário geral — 3º trimestre',
  });
  await cicloVidaService.agendar(reincidente.id, autor, principal);
  await importarSaldo({
    auditoriaId: reincidente.id, produtos: produtos.slice(0, 16), semear: 21, autor, principal, log,
  });
  await cicloVidaService.iniciar(reincidente.id, autor, principal);
  await semearApuracao({
    auditoriaId: reincidente.id,
    equipe: {
      auditor1: { id: auditor1, nome: 'Carla Mendes' },
      auditor2: { id: auditor2, nome: 'Diego Moreira' },
    },
    gestor: { id: gestor, nome: 'Bruno Carvalho' },
    autor,
    principal,
    log,
  });
  await semearTratativa({ auditoriaId: reincidente.id, autor, principal, log });
  await painelRepo.atualizarDivergenciasConfirmadas();
  log('mv_divergencias_confirmadas atualizada — reincidência pronta para o dashboard');

  logger.info('massa de demonstração criada');
  logger.info(`  administrador: use a senha atual · demais usuários: ${SENHA_DEMO}`);
}

try {
  await main();
  await pool.end();
  process.exit(0);
} catch (erro) {
  console.error(erro?.stack ?? erro);
  logger.fatal({ err: erro }, 'falha ao gerar a massa de demonstração');
  await pool.end().catch(() => {});
  process.exit(1);
}
