import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import permissao from '../../../src/services/auth/permissaoService.js';
import { PERFIS, PERM } from '../../../src/config/constants.js';

/**
 * RN-35 — escopo de visibilidade.
 * Núcleo do controle de acesso: funções puras, testadas sem banco.
 */

const admin = {
  sub: '1',
  perms: [],
  escopos: [{ p: PERFIS.ADMIN, t: 'GLOBAL', i: null }],
};

const gestorRegional = {
  sub: '2',
  perms: [PERM.AUDITORIA_LISTAR, PERM.AUDITORIA_CRIAR],
  escopos: [{ p: PERFIS.GESTOR_AUDITORIA, t: 'REGIONAL', i: '10' }],
};

const gestorLoja = {
  sub: '3',
  perms: [PERM.AUDITORIA_LISTAR, PERM.JUSTIFICATIVA_REGISTRAR],
  escopos: [{ p: PERFIS.GESTOR_LOJA, t: 'LOJA', i: '17908' }],
};

const auditorSemVinculo = { sub: '4', perms: [PERM.AUDITORIA_CONTAR], escopos: [] };

describe('permissaoService — permissões', () => {
  it('admin tem qualquer permissão, mesmo sem constar na lista', () => {
    assert.equal(permissao.temPermissao(admin, PERM.AUDITORIA_REABRIR), true);
    assert.equal(permissao.temPermissao(admin, 'permissao.que.nao.existe'), true);
  });

  it('não-admin só tem o que está na lista', () => {
    assert.equal(permissao.temPermissao(gestorRegional, PERM.AUDITORIA_CRIAR), true);
    assert.equal(permissao.temPermissao(gestorRegional, PERM.AUDITORIA_REABRIR), false);
  });

  it('principal ausente nunca tem permissão', () => {
    assert.equal(permissao.temPermissao(null, PERM.AUDITORIA_LISTAR), false);
    assert.equal(permissao.temPermissao(undefined, PERM.AUDITORIA_LISTAR), false);
  });

  it('temAlgumaPermissao aceita qualquer uma da lista', () => {
    assert.equal(
      permissao.temAlgumaPermissao(gestorLoja, [PERM.AUDITORIA_APROVAR, PERM.AUDITORIA_LISTAR]),
      true,
    );
    assert.equal(
      permissao.temAlgumaPermissao(gestorLoja, [PERM.AUDITORIA_APROVAR, PERM.USUARIO_CRIAR]),
      false,
    );
  });

  it('temTodasPermissoes exige a lista inteira', () => {
    assert.equal(
      permissao.temTodasPermissoes(gestorRegional, [PERM.AUDITORIA_LISTAR, PERM.AUDITORIA_CRIAR]),
      true,
    );
    assert.equal(
      permissao.temTodasPermissoes(gestorRegional, [PERM.AUDITORIA_LISTAR, PERM.AUDITORIA_APROVAR]),
      false,
    );
  });
});

describe('permissaoService — escopo', () => {
  it('admin alcança qualquer loja', () => {
    const escopo = permissao.resolverEscopo(admin);
    assert.equal(escopo.global, true);
    assert.equal(permissao.podeAcessarLoja(admin, { lojaId: 99999 }), true);
  });

  it('gestor regional alcança loja da sua regional, não de outra', () => {
    assert.equal(
      permissao.podeAcessarLoja(gestorRegional, { lojaId: '17908', regionalId: '10' }),
      true,
    );
    assert.equal(
      permissao.podeAcessarLoja(gestorRegional, { lojaId: '20114', regionalId: '11' }),
      false,
    );
  });

  it('gestor de loja alcança apenas a própria loja', () => {
    assert.equal(permissao.podeAcessarLoja(gestorLoja, { lojaId: '17908' }), true);
    assert.equal(permissao.podeAcessarLoja(gestorLoja, { lojaId: '20114' }), false);
  });

  it('usuário sem vínculo não alcança loja alguma', () => {
    const escopo = permissao.resolverEscopo(auditorSemVinculo);
    assert.equal(escopo.vazio, true);
    assert.equal(permissao.podeAcessarLoja(auditorSemVinculo, { lojaId: '17908' }), false);
  });

  it('compara ids como string — 17908 e "17908" são a mesma loja', () => {
    assert.equal(permissao.podeAcessarLoja(gestorLoja, { lojaId: 17908 }), true);
  });
});

describe('permissaoService — filtro SQL de escopo', () => {
  it('escopo global não restringe a query', () => {
    const { sql, parametros } = permissao.filtroEscopoSql(admin, {
      colunaLoja: 'l.id',
      colunaRegional: 'l.regional_id',
      proximoIndice: 1,
    });
    assert.equal(sql, 'TRUE');
    assert.deepEqual(parametros, []);
  });

  it('escopo vazio nega tudo — nunca "esquece" o filtro e vaza', () => {
    const { sql } = permissao.filtroEscopoSql(auditorSemVinculo, {
      colunaLoja: 'l.id',
      colunaRegional: 'l.regional_id',
      proximoIndice: 1,
    });
    assert.equal(sql, 'FALSE');
  });

  it('numera os placeholders a partir do índice informado', () => {
    const principal = {
      escopos: [
        { p: PERFIS.GESTOR_LOJA, t: 'LOJA', i: '1' },
        { p: PERFIS.GESTOR_AUDITORIA, t: 'REGIONAL', i: '7' },
      ],
    };
    const { sql, parametros } = permissao.filtroEscopoSql(principal, {
      colunaLoja: 'l.id',
      colunaRegional: 'l.regional_id',
      proximoIndice: 3,
    });
    assert.equal(sql, '(l.id = ANY($3::bigint[]) OR l.regional_id = ANY($4::bigint[]))');
    assert.deepEqual(parametros, [['1'], ['7']]);
  });

  it('vínculo só regional sem coluna de regional na query nega o acesso', () => {
    const principal = { escopos: [{ p: PERFIS.GESTOR_AUDITORIA, t: 'REGIONAL', i: '7' }] };
    const { sql } = permissao.filtroEscopoSql(principal, {
      colunaLoja: 'a.loja_id',
      proximoIndice: 1,
    });
    assert.equal(sql, 'FALSE');
  });
});

describe('permissaoService — RN-36 autoauditoria', () => {
  it('detecta responsável pela loja escalado como auditor da própria loja', () => {
    const vinculos = [{ perfil: PERFIS.GESTOR_LOJA, escopo_tipo: 'LOJA', escopo_id: '17908' }];
    assert.equal(permissao.ehAutoauditoria(vinculos, '17908'), true);
    assert.equal(permissao.ehAutoauditoria(vinculos, 17908), true);
    assert.equal(permissao.ehAutoauditoria(vinculos, '20114'), false);
  });

  it('gestor de auditoria com escopo de loja não configura autoauditoria', () => {
    const vinculos = [{ perfil: PERFIS.GESTOR_AUDITORIA, escopo_tipo: 'LOJA', escopo_id: '17908' }];
    assert.equal(permissao.ehAutoauditoria(vinculos, '17908'), false);
  });
});
