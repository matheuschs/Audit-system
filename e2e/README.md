# Automação do fluxo completo de uma auditoria (Playwright)

Roteiro que percorre **uma auditoria inteira pela interface**, como duas pessoas fariam, e confere o resultado
em cada etapa. Leva cerca de 30 segundos e sai com código `0` (passou) ou `1` (falhou).

| Quem | O que faz |
|---|---|
| **Gestor** (desktop) | cria a auditoria (loja, 2 setores, equipe), inicia a contagem |
| **Auditor** (celular) | vê a auditoria em *Minhas auditorias*, abre o setor, bipa, termina cada setor |
| **Gestor** | confere o que cada setor contou, finaliza a contagem, importa o saldo (CSV), faz a recontagem por edição, finaliza a auditoria e baixa a planilha de lançamento |

**Cenário** (saldo × contado):

| Produto | Saldo | Contado | Resultado |
|---|---|---|---|
| Perfume E2E A | 10 | 10 (setor 1) | conforme |
| Hidratante E2E B | 6 | 5 (4 no setor 1 + 1 no setor 2) | falta 1 → o **gestor** acha o 6º em *Divergências* → conforme |
| Sabonete E2E C | 3 | 2 (setor 2) | falta 1 → o **auditor** acha o 3º pelo *Mapeamento* (clica no produto) → conforme |

Conferências principais: acuracidade 33,33% e impacto de R$ 28,00 depois do saldo; 66,67% e R$ 8,00 depois da recontagem do
gestor; 100% e R$ 0,00 depois da recontagem do auditor; checklist de encerramento 3 de 3; auditoria **Finalizada**; planilha
de lançamento exatamente `loja;SKU;10`, `loja;SKU;6` e `loja;SKU;3`.

## Segundo roteiro: o Auditor conduz a auditoria (RN-58)

`auditor-conduz.mjs` (mesmo jeito de rodar) confere que o **Auditor** faz o que o gestor faz na auditoria: cria a auditoria
sem equipe, vê o **Próximos passos**, inclui um colega em **Gerenciar equipe**, agenda e inicia a contagem, e **o colega
incluído e o dono conseguem bipar**.

## Preparar (uma vez)

```powershell
$env:Path += ";C:\Program Files\nodejs"      # o Node não está no PATH
cd C:\Users\usuario\stocklens\e2e
npm install
```

O Chromium é o que o Playwright já baixou em `ms-playwright` (procurado sozinho). Para usar outro: `E2E_CHROME=<caminho>`.

## Rodar

```powershell
node --env-file=../.env fluxo-completo.mjs
```

O `--env-file=../.env` é para o banco: o roteiro cria a massa de teste direto nele e a **apaga no fim** (também quando
falha). O sistema precisa estar no ar em `http://localhost:8080` (frontend + `stocklens_backend` + Postgres).

| Variável | Para quê |
|---|---|
| `E2E_URL` | outro endereço do sistema (padrão `http://localhost:8080`) |
| `E2E_LOJA` | código da loja a auditar (padrão: a primeira loja ativa sem auditoria aberta) |
| `E2E_VISIVEL=1` | abre o navegador para você acompanhar |
| `E2E_MANTER=1` | não apaga a massa no fim (para inspecionar a auditoria depois) |

## O que ele cria e apaga

- 2 usuários descartáveis (`e2e.gestor.*` e `e2e.auditor.*@exemplo.local`), 3 produtos `E2E…` com EAN-13 válido e a
  auditoria da loja escolhida. Tudo some no fim.
- **Rode em ambiente de desenvolvimento.** A loja escolhida fica com uma auditoria aberta durante o teste (só pode haver
  uma por loja) e a auditoria é apagada ao terminar.
- Os usuários nascem com ID baixo e livre de propósito: as telas de nova auditoria e de equipe carregam só os 200
  primeiros usuários, e um usuário novo (ID alto) nem aparece para ser escolhido.

## Relatório

Cada execução grava em `e2e/relatorio/<data-hora>/` (ignorado pelo git): uma captura de tela por etapa (`NN-etapa.png`),
a planilha de lançamento baixada e o `resultado.json` com tempo e resultado de cada etapa. Se uma etapa falha, a captura
`NN-etapa-ERRO.png` mostra a tela naquele momento e a mensagem diz o que não apareceu.
