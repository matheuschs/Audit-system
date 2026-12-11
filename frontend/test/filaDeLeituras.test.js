import test from 'node:test';
import assert from 'node:assert/strict';

import { capturarLeitura, criarFilaDeLeituras } from '../src/utils/filaDeLeituras.js';

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

/** Simula o campo + o leitor: cada "tecla" do código entra no campo, depois o Enter dispara `aoEnter`. */
function simularRajada(codigos, aoEnter, campo) {
  for (const codigo of codigos) {
    for (const tecla of codigo) campo.value += tecla;
    aoEnter();
  }
}

test('capturarLeitura limpa o campo no mesmo tick, antes de qualquer await', () => {
  const campo = { value: ' 7890000000011 ' };
  const valor = capturarLeitura(campo, () => { campo.value = ''; });
  assert.equal(valor, '7890000000011');
  assert.equal(campo.value, '');
});

test('capturarLeitura com campo vazio não limpa nem devolve nada', () => {
  let limpou = false;
  const campo = { value: '   ' };
  assert.equal(capturarLeitura(campo, () => { limpou = true; }), null);
  assert.equal(limpou, false);
});

test('rajada sem pausa: nenhuma leitura sai colada, cortada ou perdida, e na ordem de chegada', async () => {
  const campo = { value: '' };
  const gravadas = [];
  const enfileirar = criarFilaDeLeituras(async (codigo) => {
    await pausa(5); // resolver no catálogo / gravar na fila local é assíncrono
    gravadas.push(codigo);
  });
  const registrar = () => {
    const codigo = capturarLeitura(campo, () => { campo.value = ''; });
    if (codigo) enfileirar(codigo);
  };

  const esperadas = Array.from({ length: 20 }, (_, i) => `78904040000${String(i).padStart(2, '0')}`);
  simularRajada(esperadas, registrar, campo);
  while (gravadas.length < esperadas.length) await pausa(10);

  assert.deepEqual(gravadas, esperadas);
});

test('a fila processa em série: o item seguinte só começa quando o anterior termina', async () => {
  let ativos = 0;
  let maximo = 0;
  const enfileirar = criarFilaDeLeituras(async () => {
    ativos += 1;
    maximo = Math.max(maximo, ativos);
    await pausa(3);
    ativos -= 1;
  });
  await Promise.all(['a', 'b', 'c', 'd'].map(enfileirar));
  assert.equal(maximo, 1);
});

test('falha em uma leitura não trava as seguintes', async () => {
  const feitas = [];
  const enfileirar = criarFilaDeLeituras(async (item) => {
    if (item === 'ruim') throw new Error('falhou');
    feitas.push(item);
  });
  const p1 = enfileirar('ruim');
  const p2 = enfileirar('boa');
  await assert.rejects(p1, /falhou/);
  await p2;
  assert.deepEqual(feitas, ['boa']);
});

test('modelo antigo (limpa só depois do await) cola leituras: o teste enxerga o defeito', async () => {
  const campo = { value: '' };
  const lidas = [];
  const registrarAntigo = async () => {
    const codigo = campo.value.trim();
    if (!codigo) return;
    await pausa(5);
    lidas.push(codigo);
    campo.value = '';
  };
  simularRajada(['111', '222'], registrarAntigo, campo);
  await pausa(30);
  assert.notDeepEqual(lidas, ['111', '222']);
});
