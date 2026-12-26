// Cenário dos testes de banco da migration 08 livro_movimentacoes (S6.2, docs/04 P13): empresa com duas
// contas (corte em 01/01/2026), um título a pagar e um a receber de R$ 100.000,00, e lançamentos gravados como a
// aplicação grava: movimentação, alocações e classificações numa transação, com o usuário da sessão.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { expect } from 'vitest';
import { comoApp, comoDonoEmTransacao, dono, type Executor, inserirConta } from './cenario-de-cadastros.js';
import { parcelaAcompanhaOLivro, tituloDaParcelaAcompanha } from './cenario-de-baixas.js';
import { completoDa, criarEmpresaDeTitulos, type EmpresaDeTitulos } from './cenario-de-titulos.js';

export interface EmpresaDoLivro extends EmpresaDeTitulos {
  readonly outraContaId: string;
  readonly aPagar: string;
  readonly aReceber: string;
}

/** Id da parcela única de um título novo. */
export async function novaParcela(empresa: EmpresaDeTitulos, tipo: string): Promise<string> {
  const { parcelas } = await completoDa(empresa, { tipo, valorTotal: '100000.00' });
  return parcelas[0] ?? '';
}

export async function criarEmpresaDoLivro(): Promise<EmpresaDoLivro> {
  const empresa = await criarEmpresaDeTitulos();
  return {
    ...empresa,
    outraContaId: await inserirConta({ organizacaoId: empresa.organizacaoId }),
    aPagar: await novaParcela(empresa, 'pagar'),
    aReceber: await novaParcela(empresa, 'receber'),
  };
}

export interface NovaAlocacao {
  readonly parcelaId: string;
  readonly principal: string;
  readonly juros?: string;
  readonly multa?: string;
  readonly desconto?: string;
}

export interface NovaClassificacao {
  readonly componente: string;
  readonly valor: string;
  /** Padrão: a categoria do cenário. */
  readonly categoriaId?: string;
  readonly centroCustoId?: string | null;
}

export interface NovoLancamento {
  readonly id?: string;
  readonly contaId?: string;
  readonly data?: string;
  readonly valor?: string;
  readonly sentido?: string;
  readonly tipo?: string;
  readonly descricao?: string;
  /** Padrão: a da empresa na baixa, a da original no estorno e nenhuma no resto. */
  readonly pessoaId?: string | null;
  readonly estornoDeId?: string | null;
  readonly parId?: string | null;
  readonly origem?: string;
  readonly chave?: string;
  readonly criadoPor?: string;
  readonly alocacoes?: readonly NovaAlocacao[];
  readonly classificacoes?: readonly NovaClassificacao[];
}

export async function inserirAlocacao(
  empresa: EmpresaDeTitulos,
  a: NovaAlocacao & { readonly movimentacaoId: string },
  executor: Executor = dono,
): Promise<void> {
  await executor.query(
    `insert into movimentacao_alocacoes (id, organizacao_id, movimentacao_id, parcela_id, principal, juros,
                                         multa, desconto)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      randomUUID(),
      empresa.organizacaoId,
      a.movimentacaoId,
      a.parcelaId,
      a.principal,
      a.juros ?? '0',
      a.multa ?? '0',
      a.desconto ?? '0',
    ],
  );
}

export async function inserirClassificacao(
  empresa: EmpresaDeTitulos,
  c: NovaClassificacao & { readonly movimentacaoId: string },
  executor: Executor = dono,
): Promise<void> {
  await executor.query(
    `insert into movimentacao_classificacoes (id, organizacao_id, movimentacao_id, componente, categoria_id,
                                              centro_custo_id, valor)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      randomUUID(),
      empresa.organizacaoId,
      c.movimentacaoId,
      c.componente,
      c.categoriaId ?? empresa.categoriaId,
      c.centroCustoId ?? null,
      c.valor,
    ],
  );
}

/** A pessoa que o banco exige na linha (08h). */
async function pessoaPadrao(
  empresa: EmpresaDeTitulos,
  { tipo = '', estornoDeId = null }: NovoLancamento,
  executor: Executor,
): Promise<string | null> {
  if (['pagamento', 'recebimento'].includes(tipo)) return empresa.pessoaId;
  const { rows } = await executor.query<{ pessoaId: string | null }>(
    `select pessoa_id as "pessoaId" from movimentacoes where organizacao_id = $1 and id = $2`,
    [empresa.organizacaoId, estornoDeId],
  );
  return rows[0]?.pessoaId ?? null;
}

/** Só a linha de movimentacoes. Padrão: tarifa de R$ 10,00 na conta do cenário. */
export async function inserirMovimentacao(
  empresa: EmpresaDeTitulos,
  dados: NovoLancamento,
  executor: Executor = dono,
): Promise<string> {
  const id = dados.id ?? randomUUID();
  const m = {
    contaId: empresa.contaId,
    data: '2026-12-10',
    valor: '10.00',
    sentido: 'saida',
    tipo: 'tarifa',
    descricao: 'Lançamento',
    estornoDeId: null,
    parId: null,
    origem: 'manual',
    chave: id,
    criadoPor: empresa.usuarioId,
    ...dados,
  };
  await executor.query(
    `insert into movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao,
                                estorno_de_id, par_id, origem, chave_idempotencia, criado_por, pessoa_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      id,
      empresa.organizacaoId,
      m.contaId,
      m.data,
      m.valor,
      m.sentido,
      m.tipo,
      m.descricao,
      m.estornoDeId,
      m.parId,
      m.origem,
      m.chave,
      m.criadoPor,
      dados.pessoaId === undefined ? await pessoaPadrao(empresa, dados, executor) : dados.pessoaId,
    ],
  );
  return id;
}

/** Depois do livro, as parcelas alcançadas (no estorno, pela original) e os títulos delas acompanham. */
async function acompanhar(movimentacoes: readonly string[], executor: Executor): Promise<void> {
  const { rows } = await executor.query<{ id: string }>(
    `select distinct a.parcela_id as id
       from movimentacoes m
       join movimentacao_alocacoes a
         on a.organizacao_id = m.organizacao_id and a.movimentacao_id in (m.id, m.estorno_de_id)
      where m.id = any($1::uuid[]) order by 1`,
    [movimentacoes],
  );
  for (const { id } of rows) {
    await parcelaAcompanhaOLivro(id, executor);
    await tituloDaParcelaAcompanha(id, executor);
  }
}

/** Movimentações com os detalhes, na transação de quem chama; parcelas e títulos acompanham o livro. */
export async function gravar(
  empresa: EmpresaDeTitulos,
  lancamentos: readonly NovoLancamento[],
  executor: Executor,
): Promise<string[]> {
  const ids = await gravarSoOLivro(empresa, lancamentos, executor);
  await acompanhar(ids, executor);
  return ids;
}

/** Só o livro, sem as parcelas: com alocação ou estorno de baixa, o COMMIT recusa. */
export async function gravarSoOLivro(
  empresa: EmpresaDeTitulos,
  lancamentos: readonly NovoLancamento[],
  executor: Executor,
): Promise<string[]> {
  const ids: string[] = [];
  for (const lancamento of lancamentos) {
    const id = await inserirMovimentacao(empresa, lancamento, executor);
    for (const a of lancamento.alocacoes ?? []) {
      await inserirAlocacao(empresa, { ...a, movimentacaoId: id }, executor);
    }
    for (const c of lancamento.classificacoes ?? []) {
      await inserirClassificacao(empresa, { ...c, movimentacaoId: id }, executor);
    }
    ids.push(id);
  }
  return ids;
}

/** Como zflow_app, na empresa e com o usuário do cenário; tudo num COMMIT. */
export async function lancar(empresa: EmpresaDeTitulos, ...lancamentos: NovoLancamento[]): Promise<string[]> {
  const { organizacaoId, usuarioId } = empresa;
  return comoApp({ organizacaoId, usuarioId }, async (conexao) => gravar(empresa, lancamentos, conexao));
}

export async function lancarUm(empresa: EmpresaDeTitulos, lancamento: NovoLancamento): Promise<string> {
  const [id] = await lancar(empresa, lancamento);
  if (id === undefined) throw new Error('nada lançado');
  return id;
}

/** O erro do Postgres com o código e parte da mensagem. */
export function recusaCom(code: string, texto: string): object {
  const message: unknown = expect.stringContaining(texto);
  return { code, message };
}

/** A recusa vale para a aplicação e para o dono do schema. */
export async function esperarRecusa(
  empresa: EmpresaDeTitulos,
  lancamentos: readonly NovoLancamento[],
  recusa: object,
): Promise<void> {
  await expect(lancar(empresa, ...lancamentos)).rejects.toMatchObject(recusa);
  const pelo = async (conexao: pg.PoolClient): Promise<void> => {
    await gravar(empresa, lancamentos, conexao);
  };
  await expect(comoDonoEmTransacao(pelo)).rejects.toMatchObject(recusa);
}

/** `valor` classificado por inteiro, como a tarifa, o rendimento e o ajuste pedem. */
export function classificado(dados: NovoLancamento): NovoLancamento {
  return { ...dados, classificacoes: [{ componente: 'valor', valor: dados.valor ?? '10.00' }] };
}

/** As duas pernas: sai da conta do cenário e entra na outra. */
export function transferencia(empresa: EmpresaDoLivro, valor = '10.00'): [NovoLancamento, NovoLancamento] {
  const perna = { tipo: 'transferencia', parId: randomUUID(), valor };
  return [
    { ...perna, id: randomUUID(), sentido: 'saida', contaId: empresa.contaId },
    { ...perna, id: randomUUID(), sentido: 'entrada', contaId: empresa.outraContaId },
  ];
}

/** O estorno da linha: mesma conta e valor, sentido inverso. */
export function estornoDe(original: NovoLancamento, dados: NovoLancamento = {}): NovoLancamento {
  const { id = '', contaId, valor, sentido } = original;
  return {
    ...(contaId === undefined ? {} : { contaId }),
    ...(valor === undefined ? {} : { valor }),
    tipo: 'estorno',
    sentido: sentido === 'entrada' ? 'saida' : 'entrada',
    estornoDeId: id,
    ...dados,
  };
}

export async function saldoDe(contaId: string): Promise<string> {
  const { rows } = await dono.query<{ saldo: string }>(
    `select saldo_atual::text as saldo from contas_financeiras where id = $1`,
    [contaId],
  );
  return rows[0]?.saldo ?? '';
}
