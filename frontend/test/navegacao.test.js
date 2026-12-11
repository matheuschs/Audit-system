import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarNavegacao, itemAtivo, grupoDaRota } from '../src/components/layout/navegacao.js';

/** Simula `sessao` (ADMIN libera qualquer permissão, como no app real). */
function acessoDe(perfis, permissoes = []) {
  const admin = perfis.includes('ADMIN');
  return {
    pode: (p) => admin || permissoes.includes(p),
    temPerfil: (p) => perfis.includes(p),
  };
}

const ADMIN = acessoDe(['ADMIN']);
const AUDITOR = acessoDe(['AUDITOR'], ['auditoria.listar', 'produto.listar', 'desempenho.visualizar']);
const GESTOR = acessoDe(['GESTOR_AUDITORIA'], [
  'indicador.visualizar', 'auditoria.listar', 'agenda.visualizar', 'auditoria.analisar',
  'loja.listar', 'produto.listar', 'desempenho.equipe_visualizar',
]);

test('ADMIN vê atalhos + os quatro grupos, sem Meu Desempenho', () => {
  const nav = montarNavegacao(ADMIN);
  assert.equal(nav.plana, false);
  assert.deepEqual(nav.atalhos.map((i) => i.id), ['central', 'prioridades']);
  assert.deepEqual(nav.grupos.map((g) => g.id), ['operacao', 'analises', 'cadastros', 'administracao']);
  const analises = nav.grupos.find((g) => g.id === 'analises');
  // ADMIN só tem a hierarquia, não a lista plana de auditores.
  assert.deepEqual(analises.itens.map((i) => i.id), ['indicadores', 'equipes-organizacao']);
});

test('AUDITOR recebe lista plana: Minhas auditorias, Meu Desempenho, Produtos', () => {
  const nav = montarNavegacao(AUDITOR);
  assert.equal(nav.plana, true);
  // A lista geral de auditorias não é dele (exige `agenda.visualizar`).
  assert.deepEqual(nav.itens.map((i) => i.rotulo), ['Minhas auditorias', 'Meu Desempenho', 'Produtos']);
});

test('telas de setor e de contagem marcam "Minhas auditorias" no menu do AUDITOR', () => {
  const nav = montarNavegacao(AUDITOR);
  for (const rota of ['/minhas-auditorias', '/auditorias/12/setores', '/auditorias/12/contagem/3']) {
    assert.equal(itemAtivo(nav.itens, rota)?.id, 'minhas-auditorias', rota);
  }
});

test('o Gestor mantém a lista geral e não recebe "Minhas auditorias"', () => {
  const nav = montarNavegacao(GESTOR);
  assert.ok(nav.itens.some((i) => i.id === 'auditorias'));
  assert.ok(!nav.itens.some((i) => i.id === 'minhas-auditorias'));
});

test('grupo sem item permitido some; acesso parcial mostra só o permitido', () => {
  const nav = montarNavegacao(GESTOR);
  assert.equal(nav.grupos.some((g) => g.id === 'administracao'), false);
  const cadastros = nav.grupos.find((g) => g.id === 'cadastros');
  assert.deepEqual(cadastros.itens.map((i) => i.id), ['lojas', 'regionais', 'marcas', 'produtos']);
});

test('rota determina o grupo aberto (deep link)', () => {
  const nav = montarNavegacao(ADMIN);
  const casos = {
    '/auditorias': 'operacao',
    '/auditorias/12/contagem/3': 'operacao',
    '/agenda': 'operacao',
    '/nao-conformidades': 'operacao',
    '/dashboard': 'analises',
    '/indicadores/evolucao-loja/4': 'analises',
    '/desempenho/organizacao/9/equipe/2': 'analises',
    '/lojas/importar': 'cadastros',
    '/produtos/7': 'cadastros',
    '/usuarios': 'cadastros',
    '/logs': 'administracao',
    '/configuracoes': 'administracao',
  };
  for (const [rota, grupo] of Object.entries(casos)) {
    assert.equal(grupoDaRota(nav, rota)?.id, grupo, rota);
  }
  assert.equal(grupoDaRota(nav, '/central'), null);
  assert.equal(grupoDaRota(nav, '/prioridades'), null);
  assert.equal(grupoDaRota(nav, '/notificacoes'), null);
});

test('item ativo é único e respeita fronteira de segmento', () => {
  const nav = montarNavegacao(ADMIN);
  assert.equal(itemAtivo(nav.itens, '/lojas/importar')?.id, 'lojas');
  assert.equal(itemAtivo(nav.itens, '/lojasx'), null);
  assert.equal(itemAtivo(nav.itens, '/'), null);
  const gestor = montarNavegacao(GESTOR);
  assert.equal(itemAtivo(gestor.itens, '/desempenho/equipe/5')?.id, 'equipes-gestor');
});
