// Cenário dos testes de banco da migration 09 extratos (S7.2a, docs/04 P14): empresa com duas contas de banco
// (corte em 01/01/2026) e um arquivo, e a importação gravada como a aplicação grava: abrir, ler (prévia e
// `pronta`) numa transação; confirmar e levar as linhas ao extrato em outra; desfazer. Dados fictícios.
import { createHash, randomUUID } from 'node:crypto';
import type pg from 'pg';
import {
  comoApp,
  type ContextoApp,
  criarEmpresa,
  criarUsuario,
  dono,
  type Executor,
  inserirConta,
} from './cenario-de-cadastros.js';
import { inserirArquivo } from './cenario-de-anexos.js';

export interface EmpresaDeExtratos {
  readonly organizacaoId: string;
  readonly usuarioId: string;
  readonly contaId: string;
  readonly outraContaId: string;
  readonly arquivoId: string;
}

/** Colunas pelo nome no banco. */
export type Colunas = Readonly<Record<string, unknown>>;
export type Escrita = (x: Executor) => Promise<unknown>;

export const JUSTIFICATIVA = 'São duas tarifas iguais';
export const hashDe = (texto: string): string => createHash('sha256').update(texto).digest('hex');

export async function criarEmpresaDeExtratos(): Promise<EmpresaDeExtratos> {
  const organizacaoId = await criarEmpresa();
  const banco = { organizacaoId, tipo: 'banco', bancoCodigo: '756', agencia: '1' };
  return {
    organizacaoId,
    usuarioId: await criarUsuario(),
    contaId: await inserirConta({ ...banco, conta: '11' }),
    outraContaId: await inserirConta({ ...banco, conta: '22' }),
    arquivoId: await inserirArquivo(organizacaoId, 'extrato'),
  };
}

export const sessaoDe = ({ organizacaoId, usuarioId }: EmpresaDeExtratos): ContextoApp => ({
  organizacaoId,
  usuarioId,
});

/** Como zflow_app, com o usuário da empresa; tudo num COMMIT. */
export async function naSessao<T>(
  empresa: EmpresaDeExtratos,
  operacao: (conexao: pg.PoolClient) => Promise<T>,
): Promise<T> {
  return comoApp(sessaoDe(empresa), operacao);
}

async function inserir(tabela: string, colunas: Colunas, executor: Executor): Promise<void> {
  const nomes = Object.keys(colunas);
  const posicoes = nomes.map((_, i) => `$${String(i + 1)}`);
  await executor.query(
    `insert into ${tabela} (${nomes.join(', ')}) values (${posicoes.join(', ')})`,
    Object.values(colunas),
  );
}

/** Importação OFX em `processando`, na primeira conta. */
export async function abrir(
  empresa: EmpresaDeExtratos,
  executor: Executor,
  extra: Colunas = {},
): Promise<string> {
  const id = randomUUID();
  const padrao = {
    id,
    organizacao_id: empresa.organizacaoId,
    conta_id: empresa.contaId,
    arquivo_id: empresa.arquivoId,
    formato: 'ofx',
    criada_por: empresa.usuarioId,
  };
  await inserir('importacoes_extrato', { ...padrao, ...extra }, executor);
  return id;
}

const DIA_MS = 86_400_000;

/** Aberta há oito dias e vencida ontem: só o dono grava essas datas. */
export async function abrirVencida(empresa: EmpresaDeExtratos): Promise<string> {
  return abrir(empresa, dono, {
    created_at: new Date(Date.now() - 8 * DIA_MS),
    expira_em: new Date(Date.now() - DIA_MS),
  });
}

/** Linhas da prévia, nas posições 1, 2, ...; por padrão novas, de R$ -12,90, e nunca repetidas. */
export async function inserirPrevia(
  importacao: { readonly id: string; readonly organizacaoId: string },
  linhas: readonly Colunas[],
  executor: Executor,
): Promise<void> {
  for (const [indice, linha] of linhas.entries()) {
    const id = randomUUID();
    const padrao = {
      id,
      organizacao_id: importacao.organizacaoId,
      importacao_id: importacao.id,
      posicao: indice + 1,
      situacao: 'nova',
      data: '2026-12-10',
      valor: '-12.90',
      descricao: 'TARIFA',
      impressao_digital: hashDe(id),
      ocorrencia: 1,
    };
    await inserir('importacao_linhas', { ...padrao, ...linha }, executor);
  }
}

/** UPDATE na importação; devolve quantas linhas mudaram. */
export async function mudar(id: string, colunas: Colunas, executor: Executor): Promise<number> {
  const trocas = Object.keys(colunas).map((nome, i) => `${nome} = $${String(i + 2)}`);
  const { rowCount } = await executor.query(
    `update importacoes_extrato set ${trocas.join(', ')} where id = $1`,
    [id, ...Object.values(colunas)],
  );
  return rowCount ?? 0;
}

export const PRONTA: Colunas = { status: 'pronta', conta_situacao: 'confere' };
export const confirmada = (empresa: EmpresaDeExtratos): Colunas => ({
  status: 'confirmada',
  confirmada_por: empresa.usuarioId,
});
export const desfeita = (empresa: EmpresaDeExtratos): Colunas => ({
  status: 'desfeita',
  desfeita_por: empresa.usuarioId,
  justificativa_desfazer: 'Conta errada',
});

const COLUNAS_DO_EXTRATO = [
  'id',
  'organizacao_id',
  'conta_id',
  'importacao_id',
  'posicao',
  'data',
  'valor',
  'descricao',
  'documento',
  'fitid',
  'impressao_digital',
  'ocorrencia',
];

export interface ComoLevar {
  /** Expressão SQL no lugar da coluna da prévia (`l`). */
  readonly trocas?: Readonly<Record<string, string>>;
  readonly onde?: string;
}

/** Da prévia ao extrato, num INSERT ... SELECT só. */
export async function levar(
  importacaoId: string,
  executor: Executor,
  { trocas = {}, onde = `l.situacao in ('nova', 'possivel_duplicada')` }: ComoLevar = {},
): Promise<void> {
  const origem: Readonly<Record<string, string>> = { conta_id: 'i.conta_id', ...trocas };
  const valores = COLUNAS_DO_EXTRATO.map((coluna) => origem[coluna] ?? `l.${coluna}`);
  await executor.query(
    `insert into extrato_linhas (${COLUNAS_DO_EXTRATO.join(', ')})
     select ${valores.join(', ')}
       from importacao_linhas l join importacoes_extrato i on i.id = l.importacao_id
      where l.importacao_id = $1 and ${onde}`,
    [importacaoId],
  );
}

/** Aberta, lida e `pronta`, numa transação. */
export async function prepararImportacao(
  empresa: EmpresaDeExtratos,
  linhas: readonly Colunas[] = [{}],
  extra: Colunas = {},
): Promise<string> {
  return naSessao(empresa, async (x) => {
    const id = await abrir(empresa, x, extra);
    await inserirPrevia({ id, organizacaoId: empresa.organizacaoId }, linhas, x);
    await mudar(id, PRONTA, x);
    return id;
  });
}

/** Confirma e leva as linhas, na transação de quem chama. */
export const confirmando =
  (empresa: EmpresaDeExtratos, id: string, extra: Colunas = {}): Escrita =>
  async (x) => {
    await mudar(id, { ...confirmada(empresa), ...extra }, x);
    await levar(id, x);
  };

export const desfazendo =
  (empresa: EmpresaDeExtratos, id: string): Escrita =>
  async (x) =>
    mudar(id, desfeita(empresa), x);

/** Do arquivo ao extrato: prepara e confirma. */
export async function importar(
  empresa: EmpresaDeExtratos,
  linhas: readonly Colunas[] = [{}],
  extra: Colunas = {},
): Promise<string> {
  const id = await prepararImportacao(empresa, linhas, extra);
  await naSessao(empresa, confirmando(empresa, id));
  return id;
}

export async function mudarConta(contaId: string, colunas: Colunas, executor: Executor): Promise<void> {
  const trocas = Object.keys(colunas).map((nome, i) => `${nome} = $${String(i + 2)}`);
  await executor.query(`update contas_financeiras set ${trocas.join(', ')} where id = $1`, [
    contaId,
    ...Object.values(colunas),
  ]);
}

export interface LinhaGravada {
  readonly posicao: number;
  readonly valor: string;
  readonly fitid: string | null;
  readonly anulada: boolean;
}

/** As linhas do extrato da importação, como o dono as vê. */
export async function extratoDe(importacaoId: string): Promise<LinhaGravada[]> {
  const { rows } = await dono.query<LinhaGravada>(
    `select posicao, valor::text as valor, fitid, anulada_em is not null as anulada
       from extrato_linhas where importacao_id = $1 order by posicao`,
    [importacaoId],
  );
  return rows;
}

export async function statusDe(importacaoId: string): Promise<string> {
  const { rows } = await dono.query<{ status: string }>(
    `select status from importacoes_extrato where id = $1`,
    [importacaoId],
  );
  return rows[0]?.status ?? '';
}
