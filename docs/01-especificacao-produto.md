# 01 — Produto: ZFlow

> Versão 0.1 · 11/12/2026 · @ZANART
> Documento de produto do **ZFlow**, o ERP financeiro da Zanart. Define módulos, funcionalidades, regras de negócio e critérios de aceite do MVP.
> A arquitetura está em [`02-documentacao-tecnica.md`](02-documentacao-tecnica.md) e as etapas em [`03-plano-de-desenvolvimento.md`](03-plano-de-desenvolvimento.md).
> **Regra deste documento:** nenhuma regra financeira é implementada sem estar aqui. O que ainda não foi decidido aparece em §8 (Pendências), com uma proposta, e só vira regra depois de aprovado.

---

## 1. Visão

O ZFlow é um SaaS multiempresa de gestão financeira para pequenas e médias empresas e para **grupos econômicos** (um dono com vários CNPJs). Ele substitui planilhas como a Gbox, usada pelo primeiro cliente.

O ZFlow já nasce como um ERP financeiro completo na estrutura: contas a pagar e a receber, controle bancário, conciliação, fluxo de caixa, DRE, aprovações, auditoria e consolidação de grupo. Assim, novos recursos entram sem refazer o banco e o backend.

**Três princípios que não mudam:**
1. **Obrigação ≠ dinheiro.** Um título (o que se deve pagar ou receber) nunca é confundido com uma movimentação (o dinheiro que efetivamente saiu ou entrou numa conta).
2. **Competência ≠ caixa.** A DRE usa o mês de competência. O fluxo de caixa usa a data efetiva da movimentação.
3. **Nada some.** Nenhum registro financeiro é apagado. Uma correção é feita por estorno ou por um lançamento compensatório, e o original continua visível.

---

## 2. Decisões já aprovadas (preservadas)

| # | Decisão | Origem |
| --- | --- | --- |
| D1 | ZFlow é um **produto independente** do ZGo, com repositórios e banco próprios. Não compartilha tabelas nem banco com o ZGo | Alinhamento de 11/12/2026 |
| D2 | Arquitetura e UI/UX **baseadas no ZGo** (padrões copiados e adaptados ao domínio financeiro, não copiados às cegas) | Idem |
| D3 | Multiempresa com isolamento por organização e **RLS no PostgreSQL** | Idem |
| D4 | Módulos habilitados **conforme o plano da assinatura** | Idem |
| D5 | Empresas cadastradas **pelo painel da Zanart** e por **auto-cadastro com aprovação** | Idem |
| D6 | **Assinatura mensal**, reaproveitando a estrutura de `assinaturas_plataforma` e `faturas_plataforma` do ZGo, adaptada | Idem |
| D7 | **Grupo econômico**: visão consolidada, com eliminação das operações intragrupo | Idem |
| D8 | Cobrança pela interface `ProvedorDeCobranca`; **Asaas** como primeiro provedor; **Sicoob** como futura integração bancária; cada empresa escolhe o provedor | Idem |
| D9 | Fiscal: interface preparada para integração futura. **No MVP, a nota emitida fora é só registrada** (número + PDF/XML) | Idem |
| D10 | Extrato bancário por **importação OFX/CSV** | Idem |
| D11 | **Plano de contas padrão Zanart**, editável por empresa | Idem |
| D12 | **Duplicidade**: mesma linha digitável bloqueia; mesmo fornecedor + valor + vencimento pede confirmação com justificativa auditada | Idem |
| D13 | **Aprovação por alçada**; o aprovador precisa ter a permissão e ser diferente de quem criou | Idem |
| D14 | Auditoria completa; **sem exclusão física**, só estorno | Idem |
| D15 | Interfaces `ProvedorDeCobranca` e `ProvedorDePagamento` **separadas e desacopladas** | Escopo ampliado de 11/12/2026 |
| D16 | **Assinatura nos dois níveis** (P-04): empresa avulsa assina sozinha; um grupo pode ter **uma assinatura única** que cobre todas as empresas dele | Decisão de 11/12/2026 |
| D17 | **Uma empresa pertence a no máximo um grupo** (P-12) | Decisão de 11/12/2026 |
| D18 | **Só reais (BRL)** no MVP (P-13) | Decisão de 11/12/2026 |
| D19 | **Raiz do projeto = repositório `financeiro-api`** (`C:\ProjetoFinanceiro\financeiro-api`, remoto `arthuzao22/financeiro-api`). Ele guarda o código da API, `docs/`, `CLAUDE.md` e `.claude/`. A API continua se chamando `zflow-api` (pacote, contrato, serviço no Render). O painel `zflow-web` será um repositório separado | Decidido em 11/12/2026 |
| D20 | **Justificativa das operações críticas (RN-17):** toda operação da RN-17 exige justificativa de **10 a 500 caracteres**, contados depois de aparar os espaços. Ausente ou curta → 422 `justificativa_obrigatoria`; acima de 500 → 400 `validacao` | Decidido em 11/12/2026 |
| D21 | **Divisão em partes iguais (RN-06)** (parcelas, rateio por valor): cada parte recebe a base **truncada** e a última leva todo o resto (R$ 2,00 em 3 = 0,66 + 0,66 + 0,68) | Decidido em 11/12/2026 |
| D22 | **Dinheiro na entrada da API:** string decimal **sem sinal**, com ponto e até 2 casas, até 9.999.999.999.999,99; mais de 2 casas é recusado (sem arredondar). O sentido vem de campo próprio. Internamente o valor pode ser negativo (saldo, resultado). Exceção: saldo inicial de conta aceita sinal (schema próprio) | Decidido em 11/12/2026 |
| D23 | **Percentual:** até 4 casas no ponto percentual (ex.: 0,0333%), de 0 a 999,9999%; o limite de cada uso é da regra (rateio: 0 a 100%). No banco, `numeric(7,4)` | Decidido em 11/12/2026 |
| D24 | **CPF e CNPJ:** aceita o CNPJ alfanumérico da Receita (desde julho/2026): 12 primeiras posições letras ou dígitos, 2 DV numéricos, minúscula vira maiúscula. Documento guardado como texto normalizado; em log e texto aparece mascarado | Decidido em 11/12/2026 |
| D25 | **Titular do grupo econômico:** grupo econômico dissolvido (inativo) pode ficar sem titular; grupo ativo sempre tem titular, que é membro do grupo | Decidido em 13/12/2026 |
| D26 | **Anexos de título:** anexar e remover anexo de título é coberto por `titulos.criar` e `titulos.editar` (módulo `titulos`); não há permissão própria de anexo. Quem tem `titulos.editar` negado também não anexa | Decidido em 13/12/2026 |
| D27 | **Login web (S1.3):** login e troca de empresa **não usam `Idempotency-Key`** (o login não tem sessão e devolve o token CSRF; a troca é naturalmente idempotente); conta bloqueada responde o **mesmo 401** da senha errada; sessão cai com **12 h sem uso** e dura **no máximo 7 dias**; **5 falhas seguidas bloqueiam por 15 min**; rate limit do login de **30 por IP e 10 por e-mail a cada 15 min**; repetir o logout responde **401 `sessao_invalida`** (a sessão já acabou). Detalhes: `docs/02` §6 e §17 | Decidido em 13/12/2026 |
| D28 | **Bloqueio de conta usado como ataque (resolve a P-20):** **(b)** o dono recebe um **aviso por e-mail** quando a conta é bloqueada (evento `auth.conta_bloqueada`, publicado só na transição para bloqueado; a resposta do login segue o mesmo 401) e **(c)** a **redefinição de senha destrava a conta** (zera `falhas_login` e `bloqueado_ate`). O bloqueio progressivo (a) não entrou. Detalhes: `docs/02` §6 | Decidido em 13/12/2026 |
| D29 | **Senha e convite (S1.4):** **(a)** o token do link (redefinição e convite) **nasce no worker**, em `comUsuario`, e só o sha256 é gravado; o payload do outbox nunca leva o token (desvia do `createMany` na transação da API previsto antes no `docs/02` §5.4; a S1.7 segue o mesmo padrão). **(b)** O e-mail sai pelo job `auth.enviar-email` (pg-boss), entregue **pelo menos uma vez**: 3 novas tentativas a partir de 150 s, com backoff; o id do job deriva do evento (`uuidDaChave`), para não duplicar; cada nova tentativa anula o link anterior. **(c)** Ritmo da redefinição: no máximo **um link a cada 2 min e 5 por hora** por usuário; barrado, o job conclui sem enviar. **(d)** Rota extra `POST /auth/aceitar-convite-logado` (`auth.aceitarConviteLogado`) para quem já tem senha. **(e)** O convidado ainda sem senha (marcador `'!'`) pode usar o esqueci-senha; depois disso, aceita o convite pela rota logada (422 `convite_exige_login` na rota pública). **(f)** O aceite só vale em empresa `ativa` (senão, 422 `token_invalido`). Detalhes: `docs/02` §5.4, §6, §10 e §17 | Decidido em 13/12/2026 |
| D30 | **Fuso da empresa (S1.6):** o admin (`organizacao.gerenciar`) pode trocar o fuso IANA da empresa em `PATCH /organizacao`. A troca vale para as datas derivadas **daqui em diante** e é auditada (`organizacao.atualizar`). As datas de negócio já gravadas são `date` e não mudam. Quando houver fechamento de período (P-08), a troca de fuso passa a exigir permissão e justificativa no padrão D20. Detalhes: `docs/02` §17 | Decidido em 13/12/2026 |
| D31 | **CPF da empresa PF (S1.6):** o `documento` da empresa sai **mascarado** quando é CPF e quem lê não tem `organizacao.gerenciar` (ex.: `***.982.247-**`); com a permissão, em claro. **CNPJ sempre em claro.** Detalhes: `docs/02` §6.2 | Decidido em 13/12/2026 |
| D32 | **Equipe (S1.7).** Todas as rotas `/equipe` exigem `equipe.gerenciar`. **(a) Convite:** resposta uniforme **201** que repete o e-mail; com o vínculo `convidado`, `usuarioId` e `nome` saem `null`, para não revelar se a conta já existia (o UUIDv7 carrega a data de criação). Conta inativa: 201 sem e-mail. Vínculo já `convidado`: reenvio (201; o link anterior deixa de valer). Vínculo `ativo` ou `suspenso`: 409 `membro_existente`. **(b) Último admin:** a empresa nunca fica sem um vínculo `ativo` com papel `admin_empresa`, sem `equipe.gerenciar` negada e com conta ativa; suspender, rebaixar ou negar o último → 422 `ultimo_admin`. Os admins são travados em ordem de id. **(c)** Ação sobre o próprio vínculo → 422 `proprio_vinculo`. **(d) Suspender:** só de `ativo` (o convidado não é suspenso; o trigger também recusa) → senão 409 `transicao_invalida`. Revoga na hora as sessões do membro **nesta** empresa; as de outras empresas seguem. **(e) Reativar:** só de `suspenso`. **(f) Listas de permissão** (extras e negadas): só permissões de empresa, sem repetição, disjuntas entre si; guardadas na ordem do catálogo. **(h)** `versao` obrigatória nas ações sobre um vínculo → 409 `estado_alterado`. **(k) Teto de concessão:** só o admin efetivo atribui `admin_empresa` ou concede como extra `equipe.gerenciar` e `organizacao.gerenciar`; toda extra concedida precisa estar nas permissões efetivas de quem concede → senão 422 `concessao_acima_do_proprio`. **(l) Ritmo do convite**, contado no banco: por empresa, 30 por hora e 200 por dia → 429 `limite_excedido` (`detalhes.motivo = convites_da_empresa`); por vínculo, 10 min entre envios e 5 reenvios em 24 h → 429 (`reenvio_do_convite`). No worker, teto de 10 convites em 24 h por destinatário, somando todas as empresas: o excedente é descartado em silêncio. **(m) Carta do convite:** nome da empresa entre aspas, limpo, com até 80 grafemas; ponto entre letras vira U+2024 e barra vira U+2215 (não viram link); fecha com "Se não reconhece esta empresa, ignore". O status do vínculo muda sem `ExecutorDeTransicao` (`UPDATE ... WHERE status AND versao`), com auditoria `equipe.*`. Pendências abertas: P-22, P-23. Detalhes: `docs/02` §8, §9, §13 e §17 | Decidido em 14/12/2026 |
| D33 | **Planos e assinaturas no banco (S2.1).** **(a) Códigos dos 13 módulos** (§4, nesta ordem): `nucleo`, `contas_a_pagar`, `contas_a_receber`, `bancario`, `fluxo_de_caixa`, `dre`, `grupos`, `aprovacoes`, `relatorios`, `auditoria`, `fiscal`, `assinaturas`, `cobranca`. No banco, a lista fica na função `modulos_do_catalogo()`. **(b)** O banco só garante que o código existe (em `plano_modulos.modulo` e em `assinaturas_plataforma.modulos_extra`). As regras "módulo sempre ativo não entra no plano" e "`assinaturas` é só da plataforma" ficam no validator (S2.3 e S2.6). **(c) Leitura:** a empresa lê a própria assinatura e a do grupo **ativo** dela; as faturas do grupo, só o gestor ativo do grupo lê (a empresa membro não vê). Detalhes: `docs/02` §4.2 e §5.5 | Decidido em 14/12/2026 |
| D34 | **Módulos ativos e acesso (S2.2).** **(a) Sem assinatura vigente**, a empresa tem só os módulos sempre ativos: `nucleo`, `contas_a_pagar`, `contas_a_receber`, `relatorios` e `auditoria`. `assinaturas` nunca fica ativo numa empresa (é só da plataforma). **(b) Permissão em dois módulos** vale se algum deles estiver ativo: `dashboard.ver` com `fluxo_de_caixa` **ou** `dre`; as de títulos, baixas e recorrências com `contas_a_pagar` **ou** `contas_a_receber`. **(c) Permissões efetivas** = (papel + extras − negadas) ∩ permissões dos módulos ativos. O teto de concessão (D32 k) olha o vínculo **antes** do filtro de módulos: o admin pode pré-configurar extras de um módulo desligado, que só valem quando ele for ligado. **(d) Falha fechada:** sem leitor de módulos não há acesso (o `Ator` de um vínculo sempre recebe os módulos). **(e) Consolidado de grupo** (`contextoGrupo`) sem o módulo `grupos` na empresa ativa → 403 `modulo_inativo`, na ordem `sem_vinculo_grupo` → `modulo_inativo` → `sem_permissao`. **(f) Leitura:** os módulos são lidos do banco a cada requisição, sem cache (desligar vale na requisição seguinte), com a vigência conferida no "hoje" do fuso da empresa. Custo: 3 transações por requisição de empresa (sessão e vínculo, módulos, service). **(g) Plano desativado** continua valendo para quem já assina. **(h) Jobs** (`Ator.sistema`) ficam só com os sempre ativos e não consultam módulo. **(i) Falha no login:** se a leitura dos módulos falhar depois de a sessão ser gravada, a sessão fica órfã (o cookie não chega ao navegador); a limpeza de sessões vencidas a remove. Detalhes: `docs/02` §6, §13 e §17 | Decidido em 14/12/2026 |
| D35 | **Planos da plataforma (S2.3).** **(a) Acesso:** as rotas `/plataforma` passam por `autenticar → csrf (escritas) → exigirAdminPlataforma → idempotencia (escritas)`. O middleware relê `usuarios.admin_plataforma AND ativo` a cada requisição, sem cache e sem guardar na sessão. Quem não é admin recebe 403 `somente_admin_plataforma`. O banco é acessado só via `comAdmin`. **(b) 2FA do admin** (P-19) fica na S2.4. Nada da S2.3 pode ser publicado (push ou deploy) antes da S2.4 pronta. **(c) Plano:** `codigo` é imutável e segue o formato `^[a-z][a-z0-9_]{1,39}$`. Campos editáveis: `nome`, `mensalidade`, `ativo` e `modulos`; o conjunto `modulos` é substituído inteiro. Trava otimista por `versao` no corpo → 409 `estado_alterado`. PATCH sem campo editável → 400. O plano nasce ativo. **(d) Módulos aceitos num plano:** só os contratáveis (catálogo − sempre ativos − `assinaturas`). Os sempre ativos ficam implícitos e não são gravados. **(e) Retirar módulo** de um plano com assinatura vigente exige `confirmarImpacto: true`; sem isso, 409 `plano_com_assinaturas` com `detalhes.assinaturasVigentes`. A contagem é conservadora (UTC ± 1 dia) e é feita depois de travar o plano. Para repetir com `confirmarImpacto`, use uma `Idempotency-Key` nova. **(f) Histórico** na auditoria (`organizacao_id` nulo): `plataforma.plano.criado`, `plataforma.plano.alterado` (antes e depois) e `plataforma.plano.modulo_retirado` (`retirados`, `assinaturasVigentes` e `versao` em `depois`). **(g)** `ativo=false` só impede assinaturas novas (S2.6) e não muda as vigentes (D34 g). **(h) Seed local:** cria os planos provisórios da P-01, `essencial`, `gestao` e `grupo`, com nome "(provisório, P-01)" e mensalidade `0.00`. O valor é só um marcador; os preços da P-01 continuam em aberto. **(i)** Usuário inativo recebe 401 já no `autenticar`. Detalhes: `docs/02` §6, §9, §13 e §17 | Decidido em 15/12/2026 |
| D36 | **2FA (TOTP) do admin da plataforma (S2.4a, P-19).** **(a) Sessão:** o login não muda. A confirmação do 2FA fica marcada na sessão (`sessoes.segundo_fator_em`) e vale só para ela. Trocar de empresa preserva a marca; logout ou novo login exigem confirmar de novo. **(b) Acesso:** `exigirSegundoFator` vem logo depois do `exigirAdminPlataforma` em toda rota `/plataforma`. Sem 2FA ativo → 403 `segundo_fator_nao_cadastrado`; com 2FA ativo e sessão não confirmada → 403 `segundo_fator_exigido`. **(c) TOTP próprio:** RFC 6238, HMAC-SHA1, 6 dígitos, passo de 30 s, janela de ±1 passo. Anti-replay pelo `ultimo_passo`, que só cresce: cada código vale uma vez. **(d) Segredo** cifrado com AES-256-GCM (AAD = `usuario_id`) na tabela própria `usuarios_segundo_fator`, com RLS só do próprio usuário ou do sistema e sem DELETE. Chave em `SEGUNDO_FATOR_CHAVE_CIFRA` (mais `SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR` durante a rotação), obrigatória em produção; fora dela, sem a variável, a chave é efêmera por processo. **(e) Códigos de recuperação:** 10, de uso único, guardados como HMAC-SHA256 com chave derivada por HKDF da chave do 2FA. Trocar a chave invalida os códigos: é preciso regenerar. **(f) Rate limit:** 5 tentativas a cada 15 min por usuário, somando confirmar o cadastro, verificar e regenerar os códigos → 429 `limite_excedido`; com o Valkey fora, fecha (503 `limite_indisponivel`). **(g) Sem idempotência** nas rotas que devolvem segredo ou códigos e no `verificar` (o corpo traz o código; o anti-replay já existe). **(h) Sem rota para desativar.** O reset é por script: `npm run plataforma:resetar-2fa -- <email> --confirmar`. Troca o segredo, zera a ativação e os códigos, revoga as sessões, mantém o `ultimo_passo`, grava o operador na auditoria e mostra o banco de destino antes. **(i)** 2FA para outros papéis (recomendado ou configurável como obrigatório): fica para depois. **(j)** Na S2.4b, a empresa rejeitada é terminal; a contestação fica para a S2.5. **(k)** Na S2.4b entra também `destituirGestor`. Detalhes: `docs/02` §4.2, §5.6, §6, §9, §13, §15 e §17 | Decidido em 15/12/2026 |
| D37 | **Empresas e grupos da plataforma (S2.4b).** **(a) Estados da empresa:** `pendente → ativa` (`aprovar`, grava quem aprovou e quando) e `pendente → rejeitada` (`rejeitar`, terminal, com justificativa); `ativa → suspensa` (`suspender`, com justificativa) e `suspensa → ativa` (`reativar`). Trava otimista por `versao` no corpo → 409 `estado_alterado`; ação fora do estado → 409 `transicao_invalida`. **(b) Empresa criada pela plataforma:** nasce `ativa`, com `origem_cadastro = 'plataforma'` e o admin que criou como aprovador. O primeiro admin é convidado com papel `admin_empresa` pelo mesmo fluxo de convite da equipe (D32 a; conta criada sem senha se o e-mail não tem conta). Na plataforma não valem o teto de concessão nem o ritmo da equipe (D32 k e l): o reenvio do convite usa só o teto global do worker (10 por destinatário em 24 h). **(c) Suspender:** revoga todas as sessões abertas cuja empresa ativa é a suspensa, de qualquer usuário; a contagem vai para a auditoria (`depois.sessoesRevogadas`). As outras sessões do usuário continuam. O acesso à empresa suspensa já falha no `contextoOrg` (o vínculo só vale em empresa `ativa`). Reativar não recria sessão. **(d) Grupo** (uma empresa em no máximo um grupo, D17): nasce `ativo` com a titular dentro; a titular precisa estar `ativa` e sem grupo, e o `grupo_id` dela é gravado na criação. Incluir só aceita empresa `ativa` e sem grupo; empresa que já está num grupo, **inclusive no mesmo**, → 409 `empresa_em_outro_grupo`. Retirar a titular → 409 `titular_do_grupo`. Ordem fixa das travas: grupo, depois empresa. **(e) Gestor:** qualquer conta ativa, achada pelo e-mail, sem exigir vínculo com as empresas do grupo. Conta inexistente → 422 `usuario_inexistente`; inativa → 422 `usuario_inativo`; já gestor ativo → 409 `gestor_existente`. Destituir muda o vínculo para `suspenso` (sem DELETE); nomear de novo reativa o mesmo vínculo. O acesso consolidado cai na requisição seguinte. **(f) Empresa suspensa sai do consolidado do grupo:** só entram empresas `ativa`. Implementar na S9. **(g) Auditoria:** `plataforma.organizacao.*` com `organizacao_id` = a empresa; `plataforma.grupo.*` com `organizacao_id` nulo. Justificativa em `depois.justificativa`. O documento (CPF ou CNPJ) nunca vai para a auditoria, e o 409 de documento duplicado (`organizacao_documento_existente`) sai sem detalhes. **(h) DTO do admin da plataforma:** mostra o documento completo, sem máscara (a D31 vale só para quem lê pela empresa). **(i) Assinatura ao entrar num grupo:** nada muda até a S2.6 (P-16). Detalhes: `docs/02` §8, §9, §13 e §17 | Decidido em 15/12/2026 |
| D38 | **Auto-cadastro (S2.5).** **(a) Pedido:** `POST /cadastro` é público, sem senha, e responde **sempre 202 `{ recebido: true }`**. O resultado só chega por e-mail: e-mail novo com documento livre recebe o **link de verificação**; e-mail que já tem conta recebe o aviso **"você já tem conta"** (se a conta ainda não tem senha e o cadastro dela está pendente e não confirmado, recebe de novo o link de verificação); documento já usado por empresa não rejeitada recebe um **texto neutro**, sem dizer que o documento é cliente. **(b) Proteções do formulário:** honeypot `site` (preenchido, o pedido é descartado com o mesmo 202). Rate limit de **5 por IP e 3 por e-mail a cada hora**; com o Valkey configurado e fora, **fecha** (503). Sem CAPTCHA por enquanto: rever antes do lançamento público. **(c) Confirmação:** `POST /cadastro/confirmar { token, senha }`; o link (`verificar_email`, **48 h**, uso único) define a senha e verifica o e-mail. Não faz login. **(d) Aviso à plataforma:** sai só **depois da confirmação**, como notificação para cada admin da plataforma ativo. `aprovar` exige o cadastro confirmado → senão 422 `cadastro_nao_confirmado`. **(e) Empresa pendente:** a pessoa entra no sistema (login normal), mas só vê o `/auth/me`, com a empresa em `cadastrosEmAnalise`; sem empresa ativa, as rotas de empresa respondem 403 `sem_organizacao_ativa`. **(f) Rejeitada:** continua terminal, mas **libera o documento** (índice único parcial `WHERE status <> 'rejeitada'`; altera a D37 a). Não há contestação: quem foi rejeitado pode se cadastrar de novo. **(g) Termos de uso:** o aceite (versão, IP e user agent) vai para a auditoria `cadastro.criado`, com a versão `TERMOS_VERSAO` provisória até o usuário definir os termos (P-25). **(h) Teto de avisos:** no máximo **5 avisos de conta ou documento existente por destinatário a cada 24 h**; acima disso, o worker descarta sem erro. **(i) Riscos aceitos e pendentes:** reserva de CNPJ por cadastro não confirmado, até existir o job de expiração (P-24); diferença de tempo de resposta entre os ramos do pedido; e-mail em claro no outbox e no pg-boss até a limpeza. Detalhes: `docs/02` §4.2, §5.4, §6, §9, §10, §13 e §17 | Decidido em 15/12/2026 |
| D39 | **Assinaturas da plataforma (S2.6).** **(a) Nova vigência** (`POST /plataforma/{organizacoes\|grupos}/:id/assinaturas`), comparada com a última versão do titular (a de `vigente_de` mais recente): se ela começa **depois** de `vigenteDe` → 409 `vigencia_retroativa`; se começa **no mesmo dia** → troca as condições dessa versão (`versao + 1`, auditoria com antes e depois); se começa **antes** e ainda vale em `vigenteDe` → ela fecha em `vigenteDe − 1` e a nova é criada. `vigenteDe` no passado → 422 `vigencia_no_passado`; o padrão é hoje no fuso da empresa (no grupo, o fuso da titular). Mensalidade: o padrão é a do plano. Dia de vencimento: 1 a 28, padrão 10. Plano inativo → 422 `plano_inativo`, só quando o `planoId` muda em relação à última versão (D35 g). Módulo extra que já está no plano → 422 `modulo_ja_no_plano`; sempre ativo ou `assinaturas` como extra → 400 `validacao`. Empresa que não está `ativa` → 409 `organizacao_nao_ativa`; grupo inativo → 409 `grupo_inativo`. **(b) Encerrar sem substituir** (`POST .../assinaturas/encerrar`): `ate` (padrão hoje) precisa ser hoje ou depois e não pode vir antes do `vigente_de` da assinatura → senão 422 `encerramento_invalido`; sem assinatura valendo de hoje em diante → 409 `sem_assinatura_vigente`. Se já existe um fim, só vale para antecipar (senão 409 `transicao_invalida`). **(c) Empresa coberta pelo grupo (RN-23):** empresa num grupo ativo cuja assinatura cruza as datas pedidas não pode ter assinatura própria → 409 `empresa_coberta_pelo_grupo`. **(d) P-16 resolvida.** "Fim do mês pago" é o último dia do mês corrente, no fuso de cada empresa membro, até a S13 (sem faturamento). A assinatura própria fecha em `max(fimDoMes, inicioDoGrupo − 1)`. Vale quando a empresa entra num grupo com assinatura vigente ou agendada e quando o grupo ganha uma assinatura (para cada empresa membro). Assinatura própria agendada para depois dessa data → 409 `assinatura_propria_agendada`, e nada é gravado. Retirar a empresa do grupo não reabre nada: ela fica só com os módulos sempre ativos (D34 a). Até o fim do mês as duas assinaturas convivem, e a do grupo prevalece (RN-23). Consolidado de grupo sem assinatura de grupo: só se todas as empresas do grupo tiverem o módulo `grupos`; implementar na S9. **(e) `GET /organizacao/assinatura`:** permissão `organizacao.gerenciar`; nunca devolve `observacoes`; `mensalidade` e `diaVencimento` só aparecem quando a titular é a própria empresa. **(f) Auditoria** `plataforma.assinatura.criada`, `plataforma.assinatura.alterada` e `plataforma.assinatura.encerrada`: o encerramento leva `depois.motivo` = `manual` ou `entrada_no_grupo`; o retrato leva `temObservacoes` no lugar do texto; `organizacao_id` = a empresa titular, ou nulo com `depois.grupoId` quando o titular é o grupo. Pendências abertas: P-26, P-27. Detalhes: `docs/02` §8, §9, §13 e §17 | Decidido em 15/12/2026 |
| D40 | **Arquivos (S2.7).** **(a) Storage:** Vercel Blob com store **privado**, atrás da porta `ArmazenamentoDeArquivos`. Sem migration: usa a tabela `arquivos` da S2.1. "Pendente" = `confirmado_em` nulo. **(b) Política por categoria** (`PoliticaDeArquivos`): `anexo_titulo` e `nota_fiscal` aceitam PDF, JPEG, PNG, WebP e `application/xml`, até 10 MB, leitura `titulos.ver` (envio: `titulos.criar` ou `titulos.editar`; na NF também `fiscal.registrar`); `anexo_baixa` aceita PDF e imagens, até 10 MB, envio `baixas.registrar`, leitura `titulos.ver`; `extrato` aceita `application/x-ofx`, `text/csv` e `text/plain`, até 5 MB, envio `extratos.importar`, leitura `extratos.importar` ou `conciliacao.operar`; `outro` aceita PDF e imagens, até 10 MB, envio `organizacao.gerenciar`, leitura `cadastros.ver`. `exportacao` não se envia nem se lê por `/arquivos`: só o worker gera (S10). Chave do objeto `org/<org>/<categoria>/<aaaa>/<mm>/<uuidv7>.<ext>`, com a extensão vinda do mime; o nome enviado é descartado. O mime precisa ser exato (sem parâmetros, em minúsculas); fora da lista → 400 `validacao`. `text/xml` é recusado (o navegador pode exibi-lo inline: risco de XSS); só `application/xml`. **(c) Fluxo em três passos:** (1) **pedir envio** devolve uma URL `PUT` assinada de 10 min, travada no tipo e no tamanho declarados; sem `Idempotency-Key` (a URL é segredo e a chave a guardaria por 48 h); limite de 30 pedidos por minuto por usuário. (2) **Confirmar** consulta o storage (HEAD): sem objeto → 422 `arquivo_nao_enviado`; mime ou tamanho diferente do pedido → o objeto é removido e 422 `arquivo_diferente_do_pedido`. É idempotente (já confirmado devolve o mesmo arquivo); a corrida entre dois pedidos se resolve pelo `WHERE confirmado_em IS NULL`. (3) **URL de leitura** de 5 min, só para arquivo confirmado (pendente → 422 `arquivo_nao_confirmado`). **(d) Acesso:** a permissão é conferida no service, pela categoria; sem `exigirModulo` (núcleo). Arquivo de outra empresa → 404. Qualquer pessoa com a permissão de envio da categoria pode confirmar, não só quem pediu (de propósito). **(e) Sem auditoria:** quem audita é a ação que liga o arquivo a título, baixa ou extrato. **(f) Sem token configurado** → as rotas de arquivo respondem 503 `armazenamento_nao_configurado` (a API sobe normalmente). **(g) Conteúdo não inspecionado:** os módulos que lerem o arquivo (OFX, CSV, XML da NF) tratam o conteúdo como não confiável, com limite de tamanho e XML sem entidades externas. Pendência aberta: P-28. Detalhes: `docs/02` §6, §13, §15 e §17 | Decidido em 16/12/2026 |
| D41 | **Notificações (S2.8).** **(a) Rotas do próprio usuário** (`/notificacoes`): listar (mais recentes primeiro, por cursor, com o filtro `somenteNaoLidas`), contar as não lidas, marcar uma como lida e marcar todas (`ate?`: só as criadas até esse instante). Núcleo, sem permissão de catálogo: basta a sessão (sem empresa ativa obrigatória, sem `exigir` e sem `exigirModulo`). A pessoa vê as notificações da empresa ativa mais as sem empresa, sempre as suas; sem empresa ativa, só as sem empresa. Notificação de outra pessoa ou de outra empresa (inclusive outra empresa da mesma pessoa) → 404. **(b) Lida:** `lida_em = now()` no próprio SQL, só quando ainda é nulo. Marcar de novo não muda nada (devolve a mesma notificação, com o `lidaEm` de antes). **(c) Admin da plataforma:** precisa do 2FA confirmado na sessão também nestas rotas (os mesmos 403 do `/plataforma`); os demais usuários passam direto. **(d) Gravação via outbox**, evento `notificacao.criar`: a empresa vem do evento (o `organizacaoId` do payload, se vier, precisa ser a mesma); evento sem empresa é descartado com log (aviso sem empresa só pelo caminho interno do worker, `avisarSemEmpresa`, como o da S2.5); grava só para quem tem vínculo `ativo` na empresa, e os demais são descartados com log, sem e-mail; deduplicação por `dados.deduplicacao` (campo reservado, fora do DTO), sob trava de transação: a chave é a `chaveDeDeduplicacao` do payload ou, sem ela, o id do evento. **(e) Limites técnicos do payload:** `usuarioIds` de 1 a 500 (uuid; repetidos viram uma linha só); `tipo` em `snake_case`, até 60; `titulo` de 1 a 200 (aparado); `corpo` até 1.000 (opcional); `dados` com até 20 campos de texto (nome de 1 a 60, valor até 500), sem o campo `deduplicacao`; `chaveDeDeduplicacao` de 1 a 200; campo a mais é recusado. Pendência aberta: P-29. Detalhes: `docs/02` §4, §6, §10, §13 e §17 | Decidido em 16/12/2026 |
| D42 | **Suporte e auditoria da plataforma (S2.9).** **(a) Suporte sem sessão de acesso:** cada leitura é um `POST /plataforma/suporte/:organizacaoId/{equipe,arquivos}` com `{ motivo, limite?, cursor? }`. É POST para ter CSRF e tirar o motivo da URL; não tem idempotência, porque é leitura. O motivo segue a RN-17: de 10 a 500 caracteres, sem contar os caracteres invisíveis (largura zero, marcas de direção). **(b) Uma transação só (`Banco.comSuporte`):** confere a empresa (inexistente → 404, nada gravado), grava a auditoria `plataforma.suporte.*` com `acesso_excepcional`, aplica `SET TRANSACTION READ ONLY` e lê com filtro explícito por empresa. O READ ONLY é a garantia, porque várias políticas RLS aceitam `app_admin()` sem `NOT app_somente_leitura()`. Cada página gera a sua auditoria. Arquivos só com metadados (sem URL e sem chave do storage). A empresa é aceita em qualquer status. **(c) Escopo:** na S2, o suporte lê só equipe e arquivos; cada sprint acrescenta a sua leitura de suporte. **(d) `GET /plataforma/auditoria`:** filtros exatos (empresa, usuário, ação, entidade, acesso excepcional e período); cursor = id do registro em texto (opaco); DTO com os nomes de quem fez e da empresa resolvidos e sem `userAgent`; a leitura não é auditada. **(e) Transparência para a empresa:** ela verá os acessos excepcionais na S11.5 (`GET /auditoria`), com o autor mostrado como "Suporte Zanart". Não há notificação por acesso. **(f) Log:** `CAMPOS_SENSIVEIS` ganhou `segredoTotp`, `codigos`, `tokenHash` e `senhaHash`. `codigo` fica de fora, porque é o código do plano e o código de erro. Pendência aberta: P-30. Detalhes: `docs/02` §5.7, §6, §9, §13 e §17 | Decidido em 16/12/2026 |
| D43 | **Cadastros no banco (S3.1).** **(a) Sinal na DRE:** o valor chega com o sinal da origem (receber e entrada positivos, pagar e saída negativos; desconto obtido positivo, concedido negativo). `linhas_dre.sinal` (`positivo`, `negativo`, `misto`) só descreve a linha e existe se e só se `tipo = 'soma'`. O `subtotal` é o acumulado das linhas `soma` de `ordem` menor. A `ordem` é única por empresa (conferida só no COMMIT, para reordenar). O `tipo` não muda depois de criado. **(b) Categoria:** a analítica não patrimonial exige linha da DRE; a patrimonial e a sintética nunca têm. A linha precisa ser do tipo `soma` (o subtotal não recebe categoria). **(c) Árvore:** o pai é sempre sintético; a filha tem a mesma natureza do pai; filha ativa exige pai ativo; não se desativa categoria com filha ativa; sem ciclo (gatilhos com trava por empresa). O banco não limita os níveis: "até 3 níveis sugeridos" (§5.5) é sugestão. Centros de custo: sem ciclo, filho ativo exige pai ativo, não se desativa com filho ativo. **(d) Natureza da categoria × linha da DRE:** livre no MVP (só auditada); pendência P-31. **(e) Pessoas:** documento único por empresa, entre ativas e inativas (sem documento é livre); PF com CPF, PJ com CNPJ (padrão D24); toda pessoa é cliente, fornecedor ou os dois. Dados bancários e Pix num único JSON cifrado (`dados_bancarios_cifrados`, formato do `CifradorAesGcm`, AAD `pessoas.dados_bancarios:<organizacao_id>:<pessoa_id>`); a chave própria é definida na S3.4. `organizacao_espelho_id` fica para a S9.1. **(f) Nada é apagado:** sem DELETE nas 4 tabelas da empresa (só `ativo = false`). O modelo Zanart (`modelo_*`) é só da plataforma (admin e sistema), sem UPDATE: o PUT da S3.2 apaga e insere de novo. A empresa não lê o modelo. **(g) Linha da DRE desativada com categoria ativa:** a regra fica no service da S3.5 (recusa desativar linha com categoria ativa e recusa categoria ativa em linha inativa), não no banco. Pendência aberta: P-31. Detalhes: `docs/02` §4 | Decidido em 16/12/2026 |
| D44 | **Modelo Zanart do plano de contas (S3.2).** **(a) Conteúdo inicial provisório** (até a planilha Gbox, P-14), proposto pelo `finance-analyst`: **12 linhas da DRE** (§5.5, com as despesas operacionais em três linhas `soma`: pessoal, administrativas e comerciais; o resultado financeiro numa linha `misto`; `ordem` de 10 em 10) e **82 categorias** (20 sintéticas e 62 analíticas; código `N`, `N.NN` ou `N.NN.NN`). Raízes: 1 Receitas, 2 Deduções, 3 Custos, 4 Despesas operacionais, 5 Resultado financeiro, 6 Impostos sobre o lucro e 7 Movimentações patrimoniais. Juros, multa, desconto, tarifa e taxa de provedor ficam em `financeira` (RN-02, RN-21). Principal de empréstimo, transferências, aportes, distribuição, imobilizado, adiantamentos e intragrupo ficam em `patrimonial`. **(b) Chegada:** o conteúdo inicial chega a todos os ambientes por migration de dados (`modelo_plano_de_contas_inicial`); as trocas depois são só pelo PUT. Trocar o modelo não altera as empresas já criadas. **(c) Função da categoria:** coluna `funcao`, lista fechada de 11 (`juros_recebidos`, `multa_recebida`, `desconto_obtido`, `juros_pagos`, `multa_paga`, `desconto_concedido`, `taxa_provedor`, `emprestimo_intragrupo_concedido`, `emprestimo_intragrupo_tomado`, `juros_intragrupo_recebidos`, `juros_intragrupo_pagos`). Só em categoria analítica; única no modelo e por empresa. As de empréstimo intragrupo exigem natureza `patrimonial`; as demais, `financeira`. O sistema acha sozinho as categorias que usa nos lançamentos automáticos **pela função, não pelo código**. O modelo precisa ter as 11 funções e pelo menos uma linha `soma`. A aplicação já tem UPDATE em `categorias.funcao`; a reatribuição será uma ação auditada na S3.5, com `cadastros.gerenciar` e a regra de natureza. **(d) Troca (`PUT /plataforma/modelo-plano-de-contas`):** substitui o modelo inteiro (lista plana; pai e linha referenciados pelo código), sob trava exclusiva (`TRAVA_DO_MODELO`, a mesma que a cópia da S3.3 vai usar). Concorrência otimista pela `versao` (SHA-256 do conteúdo canônico) → 409 `estado_alterado`. Mesmo conteúdo → 200 sem gravar nem auditar. Regras entre itens → 422 `modelo_invalido` com `detalhes.problemas` (até 100). Limites: linhas de 1 a 30; categorias de 1 a 200; código com até 40 caracteres (`^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$`); nome de 1 a 100; `ordem` de 1 a 999; profundidade de até 98 níveis abaixo da raiz (teto do gatilho). Auditoria `plataforma.modelo_plano_de_contas.trocado`, com antes e depois completos. **(e) Lacunas aceitas** (provisório): Simples Nacional todo em Deduções; venda de imobilizado inteira em `patrimonial` (sem ganho ou perda); "Custos" mostra as compras pela competência (sem estoque); ajuste de saldo é patrimonial (perda real vai para a despesa); o intragrupo é eliminado pela marca da movimentação ou do título (`docs/02` §12.5), e as categorias 5.01.05 e 5.02.07 servem só à apresentação. Pendência relacionada: P-14. Detalhes: `docs/02` §4.2, §9, §13 e §17 | Decidido em 16/12/2026 |
| D45 | **Cópia do plano de contas para a empresa (S3.3).** **(a) Quando:** na mesma transação de `POST /plataforma/organizacoes` (a empresa nasce `ativa`) e de `aprovar` (`pendente` → `ativa`), depois do UPDATE do status. O auto-cadastro `pendente` ainda não tem plano. `reativar`, `suspender` e `rejeitar` não copiam. O seed local também copia, para cada empresa. **(b) Idempotente:** empresa que já tem qualquer linha da DRE ou categoria não recebe a cópia (nada é gravado nem auditado). **(c) Travas:** primeiro a da árvore da empresa (a mesma dos gatilhos), depois a compartilhada do modelo (`TRAVA_DO_MODELO`); a troca do modelo pega a exclusiva. A cópia lê o modelo num único SQL: a empresa recebe o modelo inteiro antigo ou o novo, nunca uma mistura. **(d) O que vai:** códigos, nomes, ordens, `tipo` e `sinal` das linhas; natureza, analítica, pai, linha da DRE e `funcao` das categorias. Ids novos, apontando só para a própria empresa; tudo ativo. **(e) Modelo vazio** (sem linhas ou sem categorias) → 422 `modelo_plano_de_contas_vazio` e nada é gravado: a empresa não nasce (criar) ou continua `pendente` (aprovar). **(f) Auditoria** `plano_de_contas.copiado` na empresa, com `depois` = `{ versaoDoModelo, totalLinhas, totalCategorias }`. **(g) Independência:** editar o plano da empresa não toca o modelo nem as outras empresas; trocar o modelo não altera as empresas existentes (D44 b). Testes: `src/modules/plano-de-contas/__tests__/copia-do-modelo.int.test.ts`, `copia-do-modelo-fluxos.int.test.ts` e `src/infra/db/seed/__tests__/executar-seed.int.test.ts` (critério "Núcleo (cadastros)" do §9). Detalhes: `docs/02` §5.8, §9, §13 e §17 | Decidido em 16/12/2026 |
| D46 | **Pessoas (S3.4).** **(a) Rotas** da empresa ativa (núcleo, sempre ativo): listar e obter com `cadastros.ver`; criar, alterar, desativar e ativar com `cadastros.gerenciar`. Pessoa de outra empresa → 404. **(b) Documento:** opcional; normalizado (sem máscara, letras do CNPJ alfanumérico em maiúsculas) e com o dígito verificador conferido. PF só com CPF, PJ só com CNPJ (400). Único por empresa entre ativas e inativas → 409 `pessoa_documento_existente`, sem `detalhes`; sem documento não conflita; outra empresa pode ter o mesmo. Trocar o tipo e o documento depois é permitido (os dois andam juntos no PATCH). **(c) Papel:** `ehCliente` e `ehFornecedor` andam juntos, com pelo menos um verdadeiro. **(d) Dados bancários e Pix:** uma conta e uma chave Pix por pessoa; o titular é a própria pessoa. Banco (código COMPE de 3 dígitos), agência, conta e tipo de conta (`corrente`, `poupanca`, `pagamento`) vêm todos ou nenhum; tipo e chave Pix também; pelo menos um dos dois grupos (para nenhum: `dadosBancarios: null`). A chave é conferida e normalizada pelo tipo: CPF e CNPJ como o documento, e-mail em minúsculas (até 77), telefone `+55` com DDD, aleatória como UUID em minúsculas. No PATCH, `dadosBancarios` ausente mantém, `null` limpa e o objeto substitui o gravado inteiro (sem mesclar). **(e) Sigilo:** gravados só cifrados (AES-256-GCM, chave `CADASTROS_CHAVE_CIFRA`, AAD por empresa e pessoa). Decifrados só no `GET /pessoas/:id` e só para quem tem `cadastros.gerenciar` (sem ela, `dadosBancarios: null` e `temDadosBancarios` diz se há). Nunca na listagem, nas respostas de escrita, na resposta guardada pela idempotência nem na auditoria. Dado que não decifra (chave perdida): o GET com `cadastros.gerenciar` responde 500; um PATCH com objeto novo regrava com a chave atual. **(f) Situação:** ativar e desativar são ações próprias, com a `versao` lida (409 `estado_alterado` se mudou; 409 `transicao_invalida` se já está no destino). Nada é apagado. Pessoa inativa pode ser editada. **(g) PATCH sem mudança real** (inclusive os mesmos dados bancários) devolve a pessoa sem gravar nem auditar (a `versao` não sobe). **(h) Observações:** texto de várias linhas, até 2.000 caracteres; `\r\n` vira `\n`. **(i) Auditoria** `pessoa.criar`, `pessoa.alterar`, `pessoa.desativar` e `pessoa.ativar`; dos dados bancários, só que existem ou que mudaram. Testes: `src/modules/pessoas/__tests__/pessoas.int.test.ts`, `pessoas-validacao.int.test.ts`, `pessoas-bordas.int.test.ts`, `src/domain/pessoas/__tests__/chave-pix.test.ts`, `src/modules/pessoas/__tests__/cofre-de-dados-bancarios.test.ts` e a matriz de acesso (`src/__tests__/acesso`). Detalhes: `docs/02` §4.2, §9, §13, §15.2 e §17 | Decidido em 16/12/2026 |
| D47 | **Plano de contas da empresa (S3.5).** **(a) Natureza × linha da DRE (fecha a P-31):** livre e auditada no MVP. A API não confere se a natureza da categoria combina com a linha (uma despesa pode apontar para a linha de receita); `categoria.criar` grava o retrato inteiro e `categoria.alterar` grava sempre o par `natureza` e `linhaDreId` quando um dos dois muda. **(b) Função da categoria:** muda só pela ação `atribuir-funcao`, que a leva da categoria que a tinha para a alvo na mesma transação (auditado `categoria.atribuir_funcao` na alvo e `categoria.retirar_funcao` na anterior). `funcao: null` é proibido: toda empresa mantém as 11 funções. Categoria com função não é desativada (422 `categoria_funcao_exige_ativa`), e a função não vai para categoria inativa, sintética (`categoria_funcao_em_sintetica`) ou de natureza diferente da que a função exige (`categoria_funcao_natureza_incompativel`); alvo que já tem outra função → 422 `categoria_com_outra_funcao`. A S4 acha a categoria pela função. **(c) Conferência:** toda escrita do plano (categorias e linhas da DRE) pega primeiro a trava única da árvore da empresa (a mesma dos gatilhos e da cópia do modelo), lê a árvore e as linhas e confere a categoria como ficará no domínio (16 regras, em ordem; a primeira recusa vira 422 com o código dela). Os gatilhos e CHECKs do banco ficam como rede de segurança: o `23514` não é traduzido (o adapter do Prisma não repassa o nome da constraint) e, se escapar, vira 500; os `23505` conhecidos (`categorias_codigo_uk`, `linhas_dre_codigo_uk`, `linhas_dre_ordem_uk`, `categorias_funcao_uk`) viram 409. **(d) Leitura e ordem:** `GET /categorias` devolve a árvore numa lista plana em pré-ordem, com `paiId` e `nivel` (raiz = 1), sem paginação. A ordem das linhas da DRE só muda por `POST /dre/estrutura/reordenar` (o PATCH não aceita `ordem`). Testes: `src/domain/plano-de-contas/__tests__/arvore-de-categorias.test.ts`, `conferencia-da-categoria.test.ts` e `src/modules/plano-de-contas/__tests__/categorias.int.test.ts`, `atribuir-funcao.int.test.ts`, `estrutura-dre.int.test.ts`, `plano-de-contas-bordas.int.test.ts`. Detalhes: `docs/02` §5.8, §9, §13 e §17 | Decidido em 16/12/2026 |
| D48 | **Contas financeiras (S3.6).** **(a) Rotas** da empresa ativa (núcleo, sem `exigirModulo`): listar e obter com `cadastros.ver`; criar, alterar, desativar e ativar com `cadastros.gerenciar`. Conta de outra empresa → 404. **(b) Saldo inicial** = o saldo na abertura do dia de corte (`dataSaldoInicial`); o saldo da conta = saldo inicial + movimentações efetivas com `data_efetiva >= data de corte`. Os dois são obrigatórios no POST. O saldo inicial aceita sinal nos 4 tipos (exceção da D22, `DinheiroComSinalSchema`); `-0.00` vira `0.00`. A data de corte é hoje ou passado no fuso da empresa (`organizacoes.fuso`); futura → 422 `data_saldo_inicial_futura` com `detalhes.hoje`. Editar o saldo inicial sem uso não exige justificativa; a auditoria leva sempre o par saldo inicial e data de corte, com o `saldoAtual`. **(c) Uso (RN-01):** saldo inicial, data de corte e tipo só mudam enquanto a conta não tem uso (movimentação a partir da S6; linha de extrato a partir da S7) → 422 `conta_em_uso`. Até a S6 a porta `VerificadorDeUsoDaConta` responde "sem uso" (`SemUsoAteOLivro`). **(d) Saldo atual** materializado já agora: nasce igual ao saldo inicial; ao trocar o saldo inicial, `saldo_atual = saldo_atual + (novo − saldo inicial antigo)`, num SQL só. `saldoInicial` e `saldoAtual` são visíveis com `cadastros.ver`; o `saldoAtual` nunca vem do cliente. **(e) Situação:** desativar só com `saldo_atual = 0` → 422 `conta_com_saldo` com `detalhes.saldoAtual`. Ativar é livre. Nada é apagado. Conta inativa pode ser editada. **(f) Dados bancários:** `bancoCodigo` (COMPE, 3 dígitos), `agencia` e `conta` vêm os três juntos ou nenhum; obrigatórios em `banco`, opcionais em `aplicacao` e `gateway`, proibidos em `caixa` (400). Mesmo formato das pessoas. No PATCH, `tipo` e o trio andam juntos (400). Não são cifrados (dados da própria empresa; o RLS isola). O código do banco se chama `bancoCodigo` (nunca `banco`, que o log mascara) e fica legível. **(g) Unicidade:** nome único na empresa, entre ativas e inativas, sem diferenciar maiúsculas (`citext`) → 409 `conta_nome_existente`. Trio único por empresa **e tipo** (uma aplicação pode usar a agência e a conta da conta corrente) → 409 `conta_bancaria_existente`; conta sem trio não conflita. Gateway sem limite de quantidade. **(h) Concorrência:** a situação muda por ações próprias com `versao` → 409 `estado_alterado` ou `transicao_invalida`. PATCH sem mudança não grava nem audita. **(i) Fluxo:** o saldo inicial entra no fluxo de caixa (S8/S10) como linha de abertura, nunca como entrada. Criar conta não gera movimentação, título nem lançamento na DRE. **(j) Menor privilégio:** INSERT e UPDATE de `pessoas` e `centros_custo` deixam de aceitar `app_admin()` (a leitura continua com admin, para suporte). `pessoas_dados_bancarios_ck` exige o formato exato do `CifradorAesGcm` em base64url. **(k) Agência e conta da própria empresa** são visíveis para quem tem `cadastros.ver` (dado da empresa, impresso em boleto e Pix), mas saem `[redigido]` em log e auditoria (`CAMPOS_SENSIVEIS`). **(l)** O 422 `conta_em_uso` traz `detalhes.campos` com os campos recusados (`tipo`, `saldoInicial`, `dataSaldoInicial`). Testes: `src/domain/contas-financeiras/__tests__/`, `src/modules/contas-financeiras/__tests__/` e `src/infra/db/__tests__/contas-financeiras.int.test.ts`. Detalhes: `docs/02` §4.2, §5.8, §9, §13 e §17 | Decidido em 16/12/2026 |
| D49 | **Centros de custo (S3.7).** **(a) Rotas** da empresa ativa (núcleo, sem `exigirModulo`): listar com `cadastros.ver`; criar, alterar, mover, desativar e ativar com `cadastros.gerenciar`. Centro de outra empresa → 404 na URL ou 422 `centro_custo_pai_inexistente` no corpo (`paiId`). **(b) Hierarquia simples:** qualquer centro pode ser pai (não há sintético e analítico, nem natureza). Sem ciclo (inclui ser pai de si) → 422 `centro_custo_ciclo`; filho ativo exige pai ativo (criar, mover, ativar) → 422 `centro_custo_pai_inativo`; não se desativa com filho ativo (D43 c) → 422 `centro_custo_com_filho_ativo` com `detalhes.filhosAtivos`. Profundidade recusada a partir de 99 níveis abaixo da raiz (a mesma salvaguarda das categorias, igual ao teto do gatilho) → 422 `centro_custo_profundidade_excedida`; "poucos níveis" é sugestão, não regra. **(c) Código e nome:** `codigo` único na empresa entre ativos e inativos (comparação exata, como no índice `centros_custo_codigo_uk`) → 409 `centro_custo_codigo_existente`; mesmo formato do código do plano de contas (até 40: letras, dígitos, `.`, `_`, `-`, começando por letra ou dígito). `nome` de 1 a 100, sem unicidade. **(d) Uso em rateio e aprovação** (S4/S5) não bloqueia desativar nesta tarefa: centro inativo não recebe rateio novo e desativar com rateio em aberto ficam para a S4. **(e) Concorrência:** toda escrita pega primeiro a trava única da árvore da empresa (a mesma chave do gatilho `centros_custo_conferir`), lê a árvore e confere o centro como ficará; UPDATE com `WHERE versao` → 409 `estado_alterado`; ativar o ativo ou desativar o inativo → 409 `transicao_invalida` (`maquina = 'centro_custo'`). PATCH ou mover sem mudança real → 200 sem gravar nem auditar. **(f) Leitura:** `GET /centros-custo` devolve uma lista plana em pré-ordem (raízes e irmãos por `codigo`, ordem binária), com `paiId` e `nivel` (raiz = 1), sem paginação; `?ativo=true\|false` filtra depois do cálculo do nível (com `ativo=false`, um filho pode aparecer sem o pai). Testes: `src/domain/arvore/__tests__/`, `src/domain/centros-de-custo/__tests__/` e `src/modules/centros-de-custo/__tests__/`. Detalhes: `docs/02` §9, §13 e §17 | Decidido em 16/12/2026 |
| D50 | **Domínio dos títulos (S4.1).** Só domínio puro em `src/domain/titulos/` (sem migration, sem rota); as rotas que usam estas peças entram a partir da S4.3. **(a) Parcelamento** (`Parcelamento`): de 1 a 360 parcelas; intervalo em `dias` (1 a 365, dias corridos) ou `meses` (1 a 12); a parcela k vence em 1ª + (k − 1) × intervalo, sempre contado a partir da 1ª. No mensal, o dia de referência é o da 1ª parcela, limitado ao último dia do mês (31/01 → 28/02 → 31/03 → 30/04; em ano bissexto, 29/02). Sem ajuste de fim de semana. Partes iguais pela D21 (10000 centavos em 3 = 3333 · 3333 · 3334). Total em centavos menor que a quantidade (alguma parcela daria 0) → recusa. Parcelas informadas uma a uma: cada uma > 0, numeradas pela ordem do vencimento, total = soma, dentro de `numeric(15,2)`. Recusa → 422 `parcelamento_invalido` com `detalhes.motivo`. **(b) Rateio** (`Rateio`): um modo por título. Por percentual (até 4 casas, D23): cada linha > 0 e ≤ 100, soma exata 100,0000%; as linhas 1 a n − 1 arredondam meio-para-par (RN-06) e a última leva o resto (100 centavos · 66,6667% / 33,3333% → 67 · 33). Por valor: cada linha > 0, soma igual ao total, sem percentual. Partes iguais por valor pela D21. De 1 a 100 linhas; o par categoria + centro de custo não se repete. Recusas (422): `rateio_nao_fecha` (soma diferente de 100% ou do total), `rateio_linha_sem_valor` (linha com valor ≤ 0, inclusive depois do arredondamento: R$ 0,01 em 50%/50%), `rateio_linha_repetida`. **(c) Encargos** (`RegraDeEncargos`): multa de 0 a 100%, uma vez, sobre o principal pago depois do vencimento; juros simples de 0 a 100% ao mês, pró-rata por dias corridos ÷ 30 desde o vencimento original, sobre o mesmo principal (nunca sobre a multa); cada componente arredonda meio-para-par **uma vez** (centavos × percentual × dias ÷ 30, com `Dinheiro.aplicarProRata`). Desconto só em valor fixo, menor que o valor da parcela, com `descontoAte` (inclusivo) ≤ vencimento; desconto sem data ou data sem desconto são recusados. Vencimento no sábado ou domingo: sem encargos até a segunda seguinte; pago depois, os dias contam desde o vencimento original. Feriados não entram (P-32). Sem teto legal. Regra vazia = tudo zero. Recusa → 422 `encargos_invalidos` com `detalhes.motivo`. **(c') Desconto e pagamento parcial:** o desconto só é sugerido para quem quita a parcela inteira de uma vez até `descontoAte`: data ≤ `descontoAte`, sem baixa anterior (`saldoAntes` = valor da parcela) e principal = `saldoAntes`; senão 0 (desconto em baixa parcial é ajuste manual auditado na S6, P-05). `calcular(parcela, { principal, data, saldoAntes })` confere a regra contra a parcela antes. Cada pagamento arredonda multa e juros por conta própria: dois pagamentos de 1500 centavos com 1% ao mês e 1 dia dão 0 + 0, e um de 3000 dá 1 (diferença de até 1 centavo por pagamento parcial). **(d) Linha digitável** (`LinhaDigitavel`): padrão FEBRABAN; o "componente leitor de boletos já existente" citado no §5.1 não foi encontrado, e a leitura foi escrita pelo padrão. Aceita 47 dígitos (bancário) ou 48 (arrecadação) depois de tirar espaços, pontos e hífens; a forma canônica é só dígitos. Bancário: moeda 9; campos 1 a 3 em módulo 10; DV geral em módulo 11 sobre o código de barras (pesos 2 a 9; 0, 10 e 11 viram 1); fator de vencimento `0000` → sem vencimento, `0001` a `0999` → recusa; o fator recomeça a cada 9000 dias desde 2000-07-03 (fator 1000 = 2000-07-03 e 2025-02-22) e vale o ciclo mais próximo de hoje, no fuso da empresa (empate → o anterior); valor 0 → sem valor. Arrecadação: 1º dígito 8; o 3º escolhe o DV (6 e 7 → módulo 10; 8 e 9 → módulo 11, resto 0 ou 1 → 0); 6 e 8 trazem o valor efetivo, 7 e 9 são referência (sem valor); sem banco e sem vencimento. O código de barras de 44 dígitos fica de fora (P-33). Recusa → 422 `linha_digitavel_invalida` com `detalhes.motivo` (a linha não volta no erro). **(e) Máquinas** (`docs/02` §8): título `aguardando_aprovacao`, `aberto`, `rejeitado`, `liquidado`, `cancelado` (só `cancelado` é final); o painel só `reenviar` (`titulos.editar`) e `cancelar` (`titulos.cancelar`, justificativa, guard `semBaixasGuard` → 422 `titulo_com_baixas`, RN-05); as demais ações são do sistema (aprovação na S5, baixas na S6). Parcela `aberta`, `parcial`, `liquidada`, `cancelada`, todas as ações do sistema; o destino da baixa ou do estorno vem de `situacaoApos` (principal baixado 0 → `aberta`, menor que o valor → `parcial`, igual → `liquidada`; RN-13). "Vencida" é calculada (`estaVencida`: `aberta` ou `parcial` com vencimento antes de hoje). Base: `DataDeNegocio` ganhou `somarDias` pelo dia juliano (sem laço), `somarMeses`, `diasAte` e `diaDaSemana`. Testes: `src/domain/titulos/__tests__/` e `src/domain/valores/__tests__/calendario-juliano.test.ts` e `dinheiro-pro-rata.test.ts`. Detalhes: `docs/02` §8 e §13; pendências: `docs/03` S4.1 | Decidido em 16/12/2026 |

---

## 3. Atores e papéis

As pessoas se ligam a empresas por **vínculo com papel**, como no ZGo. Quem precisa da visão consolidada tem também um **vínculo com o grupo econômico**. A permissão sempre considera o usuário, a empresa (ou o grupo) e o recurso, nunca só o nome do papel.

| Papel | Escopo | Resumo |
| --- | --- | --- |
| Admin da plataforma (Zanart) | Plataforma | Cadastra e aprova empresas e grupos, gerencia planos e assinaturas, vê auditoria. Acesso a dados financeiros de um cliente só em modo suporte, com motivo e auditoria |
| Admin da empresa | Empresa | Tudo da empresa: cadastros, equipe, regras de aprovação, contas, integrações |
| Financeiro | Empresa | Lança e baixa títulos, importa extratos, concilia, gera relatórios |
| Aprovador | Empresa | Aprova ou rejeita títulos dentro das alçadas em que está |
| Operador | Empresa | Lança títulos e anexos, sem baixar nem aprovar |
| Contador / Leitura | Empresa | Só leitura de relatórios, DRE e auditoria |
| Gestor do grupo | Grupo econômico | Vê os consolidados e o comparativo entre empresas; faz operações intragrupo se tiver a permissão nas duas empresas |

Os papéis são **pontos de partida**. A empresa ajusta com permissões extras e negadas por pessoa, como no ZGo (§5 de `02-documentacao-tecnica.md`).

---

## 4. Módulos

| # | Módulo | O que cobre | Disponibilidade |
| --- | --- | --- | --- |
| 1 | **Financeiro (núcleo)** | Cadastros compartilhados: empresas, pessoas (clientes e fornecedores), plano de contas, centros de custo, contas financeiras, anexos | Sempre ativo |
| 2 | Contas a pagar | Títulos a pagar, parcelas, rateio, agendamento, duplicidade, baixa | Sempre ativo |
| 3 | Contas a receber | Títulos a receber, parcelas, juros/multa/desconto, inadimplência, baixa | Sempre ativo |
| 4 | Bancário e conciliação | Saldos, transferências, importação OFX/CSV, conciliação | Por plano (P-01) |
| 5 | Fluxo de caixa | Realizado, previsto, projetado, comparativos | Por plano (P-01) |
| 6 | Controladoria e DRE | DRE individual e consolidada, drill-down | Por plano (P-01) |
| 7 | Grupos econômicos | Consolidação, intragrupo, comparativo entre empresas | Por plano (P-01) |
| 8 | Aprovações | Regras de alçada, central de aprovações | Por plano (P-01) |
| 9 | Relatórios | Relatórios e exportação Excel/CSV/PDF | Sempre ativo (o conteúdo segue os módulos ativos) |
| 10 | Auditoria | Histórico de auditoria consultável | Sempre ativo (a gravação nunca desliga) |
| 11 | Fiscal | Registro de NF emitida fora; emissão futura | Por plano (P-01) |
| 12 | Assinaturas e planos | Cobrança da Zanart às empresas | Só a plataforma |
| 13 | **Cobrança** *(adicionado, ver C-01)* | Boletos e Pix via `ProvedorDeCobranca` (Asaas) | Por plano (P-01) |

**Regra de disponibilidade:** um módulo desligado some do menu, suas rotas respondem `403 modulo_inativo` e suas permissões não entram no `Ator`. **Desligar um módulo nunca apaga dados**: eles voltam a aparecer quando o módulo for religado. A gravação de auditoria e o livro de movimentações funcionam sempre, independentemente do plano.

---

## 5. Funcionalidades do MVP

### 5.1 Contas a pagar
- Cadastro de despesas e obrigações, e de fornecedores.
- **Parcelamento**: N parcelas com valor e vencimento por parcela (com geração automática editável antes de salvar).
- **Pagamento parcial**: uma parcela pode receber várias baixas até ser liquidada.
- **Agendamento**: data programada de pagamento por parcela (diferente do vencimento), com a fila "A pagar hoje / nesta semana". No MVP, agendar **não executa** o pagamento; a baixa é registrada pelo usuário ou pela conciliação (ver P-02).
- **Recorrências** (§5.8).
- **Rateio** do título entre categorias e centros de custo, por percentual ou valor; a soma precisa fechar 100% / o valor total.
- **Anexos**: NF, boleto, comprovante e outros documentos (no título e na baixa).
- **Leitura de boleto**: colar a linha digitável preenche valor, vencimento e banco (padrão FEBRABAN, boleto bancário e de arrecadação; D50 d).
- Controle de vencimentos e atrasos ("vencido" é calculado, não é um estado gravado).
- Histórico completo de alterações (auditoria).
- **Aprovação por alçada** antes de permitir a baixa (§5.7).

### 5.2 Contas a receber
- Cadastro de receitas e recebíveis, e de clientes.
- Parcelamento e **recebimento parcial**.
- **Juros, multa e desconto**: regra padrão por título (multa %, juros % ao mês, desconto até a data X). Na baixa, o sistema sugere os valores e o usuário confirma ou ajusta (ver P-05).
- Registro de **recebimento manual** (dinheiro, Pix, transferência, cheque).
- Associação de documentos e comprovantes, incluindo o **registro da NF emitida fora** (D9).
- **Inadimplência**: valores vencidos e não recebidos, por cliente e por faixa de atraso (1–30, 31–60, 61–90, 90+ dias).
- Histórico de recebimentos por título e por cliente.

### 5.3 Gestão bancária e conciliação
- Várias **contas financeiras** por empresa, de quatro tipos: conta bancária, caixa interno (dinheiro em espécie), conta de gateway (ex.: saldo no Asaas) e aplicação.
- **Saldo inicial** com data de corte por conta; o saldo é calculado a partir do livro de movimentações.
- **Transferência entre contas da mesma empresa**: sai de uma conta e entra na outra, como par vinculado. Não é receita nem despesa.
- Histórico de movimentações por conta, com saldo dia a dia.
- **Importação OFX/CSV** em duas fases: o arquivo é lido e **pré-visualizado**; só depois da confirmação do usuário as linhas entram no extrato.
  - Na pré-visualização: linhas novas, linhas já importadas (mesmo FITID ou mesma impressão digital) e **possíveis duplicadas** (mesma data, valor e descrição dentro do próprio arquivo), para o usuário decidir.
  - CSV com mapeamento de colunas salvo por conta (o mapeamento do Sicoob e de outros bancos fica pronto como modelo).
- **Conciliação**:
  - Manual: ligar uma linha do extrato a uma ou mais movimentações (ou várias linhas a uma movimentação).
  - **Sugestões** por valor exato, data (±3 dias, configurável) e semelhança da descrição com o nome ou documento da pessoa, com uma nota de confiança.
  - Criar a movimentação a partir da linha do extrato (ex.: tarifa bancária), já classificada.
  - Situação visível: conciliada, não conciliada, parcialmente conciliada.
  - **Desconciliar** exige justificativa e fica auditado.
- Caixa interno não tem extrato: o saldo é só o do livro.

### 5.4 Fluxo de caixa
- **Realizado:** saldo inicial, entradas realizadas, saídas realizadas e saldo atual, **só com movimentações efetivas** (RN-03).
- **Previsto:** entradas e saídas previstas (parcelas em aberto, pela data programada ou, sem ela, pelo vencimento) e saldo projetado.
- Projeções de 7, 15, 30 e 90 dias.
- Visão diária, semanal e mensal.
- Filtros por empresa, grupo econômico, conta e período.
- **Previsto × realizado** por período e por categoria.
- Parcelas vencidas e não pagas aparecem numa linha própria, **"Vencidos em aberto"**, fora do saldo projetado por padrão, com opção de incluir (ver P-06).
- Transferências entre contas da mesma empresa aparecem por conta, mas **somam zero** na visão da empresa.

### 5.5 Plano de contas e DRE
- **Plano de contas padrão Zanart** (modelo global), copiado para cada empresa nova e editável por ela.
- Categorias em **hierarquia** (até 3 níveis sugeridos), com natureza: receita, custo, despesa, resultado financeiro, impostos sobre receita, ou **não operacional / patrimonial** (fora da DRE: transferências, empréstimos, aportes, aplicações).
- **Cada categoria analítica aponta para uma linha da DRE.** As categorias patrimoniais não apontam para nenhuma.
- Estrutura padrão da DRE gerencial:
  ```
  Receita bruta
  (−) Deduções e impostos sobre a receita
  = Receita líquida
  (−) Custos (CMV / CSP)
  = Lucro bruto
  (−) Despesas operacionais (administrativas, comerciais, com pessoal)
  = Resultado operacional (EBITDA gerencial)
  (+/−) Resultado financeiro (juros, tarifas, rendimentos)
  (−) Impostos sobre o lucro
  = Resultado líquido
  ```
- DRE **individual** por empresa e **consolidada** por grupo econômico.
- Filtros por competência (mês/ano) e período; colunas mês a mês e acumulado.
- **Drill-down**: clicar numa linha da DRE abre os títulos e rateios que a compõem.
- A DRE usa **competência** (RN-02).

### 5.6 Grupos econômicos
- Um proprietário administra vários CNPJs; **cada empresa mantém seus dados e saldos separados**.
- Visão consolidada: DRE, fluxo de caixa e saldos do grupo, com **comparativo entre empresas** (lado a lado).
- **Transferência entre empresas** e **empréstimo entre empresas**, sempre com lançamentos espelhados nas duas empresas, contraparte identificada e vínculo entre os dois lados (RN-14).
- **Eliminação** das operações intragrupo na consolidação (RN-15).
- Nunca mistura saldos individuais: o consolidado é calculado, não é uma "conta do grupo".

### 5.7 Central de aprovações
- **Regras configuráveis** por empresa, combinando: faixa de valor, categoria, centro de custo e tipo de título.
- **Múltiplas alçadas**: uma regra pode ter vários níveis em sequência (ex.: gerente e depois diretor), cada nível com seus aprovadores (pessoas ou um papel) e quantidade mínima de aprovações.
- Central com as solicitações pendentes do usuário, filtros e ação em lote (aprovar vários).
- Histórico de aprovações e rejeições: quem, quando, nível e **justificativa obrigatória na rejeição**.
- **Notificações** de pendência no painel e por e-mail (resumo diário configurável).
- **Quem criou não aprova** o próprio título, em nenhum nível (RN-08).

### 5.8 Recorrências
- Frequência semanal, mensal, anual ou **intervalo personalizado** (a cada N dias / semanas / meses).
- Data inicial, data final **ou** quantidade de ocorrências.
- **Pausar, retomar e cancelar**.
- **Alteração de valor com vigência**: a mudança vale a partir de uma data; o histórico de valores fica guardado.
- Geração antecipada configurável (ex.: gerar o título 30 dias antes do vencimento).
- A geração **nunca aprova nem paga**: o título gerado segue as regras de aprovação da empresa (RN-11).

### 5.9 Dashboard financeiro
- Saldo disponível (soma das contas), total a pagar, total a receber, vencidos (a pagar e a receber).
- Receita, despesa e resultado operacional do período (competência).
- Fluxo de caixa projetado (gráfico).
- Receitas × despesas mês a mês e evolução financeira.
- Filtros por empresa, grupo e período.
- **Todo indicador é clicável** e abre a lista dos lançamentos que o compõem (com os mesmos filtros).

### 5.10 Auditoria e integridade
Registrado para **toda** operação financeira: quem criou, editou, aprovou, rejeitou, pagou, recebeu, conciliou, desconciliou e estornou; data e hora; valores **antes e depois**; justificativa das operações críticas (RN-17). A auditoria é consultável por entidade (aba "Histórico" em cada tela de detalhe) e no relatório geral.

### 5.11 Relatórios
Contas a pagar · Contas a receber · Inadimplência · Fluxo de caixa · DRE individual · DRE consolidada · Despesas por categoria · Despesas por fornecedor · Receitas por cliente · Movimentações bancárias · Conciliações pendentes · Histórico de auditoria.

Todos filtráveis e **exportáveis em Excel (.xlsx), CSV e PDF**. Exportações grandes rodam em segundo plano, e o arquivo fica disponível na central de exportações e é avisado por notificação.

### 5.12 Cobrança (Asaas)
- Gerar boleto/Pix para uma parcela a receber pelo provedor escolhido pela empresa.
- Acompanhar a situação da cobrança; a **baixa automática** acontece quando o provedor confirma o pagamento (webhook + conferência diária).
- A taxa do provedor vira **lançamento de despesa financeira** automaticamente, e o valor líquido entra na conta do gateway (RN-21).
- Em que etapa do MVP isso entra: ver P-03.

### 5.13 Fiscal (MVP)
- Registrar a nota emitida fora: número, data de emissão, código de verificação, link, PDF e XML, ligada a um título a receber (ou a pagar, como nota de entrada).
- A interface `ProvedorFiscal` fica definida, sem implementação no MVP.

### 5.14 Assinaturas e planos (plataforma)
- Planos com os módulos incluídos e o preço mensal.
- Assinatura **por empresa ou por grupo** (D16), com fatura mensal gerada pela plataforma para quem assina (a empresa ou o grupo).
- Módulos de uma empresa = os do plano que a cobre: a assinatura do grupo, se a empresa estiver num grupo com assinatura vigente; senão, a assinatura dela (RN-23).
- O módulo Grupos econômicos só faz sentido para grupo; a visão consolidada usa os módulos da assinatura do grupo (ver P-16).
- Auto-cadastro: a empresa se cadastra, fica `pendente`, e a Zanart aprova ou rejeita.

---

## 6. Regras de negócio

> Código estável `RN-xx`, citado nos testes. Uma regra muda só com nova versão deste documento.

**Núcleo financeiro**
- **RN-01 — Título ≠ movimentação.** Título e parcela registram a obrigação. A movimentação registra o dinheiro efetivo numa conta. Saldo de conta só muda por movimentação.
- **RN-02 — Competência na DRE.** A DRE soma os títulos (e rateios) pela **competência**, independentemente de estarem pagos. Juros, multas, descontos e tarifas da baixa entram na DRE pela data da baixa, nas categorias financeiras.
- **RN-03 — Caixa no fluxo.** O fluxo de caixa realizado e os saldos usam só movimentações efetivas, pela data efetiva. Título pendente nunca é dinheiro disponível.
- **RN-04 — Livro imutável.** Uma movimentação efetivada nunca é editada nem apagada. Correção = estorno (movimentação inversa ligada à original) seguido, se for o caso, de uma nova movimentação correta.
- **RN-05 — Sem exclusão física.** Títulos, parcelas, movimentações, conciliações, aprovações e auditoria nunca são apagados. Título sem baixa pode ser **cancelado** (com motivo); título com baixa precisa ter as baixas estornadas antes.
- **RN-06 — Valores.** Dinheiro em decimal (nunca ponto flutuante), duas casas, arredondamento bancário só onde houver divisão (rateio, parcelamento), com a diferença de centavos na última parcela/linha. Detalhes da divisão, da entrada e do percentual em D21–D23.

**Duplicidade**
- **RN-07a — Linha digitável.** Não pode existir dois títulos **não cancelados** com a mesma linha digitável na mesma empresa. O banco de dados bloqueia (índice único parcial).
- **RN-07b — Fornecedor + valor + vencimento.** Se já existir parcela não cancelada do mesmo fornecedor, mesmo valor e mesmo vencimento, o sistema recusa com `possivel_duplicidade` e mostra a(s) existente(s). Para seguir, o usuário confirma e escreve uma justificativa (mínimo de 10 caracteres). A confirmação **sempre** grava auditoria; não existe caminho que pule o registro.
- **RN-07c — Extrato.** Linha de extrato com o mesmo FITID (OFX) ou a mesma impressão digital (CSV: conta + data + valor + descrição normalizada + documento) de uma linha já importada é ignorada na importação e listada na pré-visualização.

**Aprovação**
- **RN-08 — Segregação.** Quem criou o título não pode aprovar em nenhum nível. A mesma pessoa não aprova dois níveis do mesmo título.
- **RN-09 — Alçada.** Título a pagar que se encaixa numa regra nasce `aguardando_aprovacao` e não aceita baixa até ser aprovado em todos os níveis. Sem regra que se aplique, ele nasce `aberto`.
- **RN-10 — Alteração depois de aprovado.** Mudar valor, vencimento, fornecedor, categoria/rateio ou conta de um título aprovado **volta o título para aprovação** (proposta, ver P-07).
- **RN-11 — Recorrência e aprovação.** Título gerado por recorrência passa pelas mesmas regras de aprovação de um título manual. A recorrência nunca baixa nada.
- **RN-12 — Rejeição.** Rejeitar exige justificativa. O título rejeitado pode ser corrigido e reenviado (nova solicitação) ou cancelado.

**Baixas**
- **RN-13 — Baixa parcial.** A soma das baixas (principal) de uma parcela não passa do valor da parcela. Juros e multa somam ao valor pago; desconto abate. A parcela fica `liquidada` quando o principal baixado chega ao valor dela.

**Grupo econômico**
- **RN-14 — Intragrupo espelhado.** Transferência entre empresas gera saída na conta da origem e entrada na conta do destino, na mesma transação, ligadas por um par e com a contraparte identificada. Empréstimo entre empresas gera, além das movimentações, um **título a receber** na credora e um **título a pagar** na devedora, ligados entre si, para controlar o saldo devedor.
- **RN-15 — Eliminação.** Na consolidação, movimentações e títulos marcados como intragrupo (contraparte = empresa do mesmo grupo) são eliminados: o fluxo consolidado não conta a transferência como entrada nem saída do grupo, e a DRE consolidada elimina receitas/despesas intragrupo (ex.: juros de mútuo, serviço prestado entre as empresas). Transferências e empréstimos já ficam fora da DRE individual por serem patrimoniais (C-02).
- **RN-16 — Acesso consolidado.** Só vê o consolidado quem tem vínculo ativo com o grupo **e** a permissão `grupo.consolidado.ver`. Uma operação intragrupo exige permissão nas **duas** empresas. Nunca há acesso cruzado sem autorização explícita.

**Auditoria**
- **RN-17 — Operações críticas** exigem justificativa: rejeitar, estornar, cancelar título com valor, desconciliar, confirmar possível duplicidade, editar título aprovado, ajuste manual de saldo, acesso de suporte da plataforma. A justificativa tem **no mínimo 10 e no máximo 500 caracteres**, contados depois de aparar os espaços (D20): ausente ou curta recusa com 422 `justificativa_obrigatoria`; acima de 500 recusa com 400 `validacao`.
- **RN-18 — Auditoria na mesma transação.** Se a ação desfaz, o registro também desfaz. Se a ação confirma, o registro existe.

**Conciliação**
- **RN-19 — Conciliação não cria nem apaga dinheiro.** Conciliar liga extrato e livro. Desconciliar só desliga (com justificativa). Se a movimentação foi criada a partir da linha do extrato, ela continua existindo; para desfazê-la, é preciso estorná-la (RN-04).
- **RN-20 — Diferença de conciliação.** Só concilia quando a soma bate exatamente. Diferença (ex.: tarifa) vira uma nova movimentação classificada antes de conciliar.

**Cobrança**
- **RN-21 — Taxa do provedor.** O pagamento confirmado pelo provedor gera: recebimento do valor bruto na conta do gateway, baixa da parcela e uma saída da taxa como despesa financeira, na mesma transação.
- **RN-22 — Idempotência.** O mesmo evento do provedor ou a mesma importação nunca gera duas baixas ou duas linhas.

**Assinatura**
- **RN-23 — Cobertura.** Uma empresa é coberta por exatamente uma assinatura vigente: a do grupo (se estiver num grupo com assinatura vigente) ou a própria. Nunca as duas ao mesmo tempo, para não haver cobrança dupla. Os módulos ativos da empresa são os do plano dessa assinatura.

---

## 7. Conflitos identificados no escopo e como ficaram

| # | Conflito | Encaminhamento |
| --- | --- | --- |
| C-01 | A lista de módulos (§5 do escopo) não tem **Cobrança**, mas o escopo mantém `ProvedorDeCobranca`, Asaas e o controle de disponibilidade "fiscal, cobrança e demais" | Cobrança entrou como **módulo 13**. Confirmar (P-03 define a etapa) |
| C-02 | "Eliminar transferências e empréstimos da **DRE** consolidada": transferências e o principal de empréstimos **nunca entram na DRE** (são patrimoniais), nem na individual | A eliminação vale no **fluxo de caixa consolidado** (transferências e empréstimos) e na **DRE consolidada** só para receitas/despesas intragrupo (juros de mútuo, serviços entre as empresas). Ver RN-15 |
| C-03 | "Agendamento de pagamentos" pode ser lido como execução automática, mas não há `ProvedorDePagamento` implementado no MVP | No MVP, agendar = data programada + fila + lembrete. A execução fica para quando houver provedor (P-02) |
| C-04 | "Fechamento de mês" não foi escolhido para o MVP, mas a DRE e as aprovações dependem de passado estável | Sem fechamento, uma edição retroativa muda a DRE de meses anteriores. Ela é permitida, mas sempre auditada. Recomendo o fechamento logo após o MVP (P-08) |
| C-05 | "Pagamentos parciais" + "aprovação por valor": um pagamento com juros pode passar do valor aprovado | Proposta: baixa acima do aprovado além de uma tolerância exige nova aprovação (P-09) |
| C-06 | "Módulo Financeiro (1)" no escopo não tem conteúdo próprio | Interpretado como o **núcleo de cadastros**, sempre ativo (§4) |
| C-07 | "Aprovação por empresa" e regras por categoria/centro de custo podem se sobrepor | Proposta: vale a regra mais restritiva (com mais níveis); em empate, a de prioridade maior definida pelo admin (P-10) |
| C-08 | A assinatura é "por empresa", mas o grupo consolida várias empresas | **Resolvido (D16):** assinatura por empresa ou por grupo. Fica a regra de convivência das duas (RN-23, P-16) |

---

## 8. Pendências (decisão do negócio)

> Cada uma traz a proposta usada no desenho técnico. Até aprovação, a proposta fica isolada e é fácil de trocar.

| # | Pendência | Proposta |
| --- | --- | --- |
| P-01 | Quais módulos entram em cada plano e o preço | Plano **Essencial** (núcleo, pagar, receber, relatórios, auditoria); **Gestão** (+ bancário/conciliação, fluxo, DRE, aprovações, fiscal); **Grupo** (+ grupos econômicos, cobrança). **Adiada no portão S2 (16/12/2026):** a divisão de módulos acima está em uso como provisória (seed da S2.3); o preço (hoje `0.00`) é decidido até a S13 |
| P-02 | Execução de pagamentos (`ProvedorDePagamento`): qual provedor e quando | Fora do MVP; a interface fica definida e sem implementação |
| P-03 | Cobrança Asaas: última etapa do MVP ou primeira pós-MVP? | Última etapa do MVP (E10), se o primeiro cliente emitir boletos |
| ~~P-04~~ | ~~Assinatura por empresa ou por grupo~~ | **Decidido em 11/12/2026: os dois (D16)** |
| P-05 | Juros e multa a receber: cálculo automático na baixa ou só sugestão? | Sugestão automática editável pelo usuário (com auditoria do ajuste) |
| P-06 | Vencidos em aberto no saldo projetado | Fora por padrão, com opção de incluir |
| P-07 | Quais campos editados num título aprovado voltam para aprovação | Valor, vencimento, fornecedor, categoria/rateio, centro de custo e conta. Descrição e anexos não |
| P-08 | Fechamento de período | Logo após o MVP: mês fechado bloqueia lançamento com competência ou data efetiva naquele mês; reabrir exige permissão e justificativa. Com o fechamento, a troca de fuso da empresa (D30) passa a exigir permissão e justificativa no padrão D20 |
| P-09 | Tolerância de baixa acima do valor aprovado | Até 10% ou R$ 500 (o menor) sem nova aprovação; acima disso, nova solicitação |
| P-10 | Sobreposição de regras de aprovação | A mais restritiva vale; em empate, a de maior prioridade |
| P-11 | Inadimplência: a partir de quantos dias? | 1 dia após o vencimento, com faixas de 30/60/90 |
| ~~P-12~~ | ~~Uma empresa pode estar em mais de um grupo?~~ | **Decidido em 11/12/2026: não (D17)** |
| ~~P-13~~ | ~~Moeda~~ | **Decidido em 11/12/2026: só BRL (D18)** |
| ~~P-16~~ | ~~Empresa que entra num grupo com assinatura já tendo assinatura própria; consolidado de grupo sem assinatura de grupo~~ | **Resolvida pela D39 (S2.6) em 15/12/2026** |
| P-14 | Planilha Gbox do primeiro cliente | Necessária para validar o plano de contas padrão e o importador histórico. **Nota (16/12/2026):** modelo provisório aplicado (D44); quando a planilha chegar, o conteúdo é trocado pelo `PUT /plataforma/modelo-plano-de-contas` |
| P-15 | Retenção e LGPD dos dados de pessoas (clientes/fornecedores PF) | Dados de PF mantidos enquanto houver título; anonimização sob pedido, preservando os valores |
| P-18 | Região dos dados (LGPD): o Render não tem região no Brasil (o `render.yaml` usa `virginia`, EUA) e o Vercel Blob (arquivos) também fica fora do país; guardar ali dados de clientes, fornecedores e usuários é transferência internacional (LGPD art. 33) | Duas saídas: **(a)** aceitar e registrar a base legal do art. 33 e as cláusulas de proteção de dados do Render e do Vercel (contrato e política de privacidade do ZFlow); **(b)** trocar por provedor com região no Brasil (banco, Key Value, API, worker e arquivos). Sem proposta fechada: **decisão sua antes do P20 (S13.4, primeiro deploy)** |
| ~~P-19~~ | ~~2FA (TOTP) obrigatório para o admin da plataforma (`docs/02` §6 e §15) não tem tarefa no plano~~ | ~~Entrar na S2, junto da plataforma (S2.4), antes de qualquer rota `admin_plataforma`~~ **Resolvida pela D36 (S2.4a) em 15/12/2026** |
| ~~P-20~~ | ~~Bloqueio de conta usado como ataque (DoS): quem conhece um e-mail erra a senha 5 vezes a cada 15 min e mantém a conta travada (o bloqueio da S1.3 vale também para a senha certa; `docs/02` §6)~~ | **Decidido em 13/12/2026: (b) aviso por e-mail no bloqueio + (c) a redefinição destrava a conta (D28)** |
| P-21 | Domínio do painel e da API e IP real atrás do proxy, antes do deploy. Os cookies usam `SameSite=Lax`: painel e API precisam estar no **mesmo site registrável** (ex.: dois subdomínios de `zanart.com.br`); dois subdomínios de `onrender.com` não funcionam (é sufixo público, contam como sites diferentes). O rate limit por IP depende de `PROXIES_CONFIAVEIS` (`trust proxy`) igual ao número de proxies do Render | Usar os subdomínios de `zanart.com.br` já previstos no `docs/03` (pendências por sprint) e confirmar o número de proxies do Render no primeiro deploy. **Antes do deploy (S13)** |
| P-22 | Cancelar um convite pendente: hoje a empresa só reenvia (S1.7, D32). O trigger de `organizacao_usuarios` não deixa ninguém além do próprio convidado tirar o vínculo de `convidado` | Mudar a trigger para a empresa poder encerrar o convite, ou criar uma ação própria de cancelamento (com auditoria). Sem proposta fechada |
| P-23 | O nome global da conta criada pelo convite é o que a empresa que convida digitou (S1.7) | O convidado confirma ou edita o nome no aceite do convite. Sem proposta fechada |
| P-24 | Expirar auto-cadastro não confirmado (reserva de CNPJ): o cadastro `pendente` que nunca confirmou o e-mail segura o documento para sempre (S2.5, D38 i) | Job que rejeita o cadastro não confirmado depois de 48 h (o prazo do link), junto com o agendamento da limpeza (§10 do `docs/02`) |
| P-25 | Texto e versão dos termos de uso: o auto-cadastro grava na auditoria uma versão provisória (`TERMOS_VERSAO`, S2.5, D38 g) | O usuário define o texto e a versão antes do lançamento |
| P-26 | Cancelar assinatura agendada: hoje não há como desfazer uma assinatura que ainda não começou (o encerramento recusa `ate` antes do início com 422 `encerramento_invalido`; S2.6, D39 b) | Estado `cancelada` na assinatura, sem DELETE (nada é apagado). Por ora, trocar as condições pela mesma data (novo POST com o mesmo `vigenteDe`) |
| P-27 | Cobrança do mês de entrada no grupo (S13): até o fim do mês, a empresa que entrou num grupo com assinatura ainda tem a própria vigente e já é coberta pela do grupo (D39 d) | A fatura do grupo ignora o membro que tem assinatura própria vigente no mês |
| P-28 | Arquivos pendentes órfãos (S2.7, D40): cada pedido de envio cria um registro pendente, e quem nunca confirma deixa o registro e, às vezes, o objeto no storage | Teto de pendentes por empresa e job que remove o blob dos pendentes com mais de 1 h (a linha fica, sem DELETE). Entra junto com o agendamento da limpeza (S13). Os números (teto e prazo) ficam para você decidir |
| P-29 | Outbox sem erro permanente (S2.8, D41): um payload inválido de `notificacao.criar` (ou com empresa divergente) gasta as 10 tentativas do outbox antes de sair da fila; e a busca da deduplicação de notificações (`dados.deduplicacao`, por empresa e tipo) não tem índice, o que pesa quando a S5 passar a publicar em escala | Classificar o erro permanente no despachante do outbox (desiste na primeira falha, guardando o `ultimo_erro`) e criar o índice da deduplicação, junto com a S5 |
| P-30 | Auditoria (S2.9, D42): faltam índices para os filtros `usuarioId`, `acao`, `acessoExcepcional` e período de `GET /plataforma/auditoria`; e o `userAgent`/`operador` gravados em `depois` de `cadastro.criado` e do reset de 2FA aparecem na consulta (o DTO tira só a coluna `user_agent`) | Tratar na S11.5, junto com a consulta de auditoria da empresa |
| ~~P-31~~ | ~~Coerência natureza da categoria × linha da DRE (S3.1, D43 d): hoje uma categoria de despesa pode apontar para a linha de receita; o banco não confere~~ | **Resolvida pela D47 (S3.5) em 16/12/2026: livre e auditada no MVP** |
| P-32 | Feriados nos encargos (S4.1, D50 c): vencimento em sábado ou domingo fica sem encargos até a segunda seguinte, mas o feriado não entra (não há calendário de feriados); boleto que vence num feriado e é pago no dia útil seguinte recebe multa e juros | Calendário de feriados nacionais (e, se a empresa quiser, os municipais da praça), consultado pela `RegraDeEncargos` como "próximo dia útil". Decidir até a S6 (quando os encargos passam a ser sugeridos na baixa) |
| P-33 | Código de barras de 44 dígitos na leitura do boleto (S4.1, D50 d): hoje só a linha digitável (47 ou 48 dígitos) é lida; o código de barras (leitor óptico ou o número impresso sob as barras) é recusado com `linha_digitavel_invalida` | Aceitar os 44 dígitos e convertê-los para a linha digitável (mesmos DVs). Decidir na S4.3 (rota de leitura) ou depois |

---

## 9. Critérios de aceite por módulo

> Cada critério vira pelo menos um teste automatizado (unidade ou integração).

**Núcleo (cadastros)**
- [ ] Empresa nova nasce com o plano de contas padrão e a estrutura da DRE copiados; editar o da empresa não altera o modelo nem as outras empresas.
- [ ] Categoria analítica sem linha da DRE é recusada, exceto se for patrimonial.
- [ ] Pessoa pode ser cliente e fornecedor ao mesmo tempo; CPF/CNPJ único por empresa.
- [ ] Usuário da empresa A não lê nem grava nada da empresa B (teste de RLS com o client da aplicação).

**Contas a pagar**
- [ ] Parcelamento em N vezes fecha o total, com a diferença de centavos na última parcela.
- [ ] Rateio que não fecha 100% (ou o valor total) é recusado.
- [ ] Segunda parcela não cancelada com a mesma linha digitável é recusada pelo banco (RN-07a).
- [ ] Mesmo fornecedor + valor + vencimento devolve `possivel_duplicidade`; com confirmação e justificativa, salva e grava auditoria (RN-07b).
- [ ] Título em `aguardando_aprovacao` recusa baixa (`422 aprovacao_pendente`).
- [ ] Baixa parcial atualiza o saldo da parcela; a soma do principal nunca passa do valor.
- [ ] Título com baixa não pode ser cancelado sem estornar as baixas.

**Contas a receber**
- [ ] Recebimento com juros e multa gera movimentação no valor total e lançamentos de receita financeira separados.
- [ ] Relatório de inadimplência mostra só parcelas vencidas e em aberto, por faixa de atraso.
- [ ] Nota fiscal registrada fica ligada ao título, com PDF/XML acessíveis só por URL assinada.

**Bancário e conciliação**
- [ ] Saldo da conta = saldo inicial + soma das movimentações efetivas desde a data de corte.
- [ ] Transferência entre contas gera par de movimentações na mesma transação e soma zero na empresa.
- [ ] Importação mostra a pré-visualização; nada entra no extrato sem confirmação.
- [ ] Reimportar o mesmo OFX não cria linha nova (FITID).
- [ ] Sugestão de conciliação encontra o título pelo valor e data ±3 dias.
- [ ] Desconciliar sem justificativa é recusado; com justificativa, grava auditoria e a linha volta a "não conciliada".

**Fluxo de caixa**
- [ ] Título pendente nunca entra no saldo realizado.
- [ ] Projeção de 30 dias = saldo atual + previstos dos próximos 30 dias (vencidos fora por padrão).
- [ ] Visão diária, semanal e mensal fecham com o mesmo total do período.
- [ ] Previsto × realizado por categoria bate com a soma das parcelas e das movimentações.

**Controladoria e DRE**
- [ ] Título de competência março pago em abril aparece na DRE de março e no fluxo de abril.
- [ ] Categorias patrimoniais não aparecem na DRE.
- [ ] Drill-down de uma linha lista exatamente os rateios que somam o valor da linha.
- [ ] DRE consolidada = soma das DREs individuais − receitas/despesas intragrupo.

**Grupos econômicos**
- [ ] Transferência intragrupo cria saída na origem e entrada no destino, ligadas, na mesma transação; se uma falhar, nenhuma existe.
- [ ] Empréstimo intragrupo cria os títulos espelhados (receber na credora, pagar na devedora).
- [ ] Fluxo consolidado não mostra a transferência intragrupo como entrada ou saída do grupo.
- [ ] Usuário sem vínculo com o grupo recebe 404 no consolidado; usuário sem permissão numa das empresas não faz operação intragrupo.

**Aprovações**
- [ ] O criador não consegue aprovar o próprio título (`403 aprovador_e_criador`).
- [ ] Regra com dois níveis exige os dois, na ordem.
- [ ] Rejeitar sem justificativa é recusado.
- [ ] Editar campo sensível de título aprovado (P-07) volta para aprovação.
- [ ] Pendência gera notificação no painel para os aprovadores do nível.

**Recorrências**
- [ ] Recorrência mensal de 12 ocorrências gera exatamente 12 títulos, sem duplicar se o job rodar duas vezes.
- [ ] Recorrência pausada não gera; retomada não gera retroativos (gera a partir da próxima data).
- [ ] Mudança de valor com vigência só afeta os títulos gerados depois.
- [ ] Título gerado respeita a regra de aprovação.

**Dashboard e relatórios**
- [ ] Cada indicador abre a lista que soma exatamente o valor mostrado.
- [ ] Exportação Excel/CSV/PDF tem os mesmos totais da tela.
- [ ] Exportação grande roda em segundo plano e avisa quando terminar.

**Auditoria**
- [ ] Toda ação listada em §5.10 grava `antes`/`depois`, usuário, data, IP e `requestId`.
- [ ] O banco recusa UPDATE e DELETE em `auditoria_logs` e em `movimentacoes`.

**Cobrança** (se P-03 confirmar no MVP)
- [ ] Webhook repetido não gera segunda baixa.
- [ ] Pagamento confirmado gera recebimento bruto, taxa como despesa financeira e baixa da parcela.
- [ ] Webhook perdido é recuperado pela conferência diária.

**Assinaturas e planos**
- [ ] Módulo fora do plano responde `403 modulo_inativo` e some do menu; os dados continuam lá ao religar.
- [ ] Empresa de auto-cadastro fica `pendente` até a aprovação da Zanart.
- [ ] Empresa num grupo com assinatura vigente usa os módulos do plano do grupo; fora do grupo, os da assinatura própria (RN-23).
- [ ] O banco recusa duas assinaturas vigentes cobrindo a mesma empresa no mesmo período.

---

## 10. Fora do escopo do MVP

- Execução de pagamentos por provedor (P-02).
- Emissão de nota fiscal (D9).
- Open Finance (extrato automático).
- Fechamento de período (P-08), orçamento e metas.
- CNAB remessa/retorno.
- Múltiplas moedas (P-13).
- Contabilidade (partidas dobradas, SPED). O plano de contas é **gerencial**.
- App mobile.
