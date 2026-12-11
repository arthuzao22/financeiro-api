# Modelos de SQL (zflow-api)

Funções de contexto criadas na migration 01 `fundacao`: `app_org()`, `app_usuario()`, `app_admin()`, `app_sistema()`, `app_grupo()`, `app_org_contraparte()`, `app_somente_leitura()`. Funções de grupo da migration 02: `app_usuario_no_grupo()`, `app_mesmo_grupo(a, b)`.

## Funções de contexto (01)

```sql
create or replace function app_org() returns uuid language sql stable as $$
  select nullif(current_setting('app.org_id', true), '')::uuid
$$;
create or replace function app_sistema() returns boolean language sql stable as $$
  select coalesce(current_setting('app.sistema', true), '') = 'on'
$$;
create or replace function app_somente_leitura() returns boolean language sql stable as $$
  select coalesce(current_setting('app.somente_leitura', true), '') = 'on'
$$;
-- app_usuario(), app_admin(), app_grupo(), app_org_contraparte(): mesmo formato
```

## Funções de grupo (02, SECURITY DEFINER com search_path fixo)

```sql
create or replace function app_usuario_no_grupo() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from grupo_usuarios
     where grupo_id = app_grupo() and usuario_id = app_usuario() and status = 'ativo')
$$;

create or replace function app_mesmo_grupo(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from organizacoes x join organizacoes y on y.grupo_id = x.grupo_id
     where x.id = a and y.id = b and x.grupo_id is not null)
$$;
```

## Tabela de empresa: RLS + GRANT

```sql
alter table titulos enable row level security;

-- empresa, admin da plataforma e worker
create policy titulos_tenant on titulos
  using (organizacao_id = app_org() or app_admin() or app_sistema())
  with check ((organizacao_id = app_org() or app_sistema()) and not app_somente_leitura());

-- leitura consolidada do grupo (migration 11)
create policy titulos_grupo_leitura on titulos for select
  using (app_grupo() is not null and app_usuario_no_grupo()
         and organizacao_id in (select id from organizacoes where grupo_id = app_grupo()));

-- escrita espelhada intragrupo (migration 11)
create policy titulos_intragrupo_insercao on titulos for insert
  with check (organizacao_id = app_org_contraparte() and app_mesmo_grupo(app_org(), app_org_contraparte()));

grant select, insert, update on titulos to zflow_app;  -- sem delete
```

## CHECK de estado

```sql
alter table titulos add constraint titulos_status_ck
  check (status in ('aguardando_aprovacao', 'aberto', 'rejeitado', 'liquidado', 'cancelado'));
```

## Imutabilidade (movimentacoes, aprovacao_decisoes, auditoria_logs)

```sql
create or replace function recusar_alteracao() returns trigger language plpgsql as $$
begin
  raise exception 'tabela % é imutável: use estorno', tg_table_name using errcode = '42501';
end $$;

create trigger movimentacoes_imutavel
  before update or delete on movimentacoes
  for each row execute function recusar_alteracao();
```

## Índices únicos de integridade financeira

```sql
-- RN-07a: mesma linha digitável só em título cancelado
create unique index titulos_linha_digitavel_uk on titulos (organizacao_id, linha_digitavel)
  where linha_digitavel is not null and status <> 'cancelado';

-- RN-04: uma movimentação é estornada uma vez só
create unique index movimentacoes_estorno_uk on movimentacoes (estorno_de_id) where estorno_de_id is not null;

-- RN-07c: extrato sem linha repetida
create unique index extrato_linhas_fitid_uk on extrato_linhas (conta_id, fitid) where fitid is not null;
create unique index extrato_linhas_impressao_uk on extrato_linhas (conta_id, impressao_digital);

-- RN-11: recorrência gera uma vez por data
create unique index recorrencia_geracoes_uk on recorrencia_geracoes (recorrencia_id, data_referencia);
```

## Índices de leitura (organizacao_id à frente; parcial para pendentes)

```sql
create index parcelas_abertas_vencimento_ix on parcelas (organizacao_id, vencimento)
  where status in ('aberta', 'parcial');
create index movimentacoes_conta_data_ix on movimentacoes (organizacao_id, conta_id, data_efetiva);
```

## Exclusion constraint (vigência de assinatura por titular)

```sql
create extension if not exists btree_gist;
alter table assinaturas_plataforma add constraint assinaturas_titular_ck
  check ((organizacao_id is null) <> (grupo_id is null));
alter table assinaturas_plataforma add constraint assinaturas_vigencia_org_ex
  exclude using gist (organizacao_id with =, daterange(vigente_de, vigente_ate, '[]') with &&)
  where (organizacao_id is not null);
alter table assinaturas_plataforma add constraint assinaturas_vigencia_grupo_ex
  exclude using gist (grupo_id with =, daterange(vigente_de, vigente_ate, '[]') with &&)
  where (grupo_id is not null);
```

## FK composta (mesmo tenant)

```sql
alter table parcelas add constraint parcelas_titulo_fk
  foreign key (organizacao_id, titulo_id) references titulos (organizacao_id, id);
-- exige unique (organizacao_id, id) em titulos
```
