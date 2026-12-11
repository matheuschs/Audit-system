import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  acaoDaAuditoria, agrupar, saudacao, saudacaoDeFim, terminouTudo,
} from '../src/pages/auditorias/minhasAuditorias.js';

const base = {
  id: '7', status: 'EM_CONTAGEM', grupo: 'HOJE', setores_atribuidos: true, setores_livres: true, usa_areas: true, meus_setores: [],
};
const setor = (minha_parte, setor_status = minha_parte ?? 'PENDENTE') => ({ id: '1', nome: '3', minha_parte, setor_status });

test('em contagem com setores atribuídos: leva à lista dos setores dele', () => {
  const acao = acaoDaAuditoria({ ...base, meus_setores: [setor('PENDENTE')] });
  assert.deepEqual(acao, { rotulo: 'Começar a contar', href: '/auditorias/7/setores' });
});

test('depois de começar um setor, o botão vira "Continuar contagem"', () => {
  assert.equal(acaoDaAuditoria({ ...base, meus_setores: [setor('EM_CONTAGEM')] }).rotulo, 'Continuar contagem');
  assert.equal(acaoDaAuditoria({ ...base, meus_setores: [setor('CONCLUIDA'), setor('PENDENTE')] }).rotulo, 'Continuar contagem');
});

test('recontagem: "Recontar", e nos setores atribuídos leva à lista do que recontar', () => {
  const acao = acaoDaAuditoria({ ...base, status: 'EM_RECONTAGEM', meus_setores: [setor('PENDENTE')] });
  assert.deepEqual(acao, { rotulo: 'Recontar', href: '/auditorias/7/recontagem' });
  // Modelo antigo: sem lista própria, segue para os setores/bipagem como sempre.
  const antiga = acaoDaAuditoria({ ...base, status: 'EM_RECONTAGEM', setores_atribuidos: false, usa_areas: false });
  assert.deepEqual(antiga, { rotulo: 'Recontar', href: '/auditorias/7/contagem' });
});

test('o texto de fim explica a recontagem por edição e cita Minhas auditorias', () => {
  assert.match(saudacaoDeFim(), /recontar/);
  assert.match(saudacaoDeFim(), /Minhas auditorias/);
});

test('setores livres: contagem encerrada leva às divergências para recontar', () => {
  for (const status of ['CONTAGEM_FINALIZADA', 'EM_ANALISE']) {
    assert.deepEqual(acaoDaAuditoria({ ...base, status }), {
      rotulo: 'Ver divergências e recontar', href: '/auditorias/7/divergencias',
    });
  }
});

test('auditoria antiga sem áreas vai direto para a bipagem; com áreas, para os setores', () => {
  const antiga = { ...base, setores_atribuidos: false, usa_areas: false };
  assert.equal(acaoDaAuditoria(antiga).href, '/auditorias/7/contagem');
  assert.equal(acaoDaAuditoria({ ...antiga, usa_areas: true }).href, '/auditorias/7/setores');
});

test('antes de o gestor iniciar não há botão, só o aviso de quem decide', () => {
  for (const status of ['AGENDADA', 'PREPARANDO']) {
    const acao = acaoDaAuditoria({ ...base, status });
    assert.equal(acao.href, undefined);
    assert.match(acao.espera, /gestor/);
  }
});

test('terminou tudo só quando TODOS os setores da auditoria fecharam (setores livres)', () => {
  assert.equal(terminouTudo({ ...base, meus_setores: [setor('CONCLUIDA'), setor(null, 'CONCLUIDA')] }), true);
  // A parte dele acabou, mas o setor do colega segue aberto: ainda há onde bipar.
  assert.equal(terminouTudo({ ...base, meus_setores: [setor('CONCLUIDA'), setor(null, 'EM_CONTAGEM')] }), false);
  assert.equal(terminouTudo({ ...base, meus_setores: [] }), false);
  assert.equal(terminouTudo({ ...base, setores_atribuidos: false, meus_setores: [setor('CONCLUIDA')] }), false);
});

test('agrupa pelo grupo do servidor, mantendo a ordem', () => {
  const g = agrupar([
    { id: '1', grupo: 'HOJE' }, { id: '2', grupo: 'PROXIMA' }, { id: '3', grupo: 'ATRASADA' }, { id: '4', grupo: 'HOJE' },
  ]);
  assert.deepEqual(g.hoje.map((a) => a.id), ['1', '4']);
  assert.deepEqual(g.atrasadas.map((a) => a.id), ['3']);
  assert.deepEqual(g.proximas.map((a) => a.id), ['2']);
});

test('saudação pela hora', () => {
  assert.equal(saudacao(new Date(2026, 9, 30, 8)), 'Bom dia');
  assert.equal(saudacao(new Date(2026, 9, 30, 14)), 'Boa tarde');
  assert.equal(saudacao(new Date(2026, 9, 30, 20)), 'Boa noite');
});
