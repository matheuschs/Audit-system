import { withTransaction } from '../src/config/database.js';

/**
 * Triggers de imutabilidade desligados durante o teardown (e religados no fim da MESMA transação).
 * Inclui os da migration 069 (auditoria finalizada, agregado da contagem, movimentação, ajuste,
 * versão substituída e cabeçalho do snapshot). Teste: `limpezaReligaTriggers.test.js`.
 */
export const GATILHOS_DO_TEARDOWN = [
  ['audit_logs', 'audit_logs_imutavel'],
  ['auditoria_status_historico', 'status_historico_imutavel'],
  ['auditoria_snapshot_itens', 'snapshot_itens_imutaveis'],
  ['auditoria_scans', 'scans_imutaveis'],
  ['auditoria_contagem_ia_analises', 'ia_analises_imutaveis'],
  ['auditoria_itens_resultado', 'resultado_imutavel_pos_encerramento'],
  ['auditoria_evidencias', 'evidencias_imutaveis_pos_encerramento'],
  ['auditoria_indicadores', 'indicadores_imutaveis_pos_encerramento'],
  ['auditoria_justificativas', 'justificativas_imutaveis_pos_encerramento'],
  ['auditorias', 'auditorias_finalizada_imutavel'],
  ['auditoria_contagem_itens', 'contagem_itens_imutaveis_pos_encerramento'],
  ['auditoria_movimentacoes', 'movimentacoes_fato_imutavel'],
  ['auditoria_ajustes_quantidade', 'ajustes_quantidade_so_anexar'],
  ['auditoria_snapshot_itens', 'snapshot_itens_versao_substituida'],
  ['auditoria_snapshots', 'snapshots_cabecalho_congelado'],
];

/**
 * Remoção da massa criada por um teste de integração.
 *
 * Os testes rodam contra o mesmo banco de desenvolvimento em que vive a massa
 * de demonstração. Cada arquivo cria loja, produtos, auditoria e usuários com
 * sufixo único e precisa levá-los embora no fim — senão a tela de auditorias
 * do avaliador enche de "Loja Contagem a8fcc00d" a cada `npm test`.
 *
 * Duas coisas que a versão anterior deste teardown fazia sem funcionar, e que
 * este módulo existe para corrigir:
 *
 * · `UPDATE audit_logs SET auditoria_id = NULL` é recusado pelo trigger de
 *   imutabilidade da trilha. Como a chamada estava embrulhada em um
 *   `.catch(() => {})`, o erro sumia e a FK continuava impedindo apagar a
 *   auditoria — em silêncio, por três fases.
 *
 * · As linhas de `auditorias`, `lojas` e `produtos` nunca chegavam a ser
 *   apagadas: o teardown limpava só os filhos.
 *
 * Desligar o trigger da trilha é aceitável **aqui e no seed de
 * desenvolvimento**, e em lugar nenhum além disso: log de auditoria de um
 * teste não é prova de nada. A operação inteira roda numa transação, então o
 * `DISABLE` é desfeito junto com o resto se algo falhar no meio.
 *
 * A Fase 6 adicionou o primeiro teste que deixa uma auditoria de verdade em
 * `FINALIZADA` até o teardown (os testes de tratativa sempre reabriam ou
 * cancelavam antes do fim) — e é exatamente aí que a imutabilidade pós-
 * encerramento da RN-32 passou a barrar este módulo: os quatro triggers de
 * `impedir_alteracao_pos_encerramento`/`impedir_alteracao_justificativa_pos_encerramento`
 * (Fase 5) recusam `DELETE` em `auditoria_itens_resultado`, `auditoria_evidencias`,
 * `auditoria_indicadores` e `auditoria_justificativas` assim que o status é
 * `FINALIZADA`. Mesma lógica de exceção de sempre: desligados só durante esta
 * transação de teste.
 *
 * A alternativa mais durável seria um banco separado só para integração. Fica
 * registrado como opção; enquanto os testes compartilharem o banco de
 * desenvolvimento, é este teardown que impede a poluição.
 */
export async function limparMassaDeTeste({
  auditorias = [], lojas = [], produtos = [], usuarios = [],
} = {}) {
  if (!auditorias.length && !lojas.length && !produtos.length && !usuarios.length) return;

  await withTransaction(async (client) => {
    // Uma lista só para desligar e religar: as duas pontas não podem divergir.
    for (const [tabela, gatilho] of GATILHOS_DO_TEARDOWN) {
      await client.query(`ALTER TABLE ${tabela} DISABLE TRIGGER ${gatilho}`);
    }

    const arg = { auditorias, usuarios, lojas, produtos };

    // Ordem obrigatória: dos netos para os avós. `auditorias.snapshot_id`
    // aponta para os snapshots e os snapshots apontam para a auditoria, então
    // o vínculo é desfeito antes de qualquer DELETE dos dois lados.
    await client.query(
      'UPDATE auditorias SET snapshot_id = NULL WHERE id = ANY($1::bigint[])',
      [arg.auditorias],
    );

    const porAuditoria = [
      // Contagem visual por IA: referencia scan_id/evidencia_id, então vem
      // antes dos dois (senão a FK trava ao apagá-los).
      'DELETE FROM auditoria_contagem_ia_analises WHERE auditoria_id = ANY($1::bigint[])',
      // Fase 5: filhos de auditoria_itens_resultado (ou da própria auditoria)
      // vêm antes dele, senão a FK trava.
      'DELETE FROM auditoria_evidencias WHERE auditoria_id = ANY($1::bigint[])',
      `DELETE FROM auditoria_justificativas WHERE item_resultado_id IN
         (SELECT id FROM auditoria_itens_resultado WHERE auditoria_id = ANY($1::bigint[]))`,
      'DELETE FROM auditoria_indicadores WHERE auditoria_id = ANY($1::bigint[])',
      'DELETE FROM auditoria_erp_sincronizacoes WHERE auditoria_id = ANY($1::bigint[])',
      'DELETE FROM auditoria_notificacoes WHERE auditoria_id = ANY($1::bigint[])',
      // Motor de notificações: os envios pendem das notificações, e as
      // notificações da auditoria. `notificacoes` também pende de `usuarios`,
      // mas as de eventos de usuário/sistema não têm auditoria — essas são
      // apagadas mais abaixo, junto do usuário de teste.
      `DELETE FROM notificacao_envios WHERE notificacao_id IN
         (SELECT id FROM notificacoes WHERE auditoria_id = ANY($1::bigint[]))`,
      'DELETE FROM notificacoes WHERE auditoria_id = ANY($1::bigint[])',
      'DELETE FROM auditoria_aprovacoes  WHERE auditoria_id = ANY($1::bigint[])',
      'DELETE FROM auditoria_reaberturas WHERE auditoria_id = ANY($1::bigint[])',
      'DELETE FROM auditoria_itens_resultado WHERE auditoria_id = ANY($1::bigint[])',
      'DELETE FROM auditoria_movimentacoes   WHERE auditoria_id = ANY($1::bigint[])',
      'DELETE FROM auditoria_leituras_recusadas WHERE auditoria_id = ANY($1::bigint[])',
      'DELETE FROM auditoria_scans           WHERE auditoria_id = ANY($1::bigint[])',
      `DELETE FROM auditoria_contagem_itens WHERE contagem_id IN
         (SELECT id FROM auditoria_contagens WHERE auditoria_id = ANY($1::bigint[]))`,
      'DELETE FROM auditoria_contagens WHERE auditoria_id = ANY($1::bigint[])',
      `DELETE FROM auditoria_snapshot_itens WHERE snapshot_id IN
         (SELECT id FROM auditoria_snapshots WHERE auditoria_id = ANY($1::bigint[]))`,
      'DELETE FROM auditoria_snapshots WHERE auditoria_id = ANY($1::bigint[])',
      `DELETE FROM auditoria_importacao_erros WHERE importacao_id IN
         (SELECT id FROM auditoria_importacoes WHERE auditoria_id = ANY($1::bigint[]))`,
      'DELETE FROM auditoria_importacoes    WHERE auditoria_id = ANY($1::bigint[])',
      'DELETE FROM auditoria_area_auditores WHERE auditoria_id = ANY($1::bigint[])',
      'DELETE FROM auditoria_participantes  WHERE auditoria_id = ANY($1::bigint[])',
      'DELETE FROM auditoria_areas          WHERE auditoria_id = ANY($1::bigint[])',
      'DELETE FROM auditoria_status_historico WHERE auditoria_id = ANY($1::bigint[])',
      'DELETE FROM audit_logs               WHERE auditoria_id = ANY($1::bigint[])',
      'DELETE FROM auditorias               WHERE id = ANY($1::bigint[])',
    ];
    for (const sql of porAuditoria) await client.query(sql, [arg.auditorias]);

    // Notificações endereçadas ao usuário de teste que não pendem de auditoria
    // nenhuma (usuário criado, erro de sistema) — `notificacoes` referencia
    // `usuarios` com ON DELETE CASCADE, mas o usuário de teste é apagado por
    // DELETE explícito e a cascata só cobriria a notificação, não o envio.
    await client.query(
      `DELETE FROM notificacao_envios WHERE notificacao_id IN
         (SELECT id FROM notificacoes WHERE destinatario_usuario_id = ANY($1::bigint[]))`,
      [arg.usuarios],
    );
    await client.query(
      'DELETE FROM notificacoes WHERE destinatario_usuario_id = ANY($1::bigint[])',
      [arg.usuarios],
    );
    await client.query(
      'DELETE FROM notificacao_preferencias_evento WHERE usuario_id = ANY($1::bigint[])',
      [arg.usuarios],
    );
    await client.query(
      'DELETE FROM notificacao_preferencias_canal WHERE usuario_id = ANY($1::bigint[])',
      [arg.usuarios],
    );
    // Regras administrativas de envio (evento -> quem recebe -> canal): mesmo
    // risco de `configuracoes` logo abaixo — created_by/updated_by prendem o
    // usuário de teste mesmo quando o alvo da regra é outro usuário ou perfil.
    await client.query(
      `DELETE FROM notificacao_regras
        WHERE created_by = ANY($1::bigint[]) OR updated_by = ANY($1::bigint[])
           OR (alvo_tipo = 'USUARIO' AND alvo_valor = ANY($2::text[]))`,
      [arg.usuarios, arg.usuarios.map(String)],
    );

    // Parâmetro de loja alterado pelo teste (ex.: ligar `erp.*_habilitado` via
    // PUT /configuracoes/:chave) grava `created_by`/`updated_by` do usuário de
    // teste em `configuracoes` — sem apagar aqui, a FK trava a exclusão do
    // usuário do mesmo jeito que produtos/lojas travariam.
    await client.query(
      `DELETE FROM configuracoes
        WHERE (escopo_tipo = 'LOJA' AND escopo_id = ANY($1::bigint[]))
           OR created_by = ANY($2::bigint[]) OR updated_by = ANY($2::bigint[])`,
      [arg.lojas, arg.usuarios],
    );

    // Cadastros antes dos usuários: `lojas.created_by` e `produtos.created_by`
    // apontam para quem os criou, e no teste quem criou foi um usuário que
    // também está indo embora.
    //
    // O filtro por autor não é redundante com a lista explícita: a importação
    // cria produto sozinha quando o arquivo traz código desconhecido (RN-04),
    // e esses o teste nunca chega a registrar. Sem apanhá-los pelo autor, a FK
    // trava a exclusão do usuário e o teardown inteiro falha.
    // Importação de cadastro de SKUs: `created_by`/`aplicada_por` apontam para
    // o usuário de teste, e a tabela não pende de auditoria nenhuma — então
    // não é apanhada pelo bloco `porAuditoria` acima. Mesma classe de FK que
    // `configuracoes`: sem este DELETE, o teardown falha ao apagar o usuário.
    // `loja_id` (catálogo de produtos por loja, migration
    // 1700000033_produto_importacoes_loja.js) também prende `lojas` sem
    // cascata — sem este terceiro filtro, o DELETE de `lojas` logo abaixo
    // falharia com a mesma classe de violação de FK.
    await client.query(
      `DELETE FROM produto_importacoes
        WHERE created_by = ANY($1::bigint[]) OR aplicada_por = ANY($1::bigint[])
           OR loja_id = ANY($2::bigint[])`,
      [arg.usuarios, arg.lojas],
    );

    // Importação em massa de usuários: mesma classe de FK que
    // `produto_importacoes` acima. E o efeito colateral que ela tem e as
    // outras não — usuários CRIADOS pela importação de teste nunca entram em
    // `arg.usuarios` (o teste só conhece o id de quem fez o UPLOAD, não os
    // ids gerados linha a linha) — por isso o segundo DELETE de usuários
    // abaixo é por `created_by`, não só pela lista explícita.
    await client.query(
      'DELETE FROM usuario_importacoes WHERE created_by = ANY($1::bigint[])',
      [arg.usuarios],
    );

    // Importação em massa de lojas: mesma classe de FK que
    // `produto_importacoes`/`usuario_importacoes` acima — `created_by` aponta
    // para o usuário de teste, e a tabela não pende de auditoria nenhuma.
    await client.query(
      'DELETE FROM loja_importacoes WHERE created_by = ANY($1::bigint[])',
      [arg.usuarios],
    );

    await client.query(
      `DELETE FROM produtos_codigos_barras
        WHERE produto_id = ANY($1::bigint[])
           OR produto_id IN (SELECT id FROM produtos WHERE created_by = ANY($2::bigint[]))`,
      [arg.produtos, arg.usuarios],
    );
    await client.query(
      'DELETE FROM produtos WHERE id = ANY($1::bigint[]) OR created_by = ANY($2::bigint[])',
      [arg.produtos, arg.usuarios],
    );
    await client.query(
      'DELETE FROM lojas WHERE id = ANY($1::bigint[]) OR created_by = ANY($2::bigint[])',
      [arg.lojas, arg.usuarios],
    );

    // Regional/marca criadas pelo teste junto da loja (campos obrigatórios
    // desde "Campos obrigatórios de loja"): mesma classe de FK que
    // `lojas`/`produtos` acima — `created_by`/`updated_by` prendem o usuário
    // de teste, e o teste não rastreia os ids gerados (só o de autor), então
    // o filtro é por autor, não por uma lista explícita.
    await client.query(
      'DELETE FROM regionais WHERE created_by = ANY($1::bigint[]) OR updated_by = ANY($1::bigint[])',
      [arg.usuarios],
    );
    await client.query(
      'DELETE FROM marcas WHERE created_by = ANY($1::bigint[]) OR updated_by = ANY($1::bigint[])',
      [arg.usuarios],
    );

    // Trilha gerada pelos usuários de teste fora do escopo de uma auditoria
    // (login, acesso negado). Sem apagá-la, a FK trava a exclusão do usuário.
    await client.query('DELETE FROM audit_logs WHERE usuario_id = ANY($1::bigint[])', [arg.usuarios]);
    await client.query('DELETE FROM push_subscricoes WHERE usuario_id = ANY($1::bigint[])', [arg.usuarios]);
    await client.query('DELETE FROM refresh_tokens WHERE usuario_id = ANY($1::bigint[])', [arg.usuarios]);
    // `auditor_metas.usuario_id` e `auditor_feedbacks.auditor_id` cascateiam
    // sozinhos ao apagar o usuário — aqui só por simetria. O que PRECISA
    // deste DELETE explícito é `auditor_feedbacks.gestor_id`: essa coluna não
    // tem `ON DELETE CASCADE` de propósito (histórico de quem deu feedback
    // não deveria sumir só porque o autor foi desativado depois), então um
    // gestor de teste que registrou feedback travaria aqui sem esta linha.
    await client.query('DELETE FROM auditor_feedbacks WHERE auditor_id = ANY($1::bigint[]) OR gestor_id = ANY($1::bigint[])', [arg.usuarios]);
    await client.query('DELETE FROM auditor_metas WHERE usuario_id = ANY($1::bigint[])', [arg.usuarios]);

    // Usuários CRIADOS por uma importação em massa de teste: não estão em
    // `arg.usuarios` (ver comentário acima, junto de `usuario_importacoes`),
    // então são apanhados por `created_by` apontando para quem fez o upload.
    // Precisam ser resolvidos ANTES do DELETE final de `usuarios_perfis`/
    // `usuarios`, e o próprio vínculo de perfil deles não tem outro dono.
    await client.query(
      `DELETE FROM usuarios_perfis WHERE usuario_id IN
         (SELECT id FROM usuarios WHERE created_by = ANY($1::bigint[]))`,
      [arg.usuarios],
    );
    await client.query('DELETE FROM refresh_tokens WHERE usuario_id IN (SELECT id FROM usuarios WHERE created_by = ANY($1::bigint[]))', [arg.usuarios]);
    await client.query('DELETE FROM audit_logs WHERE usuario_id IN (SELECT id FROM usuarios WHERE created_by = ANY($1::bigint[]))', [arg.usuarios]);
    await client.query('DELETE FROM usuarios WHERE created_by = ANY($1::bigint[])', [arg.usuarios]);

    await client.query('DELETE FROM usuarios_perfis WHERE usuario_id = ANY($1::bigint[])', [arg.usuarios]);
    await client.query('DELETE FROM usuarios WHERE id = ANY($1::bigint[])', [arg.usuarios]);

    // Sem `finally`: se algo acima falhar, a transação já está abortada e
    // qualquer comando adicional falharia com 25P02, escondendo o erro real.
    // O ROLLBACK devolve os triggers junto com o resto.
    for (const [tabela, gatilho] of GATILHOS_DO_TEARDOWN) {
      await client.query(`ALTER TABLE ${tabela} ENABLE TRIGGER ${gatilho}`);
    }
  });
}

export default { limparMassaDeTeste };
