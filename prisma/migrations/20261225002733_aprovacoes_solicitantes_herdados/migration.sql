-- =============================================================================
-- ZFlow · migration 08d-4 aprovacoes_solicitantes_herdados (S6.4e1, docs/04 P13; D74 d, D76 e, D77 g)
-- Recria só solicitacoes_aprovacao_abrir(). O furo: Ana pede o excesso da parcela P1; Bruno edita o título e
-- troca P1 por outra igual, P2 (P1 cancelada, pedido de Ana cancelado), e pede de novo. A lista de P2 ficava
-- só com Bruno, e Ana podia aprovar.
--
-- Quem não pode decidir (solicitantes) = quem pede agora, mais a lista do último pedido, sem decisão:
--   1. da própria parcela, como antes;
--   2. de cada parcela cancelada do título, até alguém decidir um pedido da parcela atual que (a) já trazia
--      todas essas pessoas na lista e (b) foi aberto depois da troca e do fim daquele pedido.
-- Por que (a), e não só a data:
--   - o pedido de Ana em P1 pode acabar numa edição que mantém P1. Um pedido de P2 aberto e decidido depois
--     disso, mas antes de P1 sair, passaria na data sem nunca ter considerado Ana;
--   - created_at e updated_at são o INÍCIO da transação, não a ordem das travas: uma troca que começou antes
--     e esperou o título fica com data anterior à do pedido que passou na frente dela.
-- Por que (b), e não só a lista: quem pediu em P1 e também em P2 já está na lista de P2 por conta própria.
-- O numero não serve: diz a ordem em que os pedidos abriram, não quando o antigo acabou.
-- Empate de data não libera. A dúvida que resta só impede alguém a mais.
--
-- A lista passa a ser comparada como conjunto: as mesmas pessoas, sem repetir, com a da sessão no fim (o
-- aviso de desfecho usa a última). A ordem das outras não importa. Mensagens e códigos não mudam.
--
-- Produção: só troca de função. Não trava tabela (por isso sem lock_timeout), não lê nem muda dado.
-- Compatível com a API anterior: nenhuma versão no ar grava pedido de excesso (começa na S6.4e3), e a
-- solicitação do título segue igual. No ar antes da S6.4e3, que calcula a mesma lista.
-- Rollback (como dono do schema; não perde dado, mas reabre o furo; não com a S6.4e3 no ar, que manda os
-- herdados e seria recusada):
--   recriar solicitacoes_aprovacao_abrir() com o texto da 20261224145944_aprovacoes_excesso_na_baixa
--     (com CREATE OR REPLACE);
--   DELETE FROM _prisma_migrations WHERE migration_name = '20261225002733_aprovacoes_solicitantes_herdados';
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- Corpo da 08d; muda só a conferência dos solicitantes. O CREATE OR REPLACE mantém o dono e o REVOKE.
CREATE OR REPLACE FUNCTION solicitacoes_aprovacao_abrir() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_tipo text;
  v_status text;
  v_aprovado_em timestamptz;
  v_numero integer;
  v_normal record;
  v_impedidos uuid[];
  v_sessao uuid := app_usuario();
BEGIN
  SELECT t.tipo, t.status, t.aprovado_em INTO v_tipo, v_status, v_aprovado_em
    FROM titulos t WHERE t.organizacao_id = NEW.organizacao_id AND t.id = NEW.titulo_id
    FOR NO KEY UPDATE;
  IF v_tipo IS DISTINCT FROM 'pagar' THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: só título a pagar passa por aprovação' USING ERRCODE = '42501';
  END IF;
  -- A numeração é uma só no título, com os excessos.
  SELECT max(s.numero) INTO v_numero
    FROM solicitacoes_aprovacao s
   WHERE s.organizacao_id = NEW.organizacao_id AND s.titulo_id = NEW.titulo_id AND s.id <> NEW.id;
  IF NEW.numero <> coalesce(v_numero, 0) + 1 THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: o número segue o da última solicitação do título'
      USING ERRCODE = '42501';
  END IF;
  SELECT s.status, s.regra_id, s.regra_snapshot INTO v_normal
    FROM solicitacoes_aprovacao s
   WHERE s.organizacao_id = NEW.organizacao_id AND s.titulo_id = NEW.titulo_id AND s.id <> NEW.id
     AND s.parcela_id IS NULL
   ORDER BY s.numero DESC LIMIT 1;
  -- A solicitação do título olha só a normal anterior: o excesso não conta como histórico.
  -- Depois de uma rejeição, só o reenvio (com regra, ou a dispensa da D61 f), e só depois dela. Criação
  -- é a primeira; a primeira também pode ser alteracao (título aberto que passou a cair em regra, D60 d).
  -- Reaplicar a regra (D61 g) substitui a pendente.
  IF NEW.parcela_id IS NULL
     AND ((NEW.motivo = 'reenvio') <> (v_normal.status IS NOT DISTINCT FROM 'rejeitada')
          OR (NEW.motivo = 'criacao' AND v_numero IS NOT NULL)
          OR (NEW.motivo = 'reaplicacao' AND v_normal.status IS DISTINCT FROM 'substituida')
          OR (NEW.status = 'dispensada' AND v_status IS DISTINCT FROM 'rejeitado')) THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: o motivo não combina com o histórico do título'
      USING ERRCODE = '42501';
  END IF;
  -- O excesso: pode ser a primeira solicitação do título (D75). A parcela é lida depois da trava do título,
  -- em outro comando: uma liquidação que acabou de confirmar já aparece.
  IF NEW.parcela_id IS NOT NULL THEN
    IF v_status IS DISTINCT FROM 'aberto'
       OR NOT EXISTS (SELECT 1 FROM parcelas p
                       WHERE p.organizacao_id = NEW.organizacao_id AND p.id = NEW.parcela_id
                         AND p.titulo_id = NEW.titulo_id AND p.status IN ('aberta', 'parcial')) THEN
      RAISE EXCEPTION 'solicitacoes_aprovacao: o excesso é de uma parcela em aberto, de título aberto'
        USING ERRCODE = '42501';
    END IF;
    -- D74 d, D76 e, D77 g: quem não pode decidir. Substituído ou cancelado não zera: senão Ana pediria, Bruno
    -- refaria (ou trocaria a parcela) e Ana aprovaria. Lido depois da trava do título, em outro comando.
    WITH ultimos AS (
      SELECT DISTINCT ON (s.parcela_id)
             s.parcela_id, s.status, s.solicitantes, s.updated_at AS encerrado_em, p.updated_at AS trocada_em
        FROM solicitacoes_aprovacao s
        JOIN parcelas p ON p.organizacao_id = s.organizacao_id AND p.id = s.parcela_id
       WHERE s.organizacao_id = NEW.organizacao_id AND s.titulo_id = NEW.titulo_id AND s.id <> NEW.id
         AND (s.parcela_id = NEW.parcela_id OR p.status = 'cancelada')
       ORDER BY s.parcela_id, s.numero DESC
    ), herdados AS (
      SELECT u.solicitantes FROM ultimos u
       WHERE u.status NOT IN ('aprovada', 'rejeitada')
         AND (u.parcela_id = NEW.parcela_id
              OR NOT EXISTS (SELECT 1 FROM solicitacoes_aprovacao d
                              WHERE d.organizacao_id = NEW.organizacao_id AND d.titulo_id = NEW.titulo_id
                                AND d.parcela_id = NEW.parcela_id AND d.id <> NEW.id
                                AND d.status IN ('aprovada', 'rejeitada')
                                AND d.solicitantes @> u.solicitantes
                                AND d.created_at > u.encerrado_em AND d.created_at > u.trocada_em))
    )
    SELECT array_agg(DISTINCT x.pessoa) INTO v_impedidos
      FROM (SELECT v_sessao AS pessoa
            UNION ALL
            SELECT unnest(h.solicitantes) FROM herdados h) x;
    -- Mesma quantidade e mesmas pessoas: sem repetir, sem faltar, sem sobrar. A da sessão no fim.
    IF v_sessao IS NULL
       OR NEW.solicitantes[cardinality(NEW.solicitantes)] IS DISTINCT FROM v_sessao
       OR cardinality(NEW.solicitantes) <> cardinality(v_impedidos)
       OR NOT (NEW.solicitantes @> v_impedidos AND NEW.solicitantes <@ v_impedidos) THEN
      RAISE EXCEPTION 'solicitacoes_aprovacao: solicitantes são os da parcela desde a última decisão e o da sessão'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  -- O retrato é o da regra viva e ativa: exatamente as 4 chaves por nível, usuarioIds na ordem da
  -- coluna ([] quando o nível é por papel) e papel null quando é por pessoas. Uma só consulta: regra e
  -- níveis do mesmo instante. Regra mudada desde a leitura do service também cai aqui.
  -- Só no excesso de título aprovado, serve também a cópia exata (regra e retrato inteiro) da última
  -- normal, se aprovada (D72 c). IS NOT TRUE: sem normal anterior, a comparação é nula e precisa recusar.
  IF NEW.regra_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM regras_aprovacao r
        WHERE r.organizacao_id = NEW.organizacao_id AND r.id = NEW.regra_id AND r.ativo
          AND (NEW.regra_snapshot -> 'niveis') = (
            SELECT jsonb_agg(jsonb_build_object(
                     'ordem', n.ordem, 'aprovacoesMinimas', n.aprovacoes_minimas,
                     'usuarioIds', to_jsonb(n.aprovadores_usuario_ids), 'papel', n.aprovadores_papel)
                     ORDER BY n.ordem)
              FROM regra_niveis n
             WHERE n.organizacao_id = r.organizacao_id AND n.regra_id = r.id))
     AND (NEW.parcela_id IS NOT NULL AND v_aprovado_em IS NOT NULL AND v_normal.status = 'aprovada'
          AND NEW.regra_id = v_normal.regra_id AND NEW.regra_snapshot = v_normal.regra_snapshot) IS NOT TRUE THEN
    RAISE EXCEPTION 'solicitacoes_aprovacao: o retrato não é o da regra ativa' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END$$;

COMMIT;
