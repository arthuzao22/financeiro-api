-- =============================================================================
-- ZFlow · migration categorias_em_uso (S4.F1; pendência P-36, decisão D56)
-- Categoria que aparece em titulo_rateios de algum título não cancelado (mesma empresa) não muda
-- analitica nem natureza: a classificação já usada por um título vivo (DRE pela competência, RN-02)
-- não pode virar sintética nem trocar de natureza por baixo dele. linha_dre_id, nome, codigo,
-- pai_id e ativo seguem livres. O service recusa antes com 422 categoria_em_uso; este gatilho é a
-- rede de segurança (vale para todos, inclusive sistema e dono do schema).
-- Recusa: SQLSTATE 23514, CONSTRAINT categorias_em_uso (como os demais gatilhos de categorias).
--
-- Produção: CREATE FUNCTION/CREATE TRIGGER pegam SHARE ROW EXCLUSIVE em categorias por instantes
-- (só catálogo; leituras seguem, escritas em categorias esperam o COMMIT). Sem backfill, sem
-- mudança de dado. Categoria que hoje já esteja fora da regra não existe por construção (a regra
-- só olha mudanças); o gatilho confere só o próximo UPDATE de analitica/natureza.
-- Rollback (como dono do schema):
--   DROP TRIGGER categorias_em_uso ON categorias; DROP FUNCTION categorias_em_uso();
--   npx prisma migrate resolve --rolled-back 20261218212741_categorias_em_uso
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- Confere se há rateio de título não cancelado da mesma empresa apontando para a categoria. A busca
-- usa titulo_rateios_categoria_ix (organizacao_id, categoria_id) e junta titulos por titulos_organizacao_id_uk.
-- Concorrência: a função é volátil, então em READ COMMITTED cada consulta dela tira um snapshot
-- novo, depois de o UPDATE já ter esperado a trava da linha da categoria: vê todo rateio já
-- confirmado. Um rateio inserido em paralelo e ainda não confirmado não é visto (a FK do rateio
-- pega FOR KEY SHARE, que não conflita com o UPDATE de colunas não-chave); por isso o service
-- trava a categoria (SELECT ... FOR UPDATE) antes de conferir e antes de gravar rateio, e o banco
-- fecha o resto do caso comum.
CREATE FUNCTION categorias_em_uso() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1
               FROM titulo_rateios r
               JOIN titulos t ON t.organizacao_id = r.organizacao_id AND t.id = r.titulo_id
              WHERE r.organizacao_id = NEW.organizacao_id
                AND r.categoria_id = NEW.id
                AND t.status <> 'cancelado') THEN
    RAISE EXCEPTION 'categorias: categoria com rateio de título não cancelado não muda analitica nem natureza'
      USING ERRCODE = '23514', CONSTRAINT = 'categorias_em_uso';
  END IF;
  RETURN NEW;
END$$;

-- BEFORE: recusa antes de gravar; WHEN evita a consulta quando analitica e natureza não mudam.
CREATE TRIGGER categorias_em_uso
  BEFORE UPDATE OF analitica, natureza ON categorias
  FOR EACH ROW
  WHEN (OLD.analitica IS DISTINCT FROM NEW.analitica OR OLD.natureza IS DISTINCT FROM NEW.natureza)
  EXECUTE FUNCTION categorias_em_uso();

-- Ninguém chama a função direto: o gatilho roda como o dono (SECURITY DEFINER).
REVOKE EXECUTE ON FUNCTION categorias_em_uso() FROM PUBLIC;

COMMIT;
