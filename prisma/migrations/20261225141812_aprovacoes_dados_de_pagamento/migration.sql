-- =============================================================================
-- ZFlow · migration 08f aprovacoes_dados_de_pagamento (S6.4g1, docs/04 P13; D60 g, D74 j)
-- Título a pagar aprovado cujo fornecedor teve nome, documento ou dados bancários (Pix incluído) alterados
-- depois da PRIMEIRA aprovação é reconhecido comparando dois números:
--   titulos.pessoa_versao_aprovada IS DISTINCT FROM pessoas.versao_pagamento (com aprovado_em preenchido).
--   1. pessoas.versao_pagamento: nasce 1 e sobe 1 quando nome, documento ou dados_bancarios_cifrados mudam.
--      Não diz qual mudou. Mudar e desfazer conta duas vezes. Telefone, endereço, nome fantasia, papel e
--      situação não contam. A API mantém o texto cifrado quando os dados enviados são os mesmos;
--   2. aprovacao_decisoes.pessoa_versao_pagamento: a versão da pessoa do título na hora da decisão. Nula só
--      nas decisões de antes desta migration;
--   3. titulos.pessoa_versao_aprovada: quando aprovado_em nasce, a menor versão entre as aprovações da última
--      solicitação do título. Sem aprovado_em (edição sensível, dispensa, nunca aprovado), é nula.
-- Os três valores são só dos gatilhos: o enviado no INSERT é trocado, e o UPDATE direto é 42501 (as tabelas
-- têm GRANT de UPDATE por coluna, ou nenhum). Só avisa: nada passa a ser recusado.
--
-- A última solicitação é a mesma que titulos_aprovacao() confere para deixar aprovado_em nascer: maior numero,
-- sem os pedidos de excesso (parcela_id). Reenvio, reaprovação e reaplicação da regra abrem outra solicitação;
-- as decisões da anterior não contam.
-- Decisão nula vale 1: foi gravada antes desta migration, quando toda pessoa estava em 1. Sem isso, uma troca
-- entre o 1º nível (decidido antes da publicação) e o 2º (depois) não avisaria.
-- Nenhuma trava nova: a decisão lê a pessoa sem travar. Troca ainda não confirmada na hora da decisão sobe a
-- versão depois dela, e o título avisa.
-- Quem regravar dados_bancarios_cifrados sem mudar o conteúdo (recifragem, docs/02 §15.2) precisa desligar
-- pessoas_versao_pagamento, ou todo título aprovado e em aberto passa a avisar.
--
-- Backfill: título aprovado e aberto ou liquidado recebe 1; versao e updated_at não mudam. O cancelado fica
-- nulo (titulos_proteger não deixa mudar, e ele não avisa). Mudança anterior a esta migration não avisa.
--
-- Produção: ACCESS EXCLUSIVE em titulos, aprovacao_decisoes e pessoas, nessa ordem, até o COMMIT: ler também
-- espera. As colunas nascem sem reescrever as tabelas; os CHECKs leem titulos e pessoas uma vez, e o backfill
-- regrava os títulos aprovados (ensaio local: 90 mil em cerca de 4 s). Publicar em horário sem uso. Se não
-- conseguir uma trava em 400 ms, desiste sem mudar nada: prisma migrate resolve --rolled-back e publicar de novo.
-- Compatível com a API anterior, que não cita as colunas. No ar antes do código da S6.4g2.
-- Rollback (como dono do schema; não com o código da S6.4g2 no ar). Perde as versões: publicar de novo volta a
-- contar do zero, e as trocas até ali deixam de avisar:
--   BEGIN;
--   SET LOCAL lock_timeout = '400ms';
--   DROP TRIGGER titulos_dados_de_pagamento ON titulos;
--   DROP TRIGGER aprovacao_decisoes_dados_de_pagamento ON aprovacao_decisoes;
--   DROP TRIGGER pessoas_versao_pagamento ON pessoas;
--   DROP FUNCTION titulos_dados_de_pagamento(), aprovacao_decisoes_dados_de_pagamento(),
--     pessoas_versao_pagamento();
--   ALTER TABLE titulos DROP COLUMN pessoa_versao_aprovada;  -- leva o CHECK
--   ALTER TABLE aprovacao_decisoes DROP COLUMN pessoa_versao_pagamento;
--   ALTER TABLE pessoas DROP COLUMN versao_pagamento;  -- leva o CHECK
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261225141812_aprovacoes_dados_de_pagamento';
--   COMMIT;
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- Menos que o deadlock_timeout (1 s): quem desiste é a migration, não a operação do usuário.
SET LOCAL lock_timeout = '400ms';

-- -----------------------------------------------------------------------------
-- 1. Colunas e CHECKs: as três travas antes de tudo. Enquanto espera titulos, a migration não segura nada.
-- -----------------------------------------------------------------------------
ALTER TABLE titulos
  ADD COLUMN pessoa_versao_aprovada INTEGER,
  ADD CONSTRAINT titulos_pessoa_versao_aprovada_ck
    CHECK (pessoa_versao_aprovada IS NULL OR aprovado_em IS NOT NULL);
ALTER TABLE aprovacao_decisoes ADD COLUMN pessoa_versao_pagamento INTEGER;
ALTER TABLE pessoas
  ADD COLUMN versao_pagamento INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT pessoas_versao_pagamento_ck CHECK (versao_pagamento >= 1);

-- -----------------------------------------------------------------------------
-- 2. Backfill, antes do gatilho do título (que devolveria o valor antigo). Os gatilhos que já existem ficam
--    ligados: nenhum campo protegido muda.
-- -----------------------------------------------------------------------------
UPDATE titulos SET pessoa_versao_aprovada = 1
 WHERE aprovado_em IS NOT NULL AND status IN ('aberto', 'liquidado');

-- -----------------------------------------------------------------------------
-- 3. A pessoa. Em todo UPDATE, para o valor enviado nunca valer. Sem SECURITY DEFINER: só compara a própria
--    linha.
-- -----------------------------------------------------------------------------
CREATE FUNCTION pessoas_versao_pagamento() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.versao_pagamento := 1;
  ELSIF (NEW.nome, NEW.documento, NEW.dados_bancarios_cifrados)
        IS DISTINCT FROM (OLD.nome, OLD.documento, OLD.dados_bancarios_cifrados) THEN
    NEW.versao_pagamento := OLD.versao_pagamento + 1;
  ELSE
    NEW.versao_pagamento := OLD.versao_pagamento;
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER pessoas_versao_pagamento BEFORE INSERT OR UPDATE ON pessoas
  FOR EACH ROW EXECUTE FUNCTION pessoas_versao_pagamento();

-- -----------------------------------------------------------------------------
-- 4. A decisão. BEFORE, porque a linha não muda depois. Não recusa nada: solicitação de outra empresa, ou que
--    não existe, dá nulo aqui, e a RLS e a FK a recusam em seguida. Se a pessoa do título mudar enquanto a
--    decisão espera a trava, a solicitação já não está pendente, e aprovacao_decisoes_segregar recusa.
-- -----------------------------------------------------------------------------
CREATE FUNCTION aprovacao_decisoes_dados_de_pagamento() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.pessoa_versao_pagamento := (
    SELECT p.versao_pagamento
      FROM solicitacoes_aprovacao s
      JOIN titulos t ON t.organizacao_id = s.organizacao_id AND t.id = s.titulo_id
      JOIN pessoas p ON p.organizacao_id = t.organizacao_id AND p.id = t.pessoa_id
     WHERE s.organizacao_id = NEW.organizacao_id AND s.id = NEW.solicitacao_id);
  RETURN NEW;
END$$;

CREATE TRIGGER aprovacao_decisoes_dados_de_pagamento BEFORE INSERT ON aprovacao_decisoes
  FOR EACH ROW EXECUTE FUNCTION aprovacao_decisoes_dados_de_pagamento();

-- -----------------------------------------------------------------------------
-- 5. O título. Roda depois de titulos_aprovacao (ordem alfabética), que só deixa aprovado_em nascer com a
--    última solicitação aprovada; as decisões dela já estão gravadas, em comandos anteriores. Sem nenhuma
--    aprovação (não acontece), ficaria nula, e o título avisaria.
-- -----------------------------------------------------------------------------
CREATE FUNCTION titulos_dados_de_pagamento() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.aprovado_em IS NULL THEN
    NEW.pessoa_versao_aprovada := NULL;
  ELSIF NEW.aprovado_em IS NOT DISTINCT FROM OLD.aprovado_em THEN
    NEW.pessoa_versao_aprovada := OLD.pessoa_versao_aprovada;
  ELSE
    NEW.pessoa_versao_aprovada := (
      SELECT min(coalesce(d.pessoa_versao_pagamento, 1))
        FROM aprovacao_decisoes d
       WHERE d.organizacao_id = NEW.organizacao_id AND d.decisao = 'aprovar'
         AND d.solicitacao_id = (SELECT s.id FROM solicitacoes_aprovacao s
                                  WHERE s.organizacao_id = NEW.organizacao_id AND s.titulo_id = NEW.id
                                    AND s.parcela_id IS NULL
                                  ORDER BY s.numero DESC LIMIT 1));
  END IF;
  RETURN NEW;
END$$;

CREATE TRIGGER titulos_dados_de_pagamento
  BEFORE INSERT OR UPDATE OF aprovado_em, pessoa_versao_aprovada ON titulos
  FOR EACH ROW EXECUTE FUNCTION titulos_dados_de_pagamento();

-- -----------------------------------------------------------------------------
-- 6. Ninguém chama as funções direto: os gatilhos não precisam de EXECUTE.
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION pessoas_versao_pagamento(), aprovacao_decisoes_dados_de_pagamento(),
  titulos_dados_de_pagamento() FROM PUBLIC;

COMMIT;
