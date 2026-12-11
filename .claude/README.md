# Configuração do Claude Code do ZFlow

Equipe de agentes especialistas, Skills e regras para construir o ZFlow **uma tarefa por vez**, a partir do plano em `docs/`. Vale para sessões abertas em `C:\ProjetoFinanceiro\financeiro-api` (a raiz do repositório da API, D19). Modelo de origem: `C:\ProjetoMoto\.claude` (ZGo), adaptado ao domínio financeiro e à fase "API primeiro".

```text
C:\ProjetoFinanceiro\financeiro-api   repositório Git da API (zflow-api)
├── CLAUDE.md                      instruções permanentes + papel de Tech Lead do Claude principal
├── docs/                          01–04 já prontos; código (src/, prisma/...) a partir da S0.1
└── .claude/
    ├── settings.json              confirmação em commit, push, migrations, seed, comandos destrutivos; push --force bloqueado
    ├── launch.json                preview "api" (porta 3333)
    ├── rules/                     protocolo-de-execucao e equipe-de-agentes (sempre) + api, banco-de-dados,
    │                              financeiro, contrato-e-documentacao, testes, web (por caminho)
    ├── agents/                    10 especialistas
    ├── skills/<nome>/SKILL.md     14 fluxos (+ arquivos de apoio na mesma pasta)
    ├── hooks/                     guarda de somente leitura dos agentes de análise + casos de teste
    └── scripts/validar-estrutura.mjs
```

## Como o trabalho anda

1. `/executar-tarefa` (ou `/executar-tarefa S4.3`): pega a próxima tarefa do `docs/03-plano-de-desenvolvimento.md`, monta a equipe mínima, implementa, verifica, documenta e **para** para você aprovar.
2. Você aprova → commit → `/executar-tarefa` de novo.
3. Fim da sprint → `/portao-de-sprint` → você aprova → a próxima sprint abre.

Algo fora do plano → `/implementar-funcionalidade` (registra no plano primeiro).

## Agentes

| Agente | Acesso | Para quê |
| --- | --- | --- |
| `software-architect` | leitura | plano e decisão antes de módulo, tabela, máquina ou dependência nova |
| `finance-analyst` | leitura | regras financeiras em cenários de centavos; confere código × `RN-xx` |
| `database-engineer` | escrita em `prisma/` e `src/infra/db/` | migrations, RLS (empresa e grupo), triggers de imutabilidade, índices (pré-carrega `criar-migration`) |
| `backend-developer` | escrita na API | classes do domínio, módulos, rotas, jobs, contrato (pré-carrega `criar-modulo` e `criar-api`) |
| `api-documenter` | escrita em `docs/` | catálogo de rotas para o painel, tabelas, estados, pendências, checkboxes (pré-carrega `documentar-api`) |
| `qa-engineer` | escrita só em testes | critérios de aceite em testes, concorrência, RLS, suítes |
| `security-engineer` | leitura | isolamento, dinheiro, auth, webhooks, segredos, dependências |
| `code-reviewer` | leitura | revisão do diff da tarefa antes do relatório |
| `devops-engineer` | escrita em Docker, CI, deploy | ambiente, CI, `render.yaml`, variáveis, backup |
| `frontend-developer` | escrita no `zflow-web` | só na fase do painel (o repositório ainda não existe) |

Quem é dono de cada arquivo e a sequência por tipo de tarefa: `rules/equipe-de-agentes.md`.

## Skills

| Skill | Para quê | Roda em |
| --- | --- | --- |
| `/executar-tarefa` | uma tarefa do plano, do começo ao relatório | orquestrador |
| `/portao-de-sprint` | resumo do fim da sprint para aprovação | orquestrador |
| `/criar-modulo` | módulo novo com a anatomia OO | `backend-developer` (pré-carregada) |
| `/criar-api` | endpoint novo ou alterado + contrato JSON | `backend-developer` (pré-carregada) |
| `/criar-migration` | migration com RLS, GRANT, CHECK, triggers, índices | `database-engineer` (pré-carregada) |
| `/documentar-api` | catálogo de rotas, tabelas, pendências, plano | `api-documenter` (pré-carregada) |
| `/validar-regras-financeiras` | código × `RN-xx` com cenários em centavos | `finance-analyst` (isolada) |
| `/revisar-codigo` | revisão do diff com veredito | `code-reviewer` (isolada) |
| `/auditar-seguranca` | auditoria com severidade | `security-engineer` (isolada) |
| `/testar-projeto` | sequência do CI e diagnóstico | `qa-engineer` (isolada) |
| `/implementar-funcionalidade` | algo fora do plano: registra e executa | orquestrador |
| `/refatorar-codigo` | mudar a forma sem mudar comportamento nem valores | orquestrador |
| `/analisar-projeto` | diagnóstico do andamento e da qualidade | orquestrador |
| `/preparar-producao` | checklist de release (não publica) | orquestrador |

## Validar depois de mudar algo aqui

```bash
node .claude/scripts/validar-estrutura.mjs         # frontmatter, nomes, referências, caminhos citados
node .claude/hooks/testar-bash-somente-leitura.mjs  # casos da guarda de somente leitura
```

O validador precisa do `js-yaml`: ele usa o do `node_modules` (depois da S0.1) ou, antes disso, `npm install js-yaml --prefix .claude`. Caminhos de código ainda não construídos (`src/...`) aparecem como **aviso**; caminhos de configuração e de `docs/` que não existem são **erro**.

Pasta nova de agentes ou Skills criada durante uma sessão só é lida numa sessão nova (Skills também com `/reload-skills`).

## Adicionar um agente ou Skill

- Agente: `agents/<nome>.md` com `name` igual ao arquivo, `description` dizendo **quando** acionar, ferramentas mínimas, seções "Pronto quando" e "Peça apoio quando", e a linha em `rules/equipe-de-agentes.md`. Agente de leitura com Bash leva o hook da guarda.
- Skill: `skills/<nome>/SKILL.md` com `name` igual à pasta, `description` com o caso de uso primeiro, corpo abaixo de 500 linhas e detalhes em arquivos de apoio citados no SKILL.md.
- Rode o validador.
