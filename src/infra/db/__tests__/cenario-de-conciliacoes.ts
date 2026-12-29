// Cenário dos testes de banco da migration 09b conciliacoes (S7.2b, docs/04 P14): a empresa dos extratos com
// categoria, linhas do extrato e movimentações pelo valor com sinal, e a conciliação gravada como a aplicação
// grava: a conciliação e os itens numa transação; desfazer em outra. Dados fictícios.
import { randomUUID } from 'node:crypto';
import { dono, type Executor, inserirAnalitica, inserirPessoa } from './cenario-de-cadastros.js';
import {
  type Colunas,
  criarEmpresaDeExtratos,
  type EmpresaDeExtratos,
  type Escrita,
  importar,
  naSessao,
} from './cenario-de-extratos.js';
import { classificado, estornoDe, gravar, lancarUm, type NovoLancamento } from './cenario-do-livro.js';

export interface EmpresaDeConciliacoes extends EmpresaDeExtratos {
  readonly pessoaId: string;
  readonly categoriaId: string;
}

export async function criarEmpresaDeConciliacoes(): Promise<EmpresaDeConciliacoes> {
  const empresa = await criarEmpresaDeExtratos();
  const { organizacaoId } = empresa;
  return {
    ...empresa,
    pessoaId: await inserirPessoa({ organizacaoId }),
    categoriaId: await inserirAnalitica({ organizacaoId }),
  };
}

/** Uma importação confirmada com uma linha por valor; os ids, na mesma ordem. */
export async function importarValores(
  e: EmpresaDeExtratos,
  valores: readonly string[],
  contaId: string = e.contaId,
): Promise<{ importacaoId: string; linhas: string[] }> {
  const importacaoId = await importar(
    e,
    valores.map((valor) => ({ valor })),
    { conta_id: contaId },
  );
  const { rows } = await dono.query<{ id: string }>(
    `select id from extrato_linhas where importacao_id = $1 order by posicao`,
    [importacaoId],
  );
  return { importacaoId, linhas: rows.map(({ id }) => id) };
}

export async function linhaDe(e: EmpresaDeExtratos, valor: string, contaId?: string): Promise<string> {
  const { linhas } = await importarValores(e, [valor], contaId);
  return linhas[0] ?? '';
}

/** Valor com sinal, como no extrato: negativo é tarifa, positivo é rendimento. */
export function lancamentoDe(e: EmpresaDeConciliacoes, valor: string, contaId = e.contaId): NovoLancamento {
  const saida = valor.startsWith('-');
  const lado = saida ? { sentido: 'saida', tipo: 'tarifa' } : { sentido: 'entrada', tipo: 'rendimento' };
  return classificado({ id: randomUUID(), contaId, valor: saida ? valor.slice(1) : valor, ...lado });
}

export async function movimentacaoDe(
  e: EmpresaDeConciliacoes,
  valor: string,
  contaId?: string,
): Promise<string> {
  return lancarUm(e, lancamentoDe(e, valor, contaId));
}

/** O estorno de uma movimentação lançada por `movimentacaoDe` com o mesmo valor, na transação de quem chama. */
export const estornando =
  (e: EmpresaDeConciliacoes, id: string, valor: string): Escrita =>
  async (x) =>
    gravar(e, [estornoDe({ ...lancamentoDe(e, valor), id })], x);

export interface Lados {
  readonly linhas?: readonly string[];
  readonly movimentacoes?: readonly string[];
}

export async function inserirConciliacao(
  e: EmpresaDeExtratos,
  x: Executor,
  extra: Colunas = {},
): Promise<string> {
  const c: Colunas = { conta_id: e.contaId, status: 'ativa', criada_por: e.usuarioId, ...extra };
  const id = randomUUID();
  await x.query(
    `insert into conciliacoes (id, organizacao_id, conta_id, status, criada_por) values ($1, $2, $3, $4, $5)`,
    [id, e.organizacaoId, c.conta_id, c.status, c.criada_por],
  );
  return id;
}

export interface NovosItens extends Lados {
  readonly conciliacaoId: string;
  readonly contaId?: string;
  readonly ativo?: boolean;
}

/** Todos os itens num comando só, como a aplicação grava. */
export async function inserirItens(e: EmpresaDeExtratos, itens: NovosItens, x: Executor): Promise<void> {
  const { conciliacaoId, linhas = [], movimentacoes = [], contaId = e.contaId, ativo = true } = itens;
  await x.query(
    `insert into conciliacao_itens (id, organizacao_id, conciliacao_id, conta_id, extrato_linha_id,
                                    movimentacao_id, ativo)
     select gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, l, null, $6::boolean from unnest($4::uuid[]) l
     union all
     select gen_random_uuid(), $1, $2, $3, null, m, $6 from unnest($5::uuid[]) m`,
    [e.organizacaoId, conciliacaoId, contaId, linhas, movimentacoes, ativo],
  );
}

/** A conciliação e os itens, na transação de quem chama. */
export const conciliando =
  (e: EmpresaDeExtratos, lados: Lados): ((x: Executor) => Promise<string>) =>
  async (x) => {
    const id = await inserirConciliacao(e, x);
    await inserirItens(e, { ...lados, conciliacaoId: id }, x);
    return id;
  };

export const conciliar = async (e: EmpresaDeExtratos, lados: Lados): Promise<string> =>
  naSessao(e, conciliando(e, lados));

export const desfazendoConciliacao =
  (e: EmpresaDeExtratos, id: string, justificativa: string | null = 'Linha do outro pagamento'): Escrita =>
  async (x) => {
    const { rowCount } = await x.query(
      `update conciliacoes set status = 'desfeita', desfeita_por = $2, justificativa_desfazer = $3,
                               versao = versao + 1
        where id = $1`,
      [id, e.usuarioId, justificativa],
    );
    return rowCount;
  };

export interface ParConciliado {
  readonly id: string;
  readonly importacaoId: string;
  readonly linhas: readonly string[];
  readonly movimentacaoId: string;
}

/** Uma linha e uma movimentação de mesmo valor, conciliadas. */
export async function parConciliado(e: EmpresaDeConciliacoes, valor = '-12.90'): Promise<ParConciliado> {
  const { importacaoId, linhas } = await importarValores(e, [valor]);
  const movimentacaoId = await movimentacaoDe(e, valor);
  const id = await conciliar(e, { linhas, movimentacoes: [movimentacaoId] });
  return { id, importacaoId, linhas, movimentacaoId };
}

export interface Situacao {
  readonly status: string;
  readonly itens: number;
  readonly ativos: number;
}

export async function situacaoDe(id: string): Promise<Situacao | undefined> {
  const { rows } = await dono.query<Situacao>(
    `select c.status, count(i.id)::int as itens, count(*) filter (where i.ativo)::int as ativos
       from conciliacoes c left join conciliacao_itens i on i.conciliacao_id = c.id
      where c.id = $1 group by c.id`,
    [id],
  );
  return rows[0];
}
