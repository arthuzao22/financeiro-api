-- =============================================================================
-- ZFlow · migration 04b modelo do plano de contas inicial (S3.2, docs/04 P10; decisão D44)
-- 1. Coluna funcao (papel fixo da categoria usado pelos lançamentos automáticos: juros, multa,
--    desconto, taxa do provedor, intragrupo) em modelo_categorias e categorias: lista fechada,
--    só em analítica, uma categoria por função (no modelo; por empresa). A coerência função ×
--    natureza fica no domínio, não no banco.
-- 2. Conteúdo inicial do modelo Zanart: 12 linhas da DRE e 82 categorias (62 analíticas, 11 com
--    função). Origem: finance-analyst, PROVISÓRIO até a planilha Gbox (P-14). É só o conteúdo
--    inicial: o PUT /plataforma/modelo-plano-de-contas troca o modelo depois (apaga e insere).
--    Ids UUIDv7 literais (gerados uma vez), para a migration dar o mesmo resultado em todo banco.
--
-- Produção: ADD COLUMN nulo sem default não reescreve a tabela (só ACCESS EXCLUSIVE por instantes
-- em categorias e modelo_categorias). categorias está vazia até a S3.3 (cópia do modelo), então os
-- índices únicos e os CHECKs não varrem nada relevante. Sem backfill. Os INSERTs pressupõem o
-- modelo vazio (nenhuma rota grava o modelo antes desta migration); se houver dado, a migration
-- falha inteira pelo índice único de codigo, sem efeito parcial.
-- Rollback (como dono do schema, só se nenhuma empresa depender do modelo):
--   DELETE FROM modelo_categorias; DELETE FROM modelo_linhas_dre;
--   ALTER TABLE categorias DROP COLUMN funcao;          -- leva CHECKs e categorias_funcao_uk
--   ALTER TABLE modelo_categorias DROP COLUMN funcao;   -- leva CHECKs e modelo_categorias_funcao_uk
--   npx prisma migrate resolve --rolled-back 20261216141235_modelo_plano_de_contas_inicial
-- =============================================================================

-- O Prisma Migrate não abre transação no PostgreSQL: o BEGIN/COMMIT explícito garante tudo ou nada.
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Coluna funcao (espelha o schema.prisma).
-- -----------------------------------------------------------------------------
ALTER TABLE "categorias" ADD COLUMN     "funcao" TEXT;

ALTER TABLE "modelo_categorias" ADD COLUMN     "funcao" TEXT;

-- -----------------------------------------------------------------------------
-- 2. CHECKs: lista fechada de funções (espelha o domínio, D44) e função só em categoria analítica
--    (a sintética não recebe lançamento).
-- -----------------------------------------------------------------------------
ALTER TABLE modelo_categorias
  ADD CONSTRAINT modelo_categorias_funcao_ck
    CHECK (funcao IS NULL OR funcao IN ('juros_recebidos', 'multa_recebida', 'desconto_obtido',
           'juros_pagos', 'multa_paga', 'desconto_concedido', 'taxa_provedor',
           'emprestimo_intragrupo_concedido', 'emprestimo_intragrupo_tomado',
           'juros_intragrupo_recebidos', 'juros_intragrupo_pagos')),
  ADD CONSTRAINT modelo_categorias_funcao_analitica_ck CHECK (funcao IS NULL OR analitica);

ALTER TABLE categorias
  ADD CONSTRAINT categorias_funcao_ck
    CHECK (funcao IS NULL OR funcao IN ('juros_recebidos', 'multa_recebida', 'desconto_obtido',
           'juros_pagos', 'multa_paga', 'desconto_concedido', 'taxa_provedor',
           'emprestimo_intragrupo_concedido', 'emprestimo_intragrupo_tomado',
           'juros_intragrupo_recebidos', 'juros_intragrupo_pagos')),
  ADD CONSTRAINT categorias_funcao_analitica_ck CHECK (funcao IS NULL OR analitica);

-- -----------------------------------------------------------------------------
-- 3. Únicos: uma categoria por função (NULLs distintos: categoria sem função não conflita).
--    Inclui as inativas: reatribuir a função exige tirá-la da categoria anterior primeiro.
-- -----------------------------------------------------------------------------
CREATE UNIQUE INDEX "modelo_categorias_funcao_uk" ON "modelo_categorias"("funcao");

CREATE UNIQUE INDEX "categorias_funcao_uk" ON "categorias"("organizacao_id", "funcao");

-- -----------------------------------------------------------------------------
-- 4. GRANT: a função da categoria da empresa pode ser reatribuída (ação auditada, S3.5). No
--    modelo não há UPDATE (a plataforma troca apagando e inserindo).
-- -----------------------------------------------------------------------------
GRANT UPDATE (funcao) ON categorias TO zflow_app;

-- -----------------------------------------------------------------------------
-- 5. Conteúdo inicial do modelo (provisório até a P-14). Linhas antes das categorias; os gatilhos
--    modelo_categorias_conferir conferem árvore, natureza e linha do tipo soma.
-- -----------------------------------------------------------------------------
INSERT INTO modelo_linhas_dre (id, codigo, nome, ordem, tipo, sinal) VALUES
  ('01a27f32-9706-747a-a5b8-f1eba346308d', 'receita_bruta', 'Receita bruta', 10, 'soma', 'positivo'),
  ('01a27f32-9707-724d-bf97-08c2e8dc1cc3', 'deducoes', '(−) Deduções e impostos sobre a receita', 20, 'soma', 'negativo'),
  ('01a27f32-9708-70fc-b9ea-b1466e95dc3e', 'receita_liquida', '= Receita líquida', 30, 'subtotal', NULL),
  ('01a27f32-9709-75bf-9df0-24cd331497c3', 'custos', '(−) Custos (CMV / CSP)', 40, 'soma', 'negativo'),
  ('01a27f32-970a-7e71-801f-27e80b0f6db0', 'lucro_bruto', '= Lucro bruto', 50, 'subtotal', NULL),
  ('01a27f32-970b-70cc-9bd3-4ed6f67fc48b', 'despesas_pessoal', '(−) Despesas com pessoal', 60, 'soma', 'negativo'),
  ('01a27f32-970c-73e0-917a-a300d3ecc218', 'despesas_administrativas', '(−) Despesas administrativas', 70, 'soma', 'negativo'),
  ('01a27f32-970d-7e62-b54e-a8241e0883d8', 'despesas_comerciais', '(−) Despesas comerciais', 80, 'soma', 'negativo'),
  ('01a27f32-970e-7947-b5dd-6f4cf61c5d31', 'resultado_operacional', '= Resultado operacional (EBITDA gerencial)', 90, 'subtotal', NULL),
  ('01a27f32-970f-7e1d-ab42-b94b4d11c27e', 'resultado_financeiro', '(+/−) Resultado financeiro', 100, 'soma', 'misto'),
  ('01a27f32-9710-73cc-8090-9de8748d0c45', 'impostos_lucro', '(−) Impostos sobre o lucro', 110, 'soma', 'negativo'),
  ('01a27f32-9711-75e2-9807-84374b0aa3bf', 'resultado_liquido', '= Resultado líquido', 120, 'subtotal', NULL);

-- Pais antes das filhas (a FK do pai não é adiável).
INSERT INTO modelo_categorias (id, codigo, nome, pai_id, natureza, linha_dre_id, analitica, funcao) VALUES
  ('01a27f32-9712-79e1-b044-197fc929b641', '1', 'Receitas', NULL, 'receita', NULL, false, NULL),
  ('01a27f32-9713-76b3-8e9c-50ad520f7a31', '1.01', 'Venda de mercadorias', '01a27f32-9712-79e1-b044-197fc929b641', 'receita', '01a27f32-9706-747a-a5b8-f1eba346308d', true, NULL),
  ('01a27f32-9714-783f-8686-7c48f4d78957', '1.02', 'Prestação de serviços', '01a27f32-9712-79e1-b044-197fc929b641', 'receita', '01a27f32-9706-747a-a5b8-f1eba346308d', true, NULL),
  ('01a27f32-9715-748b-943a-00bd6695da50', '1.03', 'Outras receitas operacionais', '01a27f32-9712-79e1-b044-197fc929b641', 'receita', '01a27f32-9706-747a-a5b8-f1eba346308d', true, NULL),
  ('01a27f32-9716-7639-85c0-10e4eba8917b', '2', 'Deduções da receita', NULL, 'deducao', NULL, false, NULL),
  ('01a27f32-9717-7e9f-acb9-e26f3d6ab16d', '2.01', 'Simples Nacional (DAS)', '01a27f32-9716-7639-85c0-10e4eba8917b', 'deducao', '01a27f32-9707-724d-bf97-08c2e8dc1cc3', true, NULL),
  ('01a27f32-9718-7885-95c4-6b70335384d7', '2.02', 'ISS', '01a27f32-9716-7639-85c0-10e4eba8917b', 'deducao', '01a27f32-9707-724d-bf97-08c2e8dc1cc3', true, NULL),
  ('01a27f32-9719-75a4-97ef-89bedaa72788', '2.03', 'ICMS', '01a27f32-9716-7639-85c0-10e4eba8917b', 'deducao', '01a27f32-9707-724d-bf97-08c2e8dc1cc3', true, NULL),
  ('01a27f32-971a-7459-b1cb-31e5844f503d', '2.04', 'PIS', '01a27f32-9716-7639-85c0-10e4eba8917b', 'deducao', '01a27f32-9707-724d-bf97-08c2e8dc1cc3', true, NULL),
  ('01a27f32-971b-77c5-ab6f-c64845e8b8f0', '2.05', 'COFINS', '01a27f32-9716-7639-85c0-10e4eba8917b', 'deducao', '01a27f32-9707-724d-bf97-08c2e8dc1cc3', true, NULL),
  ('01a27f32-971c-780a-b9cc-c10f86fba66d', '2.06', 'Devoluções e cancelamentos de vendas', '01a27f32-9716-7639-85c0-10e4eba8917b', 'deducao', '01a27f32-9707-724d-bf97-08c2e8dc1cc3', true, NULL),
  ('01a27f32-971d-7656-802c-4ae76fb4e0f0', '3', 'Custos', NULL, 'custo', NULL, false, NULL),
  ('01a27f32-971e-7dbe-8c65-512d50ae4f1d', '3.01', 'Custo das mercadorias vendidas', '01a27f32-971d-7656-802c-4ae76fb4e0f0', 'custo', NULL, false, NULL),
  ('01a27f32-971f-792b-81db-4a0a29fd24d2', '3.01.01', 'Compra de mercadorias para revenda', '01a27f32-971e-7dbe-8c65-512d50ae4f1d', 'custo', '01a27f32-9709-75bf-9df0-24cd331497c3', true, NULL),
  ('01a27f32-9720-7b3a-b896-2ab7c48b93d9', '3.01.02', 'Fretes e seguros sobre compras', '01a27f32-971e-7dbe-8c65-512d50ae4f1d', 'custo', '01a27f32-9709-75bf-9df0-24cd331497c3', true, NULL),
  ('01a27f32-9721-714a-a097-612039c4a613', '3.02', 'Custo dos serviços prestados', '01a27f32-971d-7656-802c-4ae76fb4e0f0', 'custo', NULL, false, NULL),
  ('01a27f32-9722-7d1d-a446-7ab50f9f407a', '3.02.01', 'Serviços de terceiros aplicados', '01a27f32-9721-714a-a097-612039c4a613', 'custo', '01a27f32-9709-75bf-9df0-24cd331497c3', true, NULL),
  ('01a27f32-9723-7a68-9c23-423efaec2149', '3.02.02', 'Materiais aplicados nos serviços', '01a27f32-9721-714a-a097-612039c4a613', 'custo', '01a27f32-9709-75bf-9df0-24cd331497c3', true, NULL),
  ('01a27f32-9724-732f-ac0b-dcb5a135411d', '4', 'Despesas operacionais', NULL, 'despesa', NULL, false, NULL),
  ('01a27f32-9725-7ded-8e65-42bf78efbca4', '4.01', 'Despesas com pessoal', '01a27f32-9724-732f-ac0b-dcb5a135411d', 'despesa', NULL, false, NULL),
  ('01a27f32-9726-7574-b70a-2420276317be', '4.01.01', 'Salários e ordenados', '01a27f32-9725-7ded-8e65-42bf78efbca4', 'despesa', '01a27f32-970b-70cc-9bd3-4ed6f67fc48b', true, NULL),
  ('01a27f32-9727-75d3-9e35-75835186b849', '4.01.02', 'Pró-labore', '01a27f32-9725-7ded-8e65-42bf78efbca4', 'despesa', '01a27f32-970b-70cc-9bd3-4ed6f67fc48b', true, NULL),
  ('01a27f32-9728-71ea-ac0a-c5b60c8f2c49', '4.01.03', 'Encargos sociais (INSS, FGTS)', '01a27f32-9725-7ded-8e65-42bf78efbca4', 'despesa', '01a27f32-970b-70cc-9bd3-4ed6f67fc48b', true, NULL),
  ('01a27f32-9729-7685-b12c-5b021af01346', '4.01.04', 'Férias e 13º salário', '01a27f32-9725-7ded-8e65-42bf78efbca4', 'despesa', '01a27f32-970b-70cc-9bd3-4ed6f67fc48b', true, NULL),
  ('01a27f32-972a-72cf-aaaf-4b3575324335', '4.01.05', 'Benefícios (VT, VR, saúde)', '01a27f32-9725-7ded-8e65-42bf78efbca4', 'despesa', '01a27f32-970b-70cc-9bd3-4ed6f67fc48b', true, NULL),
  ('01a27f32-972b-73ea-aeae-eb2d8f529f4e', '4.01.06', 'Rescisões e indenizações', '01a27f32-9725-7ded-8e65-42bf78efbca4', 'despesa', '01a27f32-970b-70cc-9bd3-4ed6f67fc48b', true, NULL),
  ('01a27f32-972c-7c1d-bee9-3839b0a97350', '4.02', 'Despesas administrativas', '01a27f32-9724-732f-ac0b-dcb5a135411d', 'despesa', NULL, false, NULL),
  ('01a27f32-972d-71b2-a393-a8f1dcec9cbd', '4.02.01', 'Aluguel e condomínio', '01a27f32-972c-7c1d-bee9-3839b0a97350', 'despesa', '01a27f32-970c-73e0-917a-a300d3ecc218', true, NULL),
  ('01a27f32-972e-705a-b36b-f30055d0a927', '4.02.02', 'Energia, água e gás', '01a27f32-972c-7c1d-bee9-3839b0a97350', 'despesa', '01a27f32-970c-73e0-917a-a300d3ecc218', true, NULL),
  ('01a27f32-972f-78ae-9517-aab37df05c19', '4.02.03', 'Telefone e internet', '01a27f32-972c-7c1d-bee9-3839b0a97350', 'despesa', '01a27f32-970c-73e0-917a-a300d3ecc218', true, NULL),
  ('01a27f32-9730-76af-b6ff-7d9d6caae335', '4.02.04', 'Softwares e sistemas', '01a27f32-972c-7c1d-bee9-3839b0a97350', 'despesa', '01a27f32-970c-73e0-917a-a300d3ecc218', true, NULL),
  ('01a27f32-9731-7348-baf0-ebf054a47c95', '4.02.05', 'Contabilidade, jurídico e consultorias', '01a27f32-972c-7c1d-bee9-3839b0a97350', 'despesa', '01a27f32-970c-73e0-917a-a300d3ecc218', true, NULL),
  ('01a27f32-9732-74a6-aefd-ed3ba4723149', '4.02.06', 'Material de escritório e limpeza', '01a27f32-972c-7c1d-bee9-3839b0a97350', 'despesa', '01a27f32-970c-73e0-917a-a300d3ecc218', true, NULL),
  ('01a27f32-9733-7877-94da-76f760182d5d', '4.02.07', 'Manutenção e conservação', '01a27f32-972c-7c1d-bee9-3839b0a97350', 'despesa', '01a27f32-970c-73e0-917a-a300d3ecc218', true, NULL),
  ('01a27f32-9734-706c-9bcd-8663766ee632', '4.02.08', 'Seguros', '01a27f32-972c-7c1d-bee9-3839b0a97350', 'despesa', '01a27f32-970c-73e0-917a-a300d3ecc218', true, NULL),
  ('01a27f32-9735-77cf-93ad-c1313c1ca7da', '4.02.09', 'Taxas, licenças e tributos diversos (IPTU, alvará)', '01a27f32-972c-7c1d-bee9-3839b0a97350', 'despesa', '01a27f32-970c-73e0-917a-a300d3ecc218', true, NULL),
  ('01a27f32-9736-78cd-9a25-a224dd87e9fc', '4.02.10', 'Viagens e deslocamentos', '01a27f32-972c-7c1d-bee9-3839b0a97350', 'despesa', '01a27f32-970c-73e0-917a-a300d3ecc218', true, NULL),
  ('01a27f32-9737-7a47-96b8-e8770d921081', '4.02.11', 'Outras despesas administrativas', '01a27f32-972c-7c1d-bee9-3839b0a97350', 'despesa', '01a27f32-970c-73e0-917a-a300d3ecc218', true, NULL),
  ('01a27f32-9738-7c96-8b96-00e3250316c7', '4.03', 'Despesas comerciais', '01a27f32-9724-732f-ac0b-dcb5a135411d', 'despesa', NULL, false, NULL),
  ('01a27f32-9739-772b-8b6f-0ed052f7b78d', '4.03.01', 'Marketing e publicidade', '01a27f32-9738-7c96-8b96-00e3250316c7', 'despesa', '01a27f32-970d-7e62-b54e-a8241e0883d8', true, NULL),
  ('01a27f32-973a-77f2-ac66-37007b78bdfc', '4.03.02', 'Comissões sobre vendas', '01a27f32-9738-7c96-8b96-00e3250316c7', 'despesa', '01a27f32-970d-7e62-b54e-a8241e0883d8', true, NULL),
  ('01a27f32-973b-73ab-8c35-972e6615b545', '4.03.03', 'Fretes sobre vendas', '01a27f32-9738-7c96-8b96-00e3250316c7', 'despesa', '01a27f32-970d-7e62-b54e-a8241e0883d8', true, NULL),
  ('01a27f32-973c-70b2-8c8f-e99950591214', '4.03.04', 'Outras despesas comerciais', '01a27f32-9738-7c96-8b96-00e3250316c7', 'despesa', '01a27f32-970d-7e62-b54e-a8241e0883d8', true, NULL),
  ('01a27f32-973d-72dd-9b84-34ce1c7fce47', '5', 'Resultado financeiro', NULL, 'financeira', NULL, false, NULL),
  ('01a27f32-973e-791a-847d-21d66d60522e', '5.01', 'Receitas financeiras', '01a27f32-973d-72dd-9b84-34ce1c7fce47', 'financeira', NULL, false, NULL),
  ('01a27f32-973f-787b-87cd-6cb89dc84c9d', '5.01.01', 'Juros recebidos', '01a27f32-973e-791a-847d-21d66d60522e', 'financeira', '01a27f32-970f-7e1d-ab42-b94b4d11c27e', true, 'juros_recebidos'),
  ('01a27f32-9740-79d7-9be4-dd15bdc25b0e', '5.01.02', 'Multas recebidas', '01a27f32-973e-791a-847d-21d66d60522e', 'financeira', '01a27f32-970f-7e1d-ab42-b94b4d11c27e', true, 'multa_recebida'),
  ('01a27f32-9741-7f08-9e7b-bc7ada142aa8', '5.01.03', 'Descontos obtidos', '01a27f32-973e-791a-847d-21d66d60522e', 'financeira', '01a27f32-970f-7e1d-ab42-b94b4d11c27e', true, 'desconto_obtido'),
  ('01a27f32-9742-763e-8fb5-d406c5f88ab0', '5.01.04', 'Rendimentos de aplicações', '01a27f32-973e-791a-847d-21d66d60522e', 'financeira', '01a27f32-970f-7e1d-ab42-b94b4d11c27e', true, NULL),
  ('01a27f32-9743-78ae-be46-ec5da951c4f6', '5.01.05', 'Juros de mútuo recebidos de empresas do grupo', '01a27f32-973e-791a-847d-21d66d60522e', 'financeira', '01a27f32-970f-7e1d-ab42-b94b4d11c27e', true, 'juros_intragrupo_recebidos'),
  ('01a27f32-9744-71c5-ab20-1162bfbf9e41', '5.02', 'Despesas financeiras', '01a27f32-973d-72dd-9b84-34ce1c7fce47', 'financeira', NULL, false, NULL),
  ('01a27f32-9745-7d72-836b-128ebd8fa51b', '5.02.01', 'Juros pagos', '01a27f32-9744-71c5-ab20-1162bfbf9e41', 'financeira', '01a27f32-970f-7e1d-ab42-b94b4d11c27e', true, 'juros_pagos'),
  ('01a27f32-9746-72ec-83db-42166e7f76b6', '5.02.02', 'Multas pagas', '01a27f32-9744-71c5-ab20-1162bfbf9e41', 'financeira', '01a27f32-970f-7e1d-ab42-b94b4d11c27e', true, 'multa_paga'),
  ('01a27f32-9747-7f44-9849-c38b4b3621ea', '5.02.03', 'Descontos concedidos', '01a27f32-9744-71c5-ab20-1162bfbf9e41', 'financeira', '01a27f32-970f-7e1d-ab42-b94b4d11c27e', true, 'desconto_concedido'),
  ('01a27f32-9748-74d7-bc01-cea77646e3e3', '5.02.04', 'Tarifas bancárias', '01a27f32-9744-71c5-ab20-1162bfbf9e41', 'financeira', '01a27f32-970f-7e1d-ab42-b94b4d11c27e', true, NULL),
  ('01a27f32-9749-7ef6-97cb-fbdde284822b', '5.02.05', 'Taxas de cartão e de provedor de cobrança', '01a27f32-9744-71c5-ab20-1162bfbf9e41', 'financeira', '01a27f32-970f-7e1d-ab42-b94b4d11c27e', true, 'taxa_provedor'),
  ('01a27f32-974a-7e2b-a2f7-c4d9126c9b1d', '5.02.06', 'Juros, IOF e encargos de empréstimos', '01a27f32-9744-71c5-ab20-1162bfbf9e41', 'financeira', '01a27f32-970f-7e1d-ab42-b94b4d11c27e', true, NULL),
  ('01a27f32-974b-7233-a34f-9d2ae80698df', '5.02.07', 'Juros de mútuo pagos a empresas do grupo', '01a27f32-9744-71c5-ab20-1162bfbf9e41', 'financeira', '01a27f32-970f-7e1d-ab42-b94b4d11c27e', true, 'juros_intragrupo_pagos'),
  ('01a27f32-974c-74bd-9412-09ae1935c8b4', '6', 'Impostos sobre o lucro', NULL, 'imposto_lucro', NULL, false, NULL),
  ('01a27f32-974d-79b7-978f-1d3fe6318bea', '6.01', 'IRPJ', '01a27f32-974c-74bd-9412-09ae1935c8b4', 'imposto_lucro', '01a27f32-9710-73cc-8090-9de8748d0c45', true, NULL),
  ('01a27f32-974e-7e03-8c10-1377d368f5b1', '6.02', 'CSLL', '01a27f32-974c-74bd-9412-09ae1935c8b4', 'imposto_lucro', '01a27f32-9710-73cc-8090-9de8748d0c45', true, NULL),
  ('01a27f32-974f-7907-b979-d399306d8d51', '7', 'Movimentações patrimoniais (fora da DRE)', NULL, 'patrimonial', NULL, false, NULL),
  ('01a27f32-9750-778d-a1f2-ca7dc595d1b7', '7.01', 'Movimentações entre contas', '01a27f32-974f-7907-b979-d399306d8d51', 'patrimonial', NULL, false, NULL),
  ('01a27f32-9751-798d-82e0-39d05dcb51d1', '7.01.01', 'Transferências entre contas próprias', '01a27f32-9750-778d-a1f2-ca7dc595d1b7', 'patrimonial', NULL, true, NULL),
  ('01a27f32-9752-7dc5-a419-7bf9be6c026b', '7.01.02', 'Ajustes de saldo', '01a27f32-9750-778d-a1f2-ca7dc595d1b7', 'patrimonial', NULL, true, NULL),
  ('01a27f32-9753-700c-b4a0-fae854d023b9', '7.02', 'Empréstimos e financiamentos', '01a27f32-974f-7907-b979-d399306d8d51', 'patrimonial', NULL, false, NULL),
  ('01a27f32-9754-7ba0-a50f-cb93612ed61a', '7.02.01', 'Empréstimos e financiamentos tomados (principal)', '01a27f32-9753-700c-b4a0-fae854d023b9', 'patrimonial', NULL, true, NULL),
  ('01a27f32-9755-73b1-a333-b589886e3342', '7.02.02', 'Empréstimos concedidos a terceiros (principal)', '01a27f32-9753-700c-b4a0-fae854d023b9', 'patrimonial', NULL, true, NULL),
  ('01a27f32-9756-7a42-910b-690b73dffbd2', '7.03', 'Sócios', '01a27f32-974f-7907-b979-d399306d8d51', 'patrimonial', NULL, false, NULL),
  ('01a27f32-9757-743c-86c9-aa2777d8e7c2', '7.03.01', 'Aportes de capital', '01a27f32-9756-7a42-910b-690b73dffbd2', 'patrimonial', NULL, true, NULL),
  ('01a27f32-9758-728b-a5be-7c43acc571a3', '7.03.02', 'Distribuição de lucros', '01a27f32-9756-7a42-910b-690b73dffbd2', 'patrimonial', NULL, true, NULL),
  ('01a27f32-9759-7c89-845d-a4f2f417961c', '7.04', 'Investimentos', '01a27f32-974f-7907-b979-d399306d8d51', 'patrimonial', NULL, false, NULL),
  ('01a27f32-975a-7861-b6bc-38c4f8c14d43', '7.04.01', 'Compra de imobilizado', '01a27f32-9759-7c89-845d-a4f2f417961c', 'patrimonial', NULL, true, NULL),
  ('01a27f32-975b-7974-8f43-3051f7be0d6a', '7.04.02', 'Venda de imobilizado', '01a27f32-9759-7c89-845d-a4f2f417961c', 'patrimonial', NULL, true, NULL),
  ('01a27f32-975c-7ac1-b9de-fe6a329a1cf8', '7.05', 'Adiantamentos', '01a27f32-974f-7907-b979-d399306d8d51', 'patrimonial', NULL, false, NULL),
  ('01a27f32-975d-7e10-a0a7-6f0a9f185553', '7.05.01', 'Adiantamentos a fornecedores', '01a27f32-975c-7ac1-b9de-fe6a329a1cf8', 'patrimonial', NULL, true, NULL),
  ('01a27f32-975e-7da4-855d-bb1c93640ef6', '7.05.02', 'Adiantamentos de clientes', '01a27f32-975c-7ac1-b9de-fe6a329a1cf8', 'patrimonial', NULL, true, NULL),
  ('01a27f32-975f-7a66-be0b-408f5c7a6d9c', '7.05.03', 'Adiantamentos a funcionários', '01a27f32-975c-7ac1-b9de-fe6a329a1cf8', 'patrimonial', NULL, true, NULL),
  ('01a27f32-9760-7172-ab59-587fd72dfb62', '7.06', 'Operações intragrupo', '01a27f32-974f-7907-b979-d399306d8d51', 'patrimonial', NULL, false, NULL),
  ('01a27f32-9761-7d0b-936c-e95cc07e616d', '7.06.01', 'Transferências entre empresas do grupo', '01a27f32-9760-7172-ab59-587fd72dfb62', 'patrimonial', NULL, true, NULL),
  ('01a27f32-9762-7999-9429-4798d47a92f7', '7.06.02', 'Empréstimos concedidos a empresas do grupo (principal)', '01a27f32-9760-7172-ab59-587fd72dfb62', 'patrimonial', NULL, true, 'emprestimo_intragrupo_concedido'),
  ('01a27f32-9763-7e66-b8e3-f5b3054e66c5', '7.06.03', 'Empréstimos tomados de empresas do grupo (principal)', '01a27f32-9760-7172-ab59-587fd72dfb62', 'patrimonial', NULL, true, 'emprestimo_intragrupo_tomado');

COMMIT;
