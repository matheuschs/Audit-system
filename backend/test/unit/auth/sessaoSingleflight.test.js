import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

import usuarioRepo from '../../../src/repositories/usuario.repository.js';
import sessaoService from '../../../src/services/auth/sessaoService.js';
import sessaoCache from '../../../src/services/auth/sessaoCache.js';

/**
 * Cache frio + abertura de SPA = várias requisições simultâneas com o mesmo token. Elas precisam
 * dividir UMA ida ao banco (e UMA consulta), e uma invalidação durante a carga não pode deixar o
 * estado velho em cache.
 */

const principal = { sub: '9001', fam: null, perms: ['a.ler'], escopos: [{ p: 'AUDITOR', t: 'GLOBAL', i: null }] };
const estadoDoBanco = {
  ativo: true,
  removido_em: null,
  deve_trocar_senha: false,
  sessao_ativa: true,
  permissoes: ['a.ler'],
  vinculos: [{ perfil: 'AUDITOR', escopo_tipo: 'GLOBAL', escopo_id: null }],
};

let chamadas;
let portao;

function esperarBanco(valor) {
  return async () => {
    chamadas += 1;
    if (portao) await portao.promessa;
    return typeof valor === 'function' ? valor() : valor;
  };
}

function abrirPortao() {
  let liberar;
  const promessa = new Promise((r) => { liberar = r; });
  portao = { promessa, liberar };
}

beforeEach(() => {
  chamadas = 0;
  portao = null;
  sessaoCache.limparCache();
  mock.method(usuarioRepo, 'buscarEstadoDaSessao', esperarBanco(estadoDoBanco));
  // Se a implementação voltasse às 3 consultas, elas contariam aqui também.
  mock.method(usuarioRepo, 'listarPermissoes', esperarBanco(['a.ler']));
  mock.method(usuarioRepo, 'listarVinculos', esperarBanco([]));
});

afterEach(() => {
  mock.restoreAll();
  sessaoCache.limparCache();
});

describe('revalidação do token: singleflight', () => {
  it('20 requisições paralelas com cache frio fazem 1 ida ao banco', async () => {
    abrirPortao();
    const todas = Promise.all(Array.from({ length: 20 }, () => sessaoService.validar(principal)));
    portao.liberar();
    const respostas = await todas;
    assert.equal(respostas.length, 20);
    assert.equal(chamadas, 1);
    await sessaoService.validar(principal);
    assert.equal(chamadas, 1, 'a seguinte vem do cache');
  });

  it('erro do banco não fica em cache: a próxima tentativa consulta de novo', async () => {
    let falhar = true;
    mock.method(usuarioRepo, 'buscarEstadoDaSessao', async () => {
      chamadas += 1;
      if (falhar) throw new Error('banco fora');
      return estadoDoBanco;
    });
    await assert.rejects(sessaoService.validar(principal), /banco fora/);
    falhar = false;
    await sessaoService.validar(principal);
    assert.equal(chamadas, 2);
  });

  it('invalidar durante uma carga em voo não deixa o estado velho em cache', async () => {
    abrirPortao();
    const velha = sessaoService.validar(principal);
    sessaoCache.invalidarUsuario('9001');
    // estado novo: usuário desativado
    mock.method(usuarioRepo, 'buscarEstadoDaSessao', async () => {
      chamadas += 1;
      return { ...estadoDoBanco, ativo: false };
    });
    portao.liberar();
    await velha; // a requisição que já estava em voo termina com o que leu
    await assert.rejects(sessaoService.validar(principal), (e) => e.status === 401);
  });

  it('o cache tem teto: não passa do limite e descarta os mais antigos', async () => {
    for (let i = 0; i < 6000; i += 1) {
      await sessaoCache.obter(`k${i}`, `u${i}`, async () => ({ deveTrocarSenha: false }));
    }
    assert.ok(sessaoCache.tamanho() <= 5000);
    assert.equal(sessaoCache.ler('k0'), null);
    assert.ok(sessaoCache.ler('k5999'));
  });
});
