-- =============================================================================
-- ZFlow · migration 08h movimentacoes_pessoa (S6.F3, docs/04 P13; decisão D87)
-- Cada baixa guarda a pessoa da época: trocar a pessoa do título depois do estorno não muda o histórico.
--   1. movimentacoes.pessoa_id, com FK composta para pessoas;
--   2. preenche o livro que já existe, com a imutabilidade desligada só dentro desta transação;
--   3. CHECK: obrigatória em pagamento e recebimento, nula nas avulsas e na transferência;
--   4. o estorno repete a pessoa da original (movimentacoes_lancar);
--   5. a pessoa da baixa é a do título de cada parcela (movimentacao_alocacoes_titulo);
--   6. a aplicação pode inserir a coluna. UPDATE e DELETE continuam recusados até para o dono.
-- 23514 = conteúdo inválido; 23503 = pessoa de outra empresa ou inexistente.
--
-- Preenchimento. Baixa viva: a pessoa atual do título, que titulos_proteger não deixa trocar enquanto há
-- baixa. Baixa estornada: o antes.pessoaId da primeira titulo.editar que trocou a pessoa depois dela; sem
-- nenhuma, a atual. "Depois" é o id da auditoria (IDENTITY), não o horário: created_at é o início da
-- transação, e quem esperou a trava do título começou antes do que veio primeiro. A baixa e a edição se
-- auditam com o título travado, então os ids seguem a ordem real. O horário só decide se a baixa não tem
-- auditoria. Estorno: a da original. Troca feita sem auditoria (SQL à mão) não se recupera.
-- O saldo não muda: no UPDATE só dispara movimentacoes_imutavel; lançar, par, fechamento e valor_baixado
-- são gatilhos de INSERT.
--
-- Trava: SHARE ROW EXCLUSIVE em pessoas (leitura segue; cadastro espera) e ACCESS EXCLUSIVE em
-- movimentacoes (leitura e escrita esperam) até o COMMIT. Nesta ordem: ninguém trava o livro e depois
-- grava em pessoas. Trava ocupada por mais de 400 ms: a migration desiste (55P03, que o Prisma mostra só
-- como "current transaction is aborted") e nada muda; marque com
-- npx prisma migrate resolve --rolled-back 20261226150000_movimentacoes_pessoa e rode de novo.
-- Produção: o tempo cresce com o livro (reescreve cada baixa e estorno); hoje são instantes. Com uma baixa
-- cujos títulos apontem pessoas diferentes, a migration PARA (21000) e nada muda. A API anterior não manda
-- pessoa_id e toda baixa e todo estorno de baixa dela passam a receber 23514: vão no mesmo deploy.
-- Rollback (como dono do schema, junto com a API anterior; perde a pessoa da época):
--   BEGIN;
--   SET LOCAL lock_timeout = '400ms';
--   LOCK TABLE pessoas IN SHARE ROW EXCLUSIVE MODE;
--   LOCK TABLE movimentacoes IN ACCESS EXCLUSIVE MODE;
--   recriar movimentacoes_lancar() e movimentacao_alocacoes_titulo() com CREATE OR REPLACE e o texto da
--     20261223165123_livro_movimentacoes;
--   ALTER TABLE movimentacoes DROP COLUMN pessoa_id;  -- leva a FK, o CHECK e o GRANT da coluna
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261226150000_movimentacoes_pessoa';
--   COMMIT;
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- Menos que o deadlock_timeout (1 s): quem desiste é a migration, não a operação do usuário.
SET LOCAL lock_timeout = '400ms';

LOCK TABLE pessoas IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE movimentacoes IN ACCESS EXCLUSIVE MODE;

-- -----------------------------------------------------------------------------
-- 1. A coluna. Nula só onde o CHECK do passo 3 permite.
-- -----------------------------------------------------------------------------
ALTER TABLE "movimentacoes" ADD COLUMN "pessoa_id" UUID;

-- -----------------------------------------------------------------------------
-- 2. Preenchimento: a única exceção à imutabilidade, numa coluna que acabou de nascer. O ACCESS EXCLUSIVE
--    impede outra sessão de aproveitar o gatilho desligado, e um erro desfaz também o DISABLE.
--    O DISTINCT sem LIMIT é a conferência: pessoas diferentes na mesma baixa dão mais de uma linha, e o
--    comando para. Baixa sem pessoa fica nula e para no CHECK.
-- -----------------------------------------------------------------------------
ALTER TABLE movimentacoes DISABLE TRIGGER movimentacoes_imutavel;

-- Baixa viva: a pessoa atual, sem olhar a auditoria.
UPDATE movimentacoes m
   SET pessoa_id = (
         SELECT DISTINCT t.pessoa_id
           FROM movimentacao_alocacoes a
           JOIN parcelas p ON p.organizacao_id = a.organizacao_id AND p.id = a.parcela_id
           JOIN titulos t ON t.organizacao_id = p.organizacao_id AND t.id = p.titulo_id
          WHERE a.organizacao_id = m.organizacao_id AND a.movimentacao_id = m.id)
 WHERE m.tipo IN ('pagamento', 'recebimento')
   AND NOT EXISTS (SELECT 1 FROM movimentacoes e
                    WHERE e.organizacao_id = m.organizacao_id AND e.estorno_de_id = m.id);

-- Baixa estornada: corte.id é a primeira auditoria da própria baixa (há uma por parcela).
UPDATE movimentacoes m
   SET pessoa_id = (
         SELECT DISTINCT coalesce(
                  (SELECT (l.antes ->> 'pessoaId')::uuid
                     FROM auditoria_logs l
                    WHERE l.organizacao_id = t.organizacao_id
                      AND l.entidade_tipo = 'titulo' AND l.entidade_id = t.id
                      AND l.acao = 'titulo.editar' AND l.antes ? 'pessoaId'
                      AND CASE WHEN corte.id IS NULL THEN l.created_at > m.created_at
                               ELSE l.id > corte.id END
                    ORDER BY l.id LIMIT 1),
                  t.pessoa_id)
           FROM movimentacao_alocacoes a
           JOIN parcelas p ON p.organizacao_id = a.organizacao_id AND p.id = a.parcela_id
           JOIN titulos t ON t.organizacao_id = p.organizacao_id AND t.id = p.titulo_id
          CROSS JOIN (SELECT min(b.id) AS id
                        FROM auditoria_logs b
                       WHERE b.organizacao_id = m.organizacao_id
                         AND b.entidade_tipo = 'baixa' AND b.entidade_id = m.id
                         AND b.acao IN ('baixa.pagar', 'baixa.receber')) corte
          WHERE a.organizacao_id = m.organizacao_id AND a.movimentacao_id = m.id)
 WHERE m.tipo IN ('pagamento', 'recebimento')
   AND EXISTS (SELECT 1 FROM movimentacoes e
                WHERE e.organizacao_id = m.organizacao_id AND e.estorno_de_id = m.id);

-- Estorno: a da original.
UPDATE movimentacoes e
   SET pessoa_id = o.pessoa_id
  FROM movimentacoes o
 WHERE o.organizacao_id = e.organizacao_id AND o.id = e.estorno_de_id AND o.pessoa_id IS NOT NULL;

ALTER TABLE movimentacoes ENABLE TRIGGER movimentacoes_imutavel;

-- -----------------------------------------------------------------------------
-- 3. FK composta (nada liga linhas de empresas diferentes) e CHECK. No estorno, quem confere é
--    movimentacoes_lancar, que vê a original.
-- -----------------------------------------------------------------------------
ALTER TABLE "movimentacoes" ADD CONSTRAINT "movimentacoes_pessoa_fk" FOREIGN KEY ("organizacao_id", "pessoa_id") REFERENCES "pessoas"("organizacao_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE movimentacoes
  ADD CONSTRAINT movimentacoes_pessoa_ck CHECK (
    tipo = 'estorno' OR (tipo IN ('pagamento', 'recebimento')) = (pessoa_id IS NOT NULL));

-- -----------------------------------------------------------------------------
-- 4. movimentacoes_lancar: o texto da 08 mais a pessoa no bloco do estorno. CREATE OR REPLACE mantém o dono,
--    o gatilho e o REVOKE de EXECUTE.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION movimentacoes_lancar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_original movimentacoes%ROWTYPE;
  v_ativo boolean;
  v_corte date;
BEGIN
  IF NEW.tipo = 'estorno' THEN
    SELECT m.* INTO v_original
      FROM movimentacoes m WHERE m.organizacao_id = NEW.organizacao_id AND m.id = NEW.estorno_de_id;
    IF v_original.tipo = 'estorno' THEN
      RAISE EXCEPTION 'movimentacoes: estorno não se estorna' USING ERRCODE = '42501';
    END IF;
    IF NEW.conta_id <> v_original.conta_id OR NEW.valor <> v_original.valor
       OR NEW.sentido = v_original.sentido THEN
      RAISE EXCEPTION 'movimentacoes: o estorno repete a conta e o valor da original, no sentido inverso'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.data_efetiva < v_original.data_efetiva THEN
      RAISE EXCEPTION 'movimentacoes: o estorno não pode ser anterior à original' USING ERRCODE = '23514';
    END IF;
    IF (NEW.par_id IS NULL) <> (v_original.par_id IS NULL) THEN
      RAISE EXCEPTION 'movimentacoes: só o estorno de transferência tem par' USING ERRCODE = '23514';
    END IF;
    IF NEW.pessoa_id IS DISTINCT FROM v_original.pessoa_id THEN
      RAISE EXCEPTION 'movimentacoes: o estorno repete a pessoa da original' USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT c.ativo, c.data_saldo_inicial INTO v_ativo, v_corte
    FROM contas_financeiras c
   WHERE c.organizacao_id = NEW.organizacao_id AND c.id = NEW.conta_id
     FOR NO KEY UPDATE;
  IF v_ativo IS NOT TRUE THEN
    RAISE EXCEPTION 'movimentacoes: conta inativa não recebe movimentação' USING ERRCODE = '42501';
  END IF;
  IF NEW.data_efetiva < v_corte THEN
    RAISE EXCEPTION 'movimentacoes: data efetiva anterior ao saldo inicial da conta' USING ERRCODE = '23514';
  END IF;

  UPDATE contas_financeiras c
     SET saldo_atual = c.saldo_atual + CASE NEW.sentido WHEN 'entrada' THEN NEW.valor ELSE -NEW.valor END,
         updated_at = now()
   WHERE c.organizacao_id = NEW.organizacao_id AND c.id = NEW.conta_id;
  RETURN NULL;
END$$;

-- -----------------------------------------------------------------------------
-- 5. movimentacao_alocacoes_titulo: o texto da 08 mais a pessoa. A conferência do tipo vem antes, com a
--    mensagem de sempre.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION movimentacao_alocacoes_titulo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM movimentacoes m
         JOIN parcelas p ON p.organizacao_id = m.organizacao_id AND p.id = NEW.parcela_id
         JOIN titulos t ON t.organizacao_id = p.organizacao_id AND t.id = p.titulo_id
        WHERE m.organizacao_id = NEW.organizacao_id AND m.id = NEW.movimentacao_id
          AND (m.tipo, t.tipo) IN (('pagamento', 'pagar'), ('recebimento', 'receber'))) THEN
    RAISE EXCEPTION 'movimentacao_alocacoes: o tipo da movimentação não combina com o do título'
      USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM movimentacoes m
         JOIN parcelas p ON p.organizacao_id = m.organizacao_id AND p.id = NEW.parcela_id
         JOIN titulos t ON t.organizacao_id = p.organizacao_id AND t.id = p.titulo_id
        WHERE m.organizacao_id = NEW.organizacao_id AND m.id = NEW.movimentacao_id
          AND m.pessoa_id = t.pessoa_id) THEN
    RAISE EXCEPTION 'movimentacao_alocacoes: a pessoa da movimentação não é a do título'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END$$;

-- -----------------------------------------------------------------------------
-- 6. INSERT por coluna, como na 08b: soma às que a aplicação já tem. Sem UPDATE.
-- -----------------------------------------------------------------------------
GRANT INSERT (pessoa_id) ON movimentacoes TO zflow_app;

-- -----------------------------------------------------------------------------
-- 7. Todo estorno com a pessoa da original, e nenhum gatilho do livro desligado: senão, nada disto fica.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM movimentacoes e
               JOIN movimentacoes o ON o.organizacao_id = e.organizacao_id AND o.id = e.estorno_de_id
              WHERE e.pessoa_id IS DISTINCT FROM o.pessoa_id) THEN
    RAISE EXCEPTION 'movimentacoes: há estorno com pessoa diferente da original';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger
              WHERE tgrelid = 'movimentacoes'::regclass AND NOT tgisinternal AND tgenabled <> 'O') THEN
    RAISE EXCEPTION 'movimentacoes: há gatilho desligado no fim da migration';
  END IF;
END$$;

COMMIT;
