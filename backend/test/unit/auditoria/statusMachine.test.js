import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import statusMachine, { STATUS, TRANSICOES } from '../../../src/services/auditoria/statusMachine.js';
import { PERM } from '../../../src/config/constants.js';

/** Máquina de estados — a tabela de transições é a especificação executável. */

describe('statusMachine — transições permitidas', () => {
  const permitidas = [
    [STATUS.RASCUNHO, STATUS.AGENDADA],
    [STATUS.RASCUNHO, STATUS.PREPARANDO],
    [STATUS.AGENDADA, STATUS.PREPARANDO],
    [STATUS.PREPARANDO, STATUS.EM_CONTAGEM],
    [STATUS.EM_CONTAGEM, STATUS.CONTAGEM_FINALIZADA],
    [STATUS.CONTAGEM_FINALIZADA, STATUS.EM_RECONTAGEM],
    [STATUS.EM_RECONTAGEM, STATUS.EM_ANALISE],
    // 18/11/2026: sem justificativa nem aprovação — finaliza direto.
    [STATUS.EM_ANALISE, STATUS.FINALIZADA],
    [STATUS.CONTAGEM_FINALIZADA, STATUS.FINALIZADA],
    [STATUS.AGUARDANDO_APROVACAO, STATUS.FINALIZADA],
    [STATUS.FINALIZADA, STATUS.EM_ANALISE],
  ];

  for (const [de, para] of permitidas) {
    it(`${de} → ${para}`, () => {
      assert.equal(statusMachine.transicaoPermitida(de, para), true);
    });
  }
});

describe('statusMachine — transições proibidas', () => {
  const proibidas = [
    [STATUS.RASCUNHO, STATUS.EM_CONTAGEM, 'não se conta sem importar o saldo'],
    [STATUS.RASCUNHO, STATUS.FINALIZADA, 'não se finaliza um rascunho'],
    [STATUS.AGENDADA, STATUS.EM_CONTAGEM, 'só se inicia depois de importar o saldo (PREPARANDO)'],
    [STATUS.PREPARANDO, STATUS.AGENDADA, 'com saldo importado não se volta a AGENDADA: POST /agendar só vale em RASCUNHO (L3-05)'],
    [STATUS.AGENDADA, STATUS.FINALIZADA, 'não se finaliza o que não foi contado'],
    [STATUS.EM_CONTAGEM, STATUS.FINALIZADA, 'a contagem precisa ser encerrada antes'],
    [STATUS.EM_ANALISE, STATUS.AGUARDANDO_JUSTIFICATIVA, 'justificativa saiu do fluxo (18/11/2026)'],
    [STATUS.EM_CONTAGEM, STATUS.EM_ANALISE, 'a contagem precisa ser encerrada antes'],
    [STATUS.CANCELADA, STATUS.RASCUNHO, 'cancelamento é terminal'],
    [STATUS.CANCELADA, STATUS.EM_CONTAGEM, 'cancelamento é terminal'],
    [STATUS.FINALIZADA, STATUS.EM_CONTAGEM, 'reabertura volta para análise, não para contagem'],
    [STATUS.FINALIZADA, STATUS.CANCELADA, 'auditoria finalizada não é cancelável'],
  ];

  for (const [de, para, motivo] of proibidas) {
    it(`${de} ✗ ${para} — ${motivo}`, () => {
      assert.equal(statusMachine.transicaoPermitida(de, para), false);
    });
  }
});

describe('statusMachine — cancelamento', () => {
  const CANCELAVEIS = [
    STATUS.RASCUNHO, STATUS.AGENDADA, STATUS.PREPARANDO, STATUS.EM_CONTAGEM,
    STATUS.CONTAGEM_FINALIZADA, STATUS.EM_RECONTAGEM, STATUS.EM_ANALISE,
    STATUS.AGUARDANDO_JUSTIFICATIVA, STATUS.AGUARDANDO_APROVACAO,
  ];

  it('é possível até a aprovação, em qualquer fase aberta', () => {
    for (const status of CANCELAVEIS) {
      assert.equal(statusMachine.podeCancelar(status), true, status);
      assert.equal(statusMachine.transicaoPermitida(status, STATUS.CANCELADA), true, status);
    }
  });

  it('não é possível depois de finalizada ou de cancelada', () => {
    for (const status of [STATUS.FINALIZADA, STATUS.CANCELADA]) {
      assert.equal(statusMachine.podeCancelar(status), false, status);
    }
  });

  it('sempre exige motivo', () => {
    for (const status of CANCELAVEIS) {
      assert.equal(TRANSICOES[status][STATUS.CANCELADA].exigeMotivo, true, status);
    }
  });
});

describe('statusMachine — permissões das transições', () => {
  it('reabrir exige a permissão dedicada, não a de aprovar (RN-33)', () => {
    assert.equal(
      TRANSICOES[STATUS.FINALIZADA][STATUS.EM_ANALISE].permissao,
      PERM.AUDITORIA_REABRIR,
    );
    assert.equal(TRANSICOES[STATUS.FINALIZADA][STATUS.EM_ANALISE].exigeMotivo, true);
  });

  it('iniciar exige AUDITORIA_INICIAR', () => {
    assert.equal(
      TRANSICOES[STATUS.PREPARANDO][STATUS.EM_CONTAGEM].permissao,
      PERM.AUDITORIA_INICIAR,
    );
  });

  it('finalizar exige AUDITORIA_APROVAR', () => {
    assert.equal(
      TRANSICOES[STATUS.AGUARDANDO_APROVACAO][STATUS.FINALIZADA].permissao,
      PERM.AUDITORIA_APROVAR,
    );
  });

  it('devolver para correção não exige parecer (30/11/2026)', () => {
    assert.notEqual(
      TRANSICOES[STATUS.AGUARDANDO_APROVACAO][STATUS.AGUARDANDO_JUSTIFICATIVA].exigeMotivo,
      true,
    );
  });
});

describe('statusMachine — estados terminais', () => {
  it('FINALIZADA e CANCELADA são terminais', () => {
    assert.equal(statusMachine.ehTerminal(STATUS.FINALIZADA), true);
    assert.equal(statusMachine.ehTerminal(STATUS.CANCELADA), true);
    assert.equal(statusMachine.ehTerminal(STATUS.EM_CONTAGEM), false);
  });

  it('CANCELADA não tem nenhuma saída', () => {
    assert.deepEqual(statusMachine.destinosPossiveis(STATUS.CANCELADA), []);
  });

  it('FINALIZADA só sai por reabertura', () => {
    assert.deepEqual(statusMachine.destinosPossiveis(STATUS.FINALIZADA), [STATUS.EM_ANALISE]);
  });
});

describe('statusMachine — exige transação', () => {
  it('recusa ser chamada sem client', async () => {
    await assert.rejects(
      () =>
        statusMachine.transicionar(null, {
          auditoria: { id: 1, status: STATUS.RASCUNHO },
          statusNovo: STATUS.AGENDADA,
          autor: { id: 1 },
        }),
      /exige um client de transação/,
    );
  });
});

/**
 * Guarda estrutural do projeto: nenhum módulo além da própria máquina de
 * estados pode escrever `status` na tabela de auditorias. Se este teste
 * falhar, alguém abriu um caminho paralelo e o histórico vai divergir.
 */
describe('statusMachine — nenhum outro módulo altera status', () => {
  it('só statusMachine.js contém UPDATE auditorias SET status', async () => {
    // fileURLToPath, não `.pathname`: a pasta do projeto pode ter acento
    // ("inventário"), e a URL o codifica como %C3%A1 — o readdir não acha.
    const raiz = fileURLToPath(new URL('../../../src/', import.meta.url));
    const arquivos = await listarJs(raiz);
    const infratores = [];

    for (const arquivo of arquivos) {
      if (arquivo.endsWith('statusMachine.js')) continue;
      const conteudo = await readFile(arquivo, 'utf-8');
      const semEspacos = conteudo.replace(/\s+/g, ' ');
      if (/UPDATE auditorias SET [^;]*\bstatus\b\s*=/i.test(semEspacos)) {
        infratores.push(arquivo);
      }
    }

    assert.deepEqual(
      infratores,
      [],
      'mudança de status fora da máquina de estados quebra a garantia de histórico',
    );
  });
});

async function listarJs(diretorio) {
  const entradas = await readdir(diretorio, { withFileTypes: true });
  const arquivos = [];
  for (const entrada of entradas) {
    const caminho = join(diretorio, entrada.name);
    if (entrada.isDirectory()) arquivos.push(...(await listarJs(caminho)));
    else if (entrada.name.endsWith('.js')) arquivos.push(caminho);
  }
  return arquivos;
}
