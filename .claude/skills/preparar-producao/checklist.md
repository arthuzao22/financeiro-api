# Checklist de release do zflow-api

## Código
- [ ] `main` limpa, CI verde no último commit.
- [ ] Verificação completa local verde (9 etapas).
- [ ] `contrato/openapi.json` em dia; catálogo de rotas (02 §17) igual ao contrato.

## Banco
- [ ] Migrations novas revisadas (RLS, GRANT sem DELETE, triggers, índices).
- [ ] Impacto de cada uma: trava de tabela, backfill, tempo estimado, rollback.
- [ ] `db:verificar` limpo; nenhuma migration aplicada foi editada.
- [ ] Pré-deploy: `npm run db:papeis && npm run db:migrate` com `DATABASE_URL_MIGRACAO`.

## Dinheiro
- [ ] `/validar-regras-financeiras` conforme no diff da release.
- [ ] Job `saldos.conferir` ativo e sem divergência no ambiente anterior.

## Segurança
- [ ] `/auditar-seguranca` sem crítico ou alto em aberto.
- [ ] `npm run audit` sem alto ou crítico alcançável.
- [ ] 2FA do admin da plataforma ativo.

## Infra (Render)
- [ ] `render.yaml`: `zflow-db` pago com PITR, `zflow-kv`, `zflow-api`, `zflow-worker`, grupo `zflow-comum`.
- [ ] Variáveis novas em `env.ts`, `.env.example`, `render.yaml` (`sync: false` para segredo) e `docs/02`.
- [ ] Domínio e TLS (`api-zflow.zanart.com.br`, a confirmar); CORS com a origem do painel.
- [ ] Sentry configurado; alertas de outbox, saldo divergente, inbox parada.
- [ ] Último teste de restauração por PITR registrado (data).

## Depois de publicar (o usuário confirma)
- [ ] `/api/v1/saude` responde; worker rodando; outbox sem pendente antigo.
- [ ] Login do admin da plataforma; uma leitura de cada área crítica.
