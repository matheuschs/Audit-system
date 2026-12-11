import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { PERFIS, ESCOPO } from '../../../src/config/constants.js';
import { CONFIANCA } from '../../../src/services/usuario/importacao/regrasPerfil.js';
import resolver, { escopoPadrao, ehPrivilegiado, resolverPerfil } from '../../../src/services/usuario/importacao/resolverPerfil.js';

/**
 * Motor de inferência de função (seções 14–22 e 62–63 do pedido de
 * importação em massa): determinístico, sem chamada externa, e NUNCA
 * escala para perfil privilegiado sem confirmação explícita.
 */

describe('resolverPerfil — correspondência exata', () => {
  it('reconhece "Auditor" com confiança ALTA', () => {
    const r = resolverPerfil({ cargo: 'Auditor' });
    assert.equal(r.perfil, PERFIS.AUDITOR);
    assert.equal(r.confianca, CONFIANCA.ALTA);
    assert.equal(r.privilegiado, false);
    assert.match(r.motivo, /auditor/i);
  });

  it('reconhece "Coordenador de Auditoria" como Gestor de Auditoria', () => {
    const r = resolverPerfil({ cargo: 'Coordenador de Auditoria' });
    assert.equal(r.perfil, PERFIS.GESTOR_AUDITORIA);
    assert.equal(r.confianca, CONFIANCA.ALTA);
  });

  it('reconhece "Gestor da Loja" como Gestor de Loja', () => {
    const r = resolverPerfil({ cargo: 'Gestor da Loja', unidade: 'Iguatu' });
    assert.equal(r.perfil, PERFIS.GESTOR_LOJA);
  });

  it('reconhece "Diretor" como Diretoria', () => {
    const r = resolverPerfil({ cargo: 'Diretor Regional' });
    assert.equal(r.perfil, PERFIS.DIRETORIA);
  });
});

describe('resolverPerfil — perfil explícito na coluna dedicada', () => {
  it('aceita o código exato do perfil', () => {
    const r = resolverPerfil({ perfilExplicito: 'AUDITOR', cargo: 'Estagiário qualquer' });
    assert.equal(r.perfil, PERFIS.AUDITOR);
    assert.match(r.motivo, /Perfil no sistema/);
  });

  it('tem prioridade sobre o cargo', () => {
    const r = resolverPerfil({ perfilExplicito: 'DIRETORIA', cargo: 'Auditor' });
    assert.equal(r.perfil, PERFIS.DIRETORIA);
  });

  it('ignora um código de perfil inexistente e cai para o cargo', () => {
    const r = resolverPerfil({ perfilExplicito: 'SUPERADMIN', cargo: 'Auditor' });
    assert.equal(r.perfil, PERFIS.AUDITOR);
  });
});

describe('resolverPerfil — regra crítica: nunca escalar para ADMIN sem confirmação', () => {
  for (const cargo of ['Administrador', 'Admin', 'TI', 'Tecnologia da Informação']) {
    it(`"${cargo}" sugere ADMIN só com confiança CONFIRMAR`, () => {
      const r = resolverPerfil({ cargo });
      assert.equal(r.perfil, PERFIS.ADMIN);
      assert.equal(r.confianca, CONFIANCA.CONFIRMAR);
      assert.equal(r.privilegiado, true);
    });
  }

  it('nunca devolve ALTA ou MEDIA para um perfil privilegiado, mesmo via coluna Perfil', () => {
    const r = resolverPerfil({ perfilExplicito: 'ADMIN' });
    assert.equal(r.confianca, CONFIANCA.CONFIRMAR);
  });

  it('ehPrivilegiado identifica ADMIN e só ADMIN', () => {
    assert.equal(ehPrivilegiado(PERFIS.ADMIN), true);
    for (const perfil of [PERFIS.AUDITOR, PERFIS.GESTOR_AUDITORIA, PERFIS.GESTOR_LOJA, PERFIS.DIRETORIA]) {
      assert.equal(ehPrivilegiado(perfil), false);
    }
  });
});

describe('resolverPerfil — contexto complementar', () => {
  it('"Gerente" sem unidade não sugere Gestor de Loja — fica para revisão', () => {
    const r = resolverPerfil({ cargo: 'Gerente' });
    assert.equal(r.perfil, null);
    assert.equal(r.confianca, CONFIANCA.REVISAR);
    assert.match(r.motivo, /Unidade/);
  });

  it('"Gerente" com unidade preenchida sugere Gestor de Loja (confiança MEDIA)', () => {
    const r = resolverPerfil({ cargo: 'Gerente', unidade: 'Iguatu' });
    assert.equal(r.perfil, PERFIS.GESTOR_LOJA);
    assert.equal(r.confianca, CONFIANCA.MEDIA);
  });
});

describe('resolverPerfil — ambíguo ou desconhecido nunca é um chute', () => {
  it('cargo vazio fica para revisão', () => {
    const r = resolverPerfil({ cargo: '' });
    assert.equal(r.perfil, null);
    assert.equal(r.confianca, CONFIANCA.REVISAR);
  });

  it('cargo não reconhecido fica para revisão, com motivo explicando por quê', () => {
    const r = resolverPerfil({ cargo: 'Assistente Operacional' });
    assert.equal(r.perfil, null);
    assert.equal(r.confianca, CONFIANCA.REVISAR);
    assert.match(r.motivo, /Assistente Operacional/);
  });
});

describe('escopoPadrao', () => {
  it('Gestor de Loja exige unidade — sem ela, não sugere escopo', () => {
    assert.equal(escopoPadrao(PERFIS.GESTOR_LOJA, { temUnidade: false }), null);
    assert.equal(escopoPadrao(PERFIS.GESTOR_LOJA, { temUnidade: true }), ESCOPO.LOJA);
  });

  it('Auditor usa REGIONAL quando há regional, senão GLOBAL', () => {
    assert.equal(escopoPadrao(PERFIS.AUDITOR, { temRegional: true }), ESCOPO.REGIONAL);
    assert.equal(escopoPadrao(PERFIS.AUDITOR, { temRegional: false }), ESCOPO.GLOBAL);
  });

  it('ADMIN e DIRETORIA são sempre GLOBAL', () => {
    assert.equal(escopoPadrao(PERFIS.ADMIN, {}), ESCOPO.GLOBAL);
    assert.equal(escopoPadrao(PERFIS.DIRETORIA, {}), ESCOPO.GLOBAL);
  });
});

describe('export default', () => {
  it('expõe as mesmas funções', () => {
    assert.equal(typeof resolver.resolverPerfil, 'function');
    assert.equal(typeof resolver.escopoPadrao, 'function');
    assert.equal(typeof resolver.ehPrivilegiado, 'function');
  });
});

describe('Gestor Regional (out/2026)', () => {
  it('cargo "Gestor Regional" / "Gerente Regional" sugere o perfil com confiança ALTA', () => {
    for (const cargo of ['Gestor Regional', 'Gerente Regional', 'Coordenador Regional']) {
      const r = resolverPerfil({ cargo });
      assert.equal(r.perfil, PERFIS.GESTOR_REGIONAL, cargo);
      assert.equal(r.confianca, CONFIANCA.ALTA, cargo);
    }
  });

  it('escopo padrão é REGIONAL com regional informada, e nenhum sem ela (nunca GLOBAL)', () => {
    assert.equal(escopoPadrao(PERFIS.GESTOR_REGIONAL, { temRegional: true }), ESCOPO.REGIONAL);
    assert.equal(escopoPadrao(PERFIS.GESTOR_REGIONAL, { temRegional: false }), null);
  });
});
