# Checklist de segurança do ZFlow

Organizado pelo OWASP API Security Top 10 (2023). Defesas previstas em `docs/02-documentacao-tecnica.md` §5, §6, §7, §11 e §15.

## API1 — Autorização por objeto e isolamento
- [ ] Toda tabela de empresa com RLS e política `app_org()`; entrou no `GRANT` de `zflow_app` sem DELETE.
- [ ] Leitura consolidada só com `app_grupo()` + `app_usuario_no_grupo()`; `comGrupo` com `app_somente_leitura()` recusa escrita.
- [ ] Escrita intragrupo só com `app_org_contraparte()` + `app_mesmo_grupo()`; nenhum UPDATE cruzado.
- [ ] Funções `SECURITY DEFINER` com `search_path` fixo; grupo nunca vem do cliente.
- [ ] Recurso por `:id` filtrado pela empresa; outra empresa → 404.
- [ ] Suporte da plataforma: só leitura, motivo obrigatório, `acesso_excepcional`.

## API2 — Autenticação
- [ ] Cookie `sid` `HttpOnly`, `Secure`, `SameSite=Lax`; CSRF em toda mutação; expiração por inatividade e máxima.
- [ ] Argon2id; bloqueio após 5 falhas; rate limit por IP e e-mail; resposta igual para e-mail existente ou não.
- [ ] 2FA obrigatório para admin da plataforma; configurável para papéis com `titulos.aprovar`, `baixas.registrar`, `organizacao.gerenciar`.
- [ ] Suspender usuário revoga as sessões.

## API3 — Autorização por propriedade
- [ ] Zod `.strict()` em corpo, params e query (ninguém manda `organizacaoId`, `status`, `criadoPor`, `grupoId`).
- [ ] DTO por papel: dados bancários/Pix só com `cadastros.gerenciar`; valores consolidados só com `grupo.consolidado.ver`.
- [ ] Payload de outbox/socket mínimo (`id`, `status`); nada de valor ou documento em evento.

## API4 — Consumo de recursos
- [ ] Rate limit global; limites próprios no login, auto-cadastro, importação e exportação.
- [ ] Corpo ≤ 100 kB; upload por URL assinada com tipo e tamanho; extrato lido em job, nunca na requisição.
- [ ] Listagens com cursor e limite; relatórios com período máximo; exportação grande em job.

## API5 — Autorização por função
- [ ] Toda rota com `exigir('<permissao>')` e `exigirModulo('<modulo>')` coerentes com o catálogo (02 §6.1).
- [ ] `/plataforma/*` com `exigirAdminPlataforma` conferido no banco a cada requisição.

## API6 — Fluxos de negócio sensíveis (dinheiro)
- [ ] `movimentacoes`, `aprovacao_decisoes`, `auditoria_logs` imutáveis no banco (trigger + GRANT).
- [ ] Criador ≠ aprovador no service e no trigger; baixa recusada sem aprovação.
- [ ] Duplicidade: índice único da linha digitável; confirmação de possível duplicidade sempre auditada.
- [ ] Toda mutação com `Idempotency-Key`; chaves naturais únicas (movimentação, extrato, recorrência, evento de provedor).
- [ ] Ajuste de saldo e estorno exigem permissão própria e justificativa.

## API7 — SSRF
- [ ] Nenhuma URL vinda do cliente é buscada; provedores com endpoint fixo.

## API8 — Configuração
- [ ] Helmet; CORS só para a origem do painel; proxies confiáveis corretos.
- [ ] Erro 500 sem detalhe (só `requestId`).
- [ ] Variáveis validadas no `env.ts`; segredos aleatórios de 64 bytes.
- [ ] Logs com redação de senha, token, cookie, CSRF, documento, dados bancários, chaves de provedor.

## API9 — Inventário
- [ ] `contrato/openapi.json` em dia; nenhuma rota fora do contrato; nada de rota de teste em produção.

## API10 — Consumo inseguro de APIs (Asaas e outros)
- [ ] Webhook: token/assinatura validados; só grava a inbox e responde 200; processamento em job com `comSistema`.
- [ ] Resposta do provedor validada por Zod; falha externa não derruba a transação principal.
- [ ] Credenciais do provedor cifradas (`CifraDeSegredos`), com FORCE RLS e só o sistema lendo.

## Segredos e repositório
- Padrões para `git grep -nIE`: `(api[_-]?key|secret|senha|password|token)\s*[:=]\s*['"][^'"]{8,}`, `postgres(ql)?://[^:@\s]+:[^@\s]+@`, `\$aact_`, `sk_(live|test)_`, `-----BEGIN (RSA |EC )?PRIVATE KEY`, `vercel_blob_rw_`.
- `.env`, `.env.docker`, `.env.producao` no `.gitignore` e fora de `git ls-files`; `.env.example` só com placeholders.

## Arquivos e exportações
- [ ] Bucket privado; leitura por URL assinada curta depois de checar acesso.
- [ ] Exportação com expiração e limpeza; só quem tem `relatorios.exportar`.
- [ ] Extrato e anexos com tipo validado no confirmar (não só na extensão).
