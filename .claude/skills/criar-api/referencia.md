# Esqueletos de referência (zflow-api)

Adaptados do ZGo (`C:\ProjetoMoto\moto-delivery-api\src\modules\condicoes` e `faturas`) para o domínio financeiro. Copie o formato; o código real do módulo vizinho é a fonte de verdade quando existir.

## Validator

```ts
import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { JustificativaSchema } from '../../../shared/validators/schemas-comuns.js';

const Esquema = z.object({ motivo: JustificativaSchema }).strict();
export type EntradaCancelarTitulo = z.infer<typeof Esquema>;

export class CancelarTituloValidator extends ValidadorEntrada<EntradaCancelarTitulo> {
  protected readonly schema = Esquema;
}
```

## Regra (consulta o banco)

```ts
export class PossivelDuplicidadeRegra implements Regra<ContextoCriarTitulo> {
  constructor(private readonly parcelas: ParcelasRepository) {}

  async verificar({ tx, ator, entrada }: ContextoCriarTitulo): Promise<void> {
    if (entrada.confirmarDuplicidade === true) return; // a justificativa já foi validada e vai para a auditoria
    const existentes = await this.parcelas.mesmasDoFornecedor(tx, {
      organizacaoId: ator.organizacaoId,
      pessoaId: entrada.pessoaId,
      parcelas: entrada.parcelas,
    });
    if (existentes.length === 0) return;
    throw new ErroRegra('possivel_duplicidade', { existentes }); // RN-07b
  }
}
```

## Repository (sempre `tx`; lock em ordem fixa)

```ts
const SELECAO = { id: true, tituloId: true, valor: true, valorBaixado: true, status: true, versao: true } as const;
export type ParcelaGravada = Prisma.ParcelaGetPayload<{ select: typeof SELECAO }>;

export class ParcelasRepository {
  /** Trava as parcelas em ordem de id (evita deadlock entre baixas). */
  async travar(tx: Tx, chave: { organizacaoId: string; ids: readonly string[] }): Promise<readonly ParcelaGravada[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      select id from parcelas
       where organizacao_id = ${chave.organizacaoId}::uuid and id = any(${[...chave.ids]}::uuid[])
       order by id for update`;
    LinhasComId.parse(linhas);
    return tx.parcela.findMany({ where: { organizacaoId: chave.organizacaoId, id: { in: [...chave.ids] } }, select: SELECAO, orderBy: { id: 'asc' } });
  }
}
```

## Service (deps, uma transação, executor, auditoria, outbox)

```ts
export interface DependenciasTitulos {
  readonly banco: Banco;
  readonly titulos: TitulosRepository;
  readonly regrasCancelar: ConjuntoDeRegras<ContextoCancelar>;
  readonly executor: ExecutorDeTransicao;
  readonly auditor: Auditor;
  readonly outbox: OutboxPublisher;
  readonly solicitacoes: SolicitacoesService; // outro módulo: só pelo service
}

export class TitulosService {
  constructor(private readonly deps: DependenciasTitulos) {}

  async cancelar(ator: Ator, pedido: { id: string; entrada: EntradaCancelarTitulo; origem: Origem }): Promise<TituloDto> {
    return this.deps.banco.comTenant(ator, async (tx) => {
      const antes = await this.deps.titulos.obterOuFalhar(tx, { id: pedido.id, organizacaoId: ator.organizacaoId });
      await this.deps.regrasCancelar.verificar({ tx, titulo: antes });              // titulo_com_baixas
      await this.deps.executor.executar(tx, PedidoTransicao.titulo(antes, 'cancelar', ator, { cancelado_motivo: pedido.entrada.motivo }));
      await this.deps.solicitacoes.cancelarDoTitulo(tx, antes.id);
      const depois = await this.deps.titulos.obterOuFalhar(tx, { id: pedido.id, organizacaoId: ator.organizacaoId });
      await this.deps.auditor.registrar(tx, RegistroDeTitulo.cancelamento({ ator, antes, depois, origem: pedido.origem }));
      await this.deps.outbox.publicar(tx, EventoDeTitulo.atualizado(depois));        // payload mínimo: id e status
      return TituloMapper.paraDto(depois, ator);
    });
  }
}
```

## Controller

```ts
const parametros = new IdValidator();

export class TitulosController {
  constructor(private readonly titulos: TitulosService) {}

  cancelar: AcaoComCorpo<EntradaCancelarTitulo> = async (corpo, req, res) => {
    const { id } = parametros.validar(req.params);
    const dto = await this.titulos.cancelar(atorDa(req), { id, entrada: corpo, origem: origemDa(req) });
    res.status(StatusHttp.OK).json(Resposta.ok(dto));
  };
}
```

## Rotas

```ts
export function rotasTitulos(c: TitulosController, m: MiddlewaresTitulos): Router {
  const base = [m.autenticar, m.csrf, m.contextoOrg, exigirModulo('contas_a_pagar')];
  const mudar = (permissao: Permissao) => [...base, exigir(permissao), m.idempotencia];
  return Router()
    .get('/titulos', ...base, exigir('titulos.ver'), c.listar)
    .post('/titulos', ...mudar('titulos.criar'), comCorpo(new CriarTituloValidator(), c.criar))
    .post('/titulos/:id/cancelar', ...mudar('titulos.cancelar'), comCorpo(new CancelarTituloValidator(), c.cancelar));
}
```

## Contrato (vira o JSON)

```ts
const { REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, CONFLITO, REGRA_VIOLADA } = StatusHttp;
const BASE = { tag: 'Títulos', acesso: 'sessao', modulo: 'contas_a_pagar' } as const;

export const ROTAS_TITULOS: readonly RotaDocumentada[] = [
  {
    ...BASE,
    metodo: 'post',
    caminho: '/titulos/:id/cancelar',
    operacao: 'titulos.cancelar',
    permissao: 'titulos.cancelar',
    regras: ['RN-05', 'RN-17'],
    resumo: 'Cancela título sem baixas (motivo obrigatório). Com baixas: 422 titulo_com_baixas',
    idempotente: true,
    corpo: new CancelarTituloValidator().paraOpenApi(),
    resposta: TituloSchema, // titulos.respostas.ts: z.object({...}) satisfies z.ZodType<TituloDto>
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, CONFLITO, REGRA_VIOLADA],
  },
];
```

## Composição

```ts
// src/composicao/titulos.ts
export function montarTitulos(base: Base, outros: { solicitacoes: SolicitacoesService }): ModuloTitulos {
  const titulos = new TitulosRepository();
  const service = new TitulosService({
    banco: base.banco, titulos, executor: base.executor, auditor: base.auditor, outbox: base.outbox,
    regrasCancelar: new ConjuntoDeRegras([new TituloSemBaixasRegra(new ParcelasRepository())]),
    solicitacoes: outros.solicitacoes,
  });
  return { service, controller: new TitulosController(service) };
}
```

## Teste de integração (formato)

Como no ZGo (`notas-fiscais.int.test.ts`): container com `Env.carregar({...})` e `TEST_DATABASE_URL`; `PrismaClient` dono só para preparar dados; `request.agent(app)` para entrar em `/api/v1/auth/login` e guardar o `csrfToken`; mutações com `X-CSRF-Token` e `Idempotency-Key`; corpo validado com Zod (nunca `as`). Nome do teste com a regra: `it('RN-05: recusa cancelar título com baixas', ...)`.
