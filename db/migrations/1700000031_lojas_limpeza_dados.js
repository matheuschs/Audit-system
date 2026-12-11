/**
 * Limpeza da base de lojas incompletas — regra nova de completude.
 *
 * Até esta migration, só `codigo_loja` e `nome_loja` eram obrigatórios em
 * todo o stack (banco, schema, service, importação). A partir de agora, uma
 * loja só pode operar (ficar ATIVA, aparecer em `/auditorias/nova`) com
 * Código, Nome, CNPJ, Regional, Marca, Cidade e UF — ver
 * `backend/src/services/cadastro/lojaValidator.js`, a fonte única desta
 * regra na camada de aplicação.
 *
 * Esta migration trata o que já existe no banco ANTES da regra valer:
 *
 *   1. Gera um relatório em `audit_logs` (uma entrada por loja incompleta
 *      viva, com snapshot + campos faltantes + decisão tomada) ANTES de
 *      qualquer DELETE/UPDATE — é a "foto" do que será afetado.
 *   2. Inativa (soft delete, `deleted_at` + `status='ENCERRADA'`) as
 *      incompletas que têm auditoria vinculada — apagar quebraria o
 *      histórico (`auditorias.loja_id` é FK NOT NULL sem ON DELETE).
 *   3. Exclui de fato (hard delete) as incompletas sem nenhuma auditoria
 *      vinculada — nunca existiram em uso real.
 *
 * Idempotente por construção: toda consulta parte de `deleted_at IS NULL`
 * cruzado com "algum campo obrigatório ausente", então rodar de novo depois
 * da primeira execução não encontra mais candidatas (as inativadas saíram
 * do universo `deleted_at IS NULL`; as excluídas não existem mais).
 *
 * Risco residual, documentado e não corrigido automaticamente aqui:
 * `usuarios_perfis.escopo_id` é polimórfico (`escopo_tipo='LOJA'`) sem FK
 * declarada — um usuário com escopo numa loja hard-deleted não impede o
 * DELETE (nada protege isso no banco), mas fica com um escopo "pendurado".
 * O relatório inclui a contagem de escopos por loja para dar visibilidade;
 * corrigir o escopo de um usuário específico é decisão humana.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    -- 1. Relatório — ANTES de qualquer DELETE/UPDATE.
    WITH incompletas AS (
      SELECT
        l.id,
        l.codigo_loja,
        l.nome_loja,
        l.nome_fantasia,
        l.cnpj,
        l.regional_id,
        l.marca_id,
        l.cidade,
        l.estado,
        l.status,
        EXISTS (
          SELECT 1 FROM auditorias a WHERE a.loja_id = l.id
        ) AS tem_auditoria,
        (
          SELECT count(*)::int FROM usuarios_perfis up
           WHERE up.escopo_tipo = 'LOJA' AND up.escopo_id = l.id
        ) AS escopos_usuario,
        ARRAY_REMOVE(ARRAY[
          CASE WHEN l.codigo_loja IS NULL OR btrim(l.codigo_loja) = '' THEN 'codigo_loja' END,
          CASE WHEN l.nome_loja   IS NULL OR btrim(l.nome_loja)   = '' THEN 'nome_loja'   END,
          CASE WHEN l.cnpj        IS NULL THEN 'cnpj'        END,
          CASE WHEN l.regional_id IS NULL THEN 'regional_id' END,
          CASE WHEN l.marca_id    IS NULL THEN 'marca_id'    END,
          CASE WHEN l.cidade IS NULL OR btrim(l.cidade) = '' THEN 'cidade' END,
          CASE WHEN l.estado IS NULL THEN 'estado' END
        ], NULL) AS campos_faltantes
      FROM lojas l
     WHERE l.deleted_at IS NULL
    ),
    relevantes AS (
      SELECT * FROM incompletas WHERE array_length(campos_faltantes, 1) > 0
    )
    INSERT INTO audit_logs (acao, entidade, entidade_id, valores_anteriores, contexto, created_at)
    SELECT
      'LIMPEZA_DADOS_INCOMPLETOS',
      'lojas',
      r.id,
      jsonb_build_object(
        'codigo_loja', r.codigo_loja,
        'nome_loja', r.nome_loja,
        'nome_fantasia', r.nome_fantasia,
        'cnpj', r.cnpj,
        'regional_id', r.regional_id,
        'marca_id', r.marca_id,
        'cidade', r.cidade,
        'estado', r.estado,
        'status', r.status,
        'campos_faltantes', to_jsonb(r.campos_faltantes)
      ),
      jsonb_build_object(
        'tem_auditoria', r.tem_auditoria,
        'escopos_usuario', r.escopos_usuario,
        'decisao', CASE WHEN r.tem_auditoria THEN 'INATIVADA' ELSE 'EXCLUIDA' END,
        'origem', 'migration-1700000031-lojas-limpeza-dados'
      ),
      now()
    FROM relevantes r;

    -- 2. Soft delete das incompletas COM histórico (auditoria vinculada).
    --    Preserva a linha: toda rota que lê auditoria antiga continua
    --    encontrando os dados da loja, porque nada aqui toca a tabela auditorias.
    UPDATE lojas l
       SET deleted_at = now(), status = 'ENCERRADA'
     WHERE l.deleted_at IS NULL
       AND EXISTS (SELECT 1 FROM auditorias a WHERE a.loja_id = l.id)
       AND (
             l.codigo_loja IS NULL OR btrim(l.codigo_loja) = ''
          OR l.nome_loja   IS NULL OR btrim(l.nome_loja)   = ''
          OR l.cnpj        IS NULL
          OR l.regional_id IS NULL
          OR l.marca_id    IS NULL
          OR l.cidade IS NULL OR btrim(l.cidade) = ''
          OR l.estado IS NULL
       );

    -- 3. Hard delete das incompletas SEM nenhum relacionamento de auditoria.
    --    O WHERE NOT EXISTS é intencional e explícito, além da própria FK
    --    auditorias.loja_id (sem ON DELETE) já impedir o delete de uma
    --    loja referenciada — dupla proteção, não depende de a transação
    --    abortar para manter o dado seguro.
    DELETE FROM lojas l
     WHERE l.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM auditorias a WHERE a.loja_id = l.id)
       AND (
             l.codigo_loja IS NULL OR btrim(l.codigo_loja) = ''
          OR l.nome_loja   IS NULL OR btrim(l.nome_loja)   = ''
          OR l.cnpj        IS NULL
          OR l.regional_id IS NULL
          OR l.marca_id    IS NULL
          OR l.cidade IS NULL OR btrim(l.cidade) = ''
          OR l.estado IS NULL
       );
  `);
}

export async function down(pgm) {
  // Não reversível por natureza: o hard delete do passo 3 destrói dado, e
  // "desinativar" o soft delete do passo 2 reintroduziria no sistema lojas
  // que a própria migration up() considerou invariavelmente incompletas sob
  // a regra vigente. O relatório em audit_logs (entidade='lojas',
  // acao='LIMPEZA_DADOS_INCOMPLETOS') é o que permite reconstruir manualmente
  // o que foi afetado, caso necessário.
  pgm.sql(`
    DO $$ BEGIN
      RAISE NOTICE
        'Migration 1700000031 não possui down automático. '
        'Consulte audit_logs WHERE acao = ''LIMPEZA_DADOS_INCOMPLETOS'' '
        'AND entidade = ''lojas'' para o relatório do que foi inativado/excluído.';
    END $$;
  `);
}
