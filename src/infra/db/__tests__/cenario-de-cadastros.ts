// Cenário dos testes de banco da migration 04 cadastros (S3.1, docs/04 P10): pools do dono e da
// aplicação, contexto do RLS por set_config, empresas e linhas de linhas_dre, categorias,
// centros_custo, pessoas, contas_financeiras (S3.6) e do modelo. Cada teste cria a própria empresa.
import { randomInt, randomUUID } from 'node:crypto';
import { setTimeout as esperar } from 'node:timers/promises';
import pg from 'pg';

/** Dono do schema: ignora o RLS (sem FORCE), mas CHECKs, FKs e gatilhos valem para ele. */
export const dono = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });
/** Usuário da aplicação (zflow_app): RLS e GRANTs valem. */
export const app = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL ?? '' });

export async function encerrarPools(): Promise<void> {
  await dono.end();
  await app.end();
}

/** Quem executa o SQL: o pool do dono ou uma conexão já aberta (com contexto). */
export interface Executor {
  query: <R extends pg.QueryResultRow = pg.QueryResultRow>(
    texto: string,
    valores?: unknown[],
  ) => Promise<pg.QueryResult<R>>;
}

export interface ContextoApp {
  readonly organizacaoId?: string;
  /** app.usuario_id (ex.: criado_por do título, S4.2). */
  readonly usuarioId?: string;
  readonly admin?: boolean;
  readonly sistema?: boolean;
  readonly somenteLeitura?: boolean;
}

const ligado = (valor: boolean | undefined): string => (valor === true ? 'on' : '');

function valoresDoContexto(contexto: ContextoApp): string[] {
  return [
    contexto.organizacaoId ?? '',
    contexto.usuarioId ?? '',
    ligado(contexto.admin),
    ligado(contexto.sistema),
    ligado(contexto.somenteLeitura),
  ];
}

/** BEGIN com o contexto do RLS valendo só nesta transação. */
export async function iniciarComo(conexao: pg.PoolClient, contexto: ContextoApp): Promise<void> {
  await conexao.query('begin');
  await conexao.query(
    `select set_config('app.org_id', $1, true), set_config('app.usuario_id', $2, true),
            set_config('app.admin', $3, true), set_config('app.sistema', $4, true),
            set_config('app.grupo_id', '', true), set_config('app.org_contraparte', '', true),
            set_config('app.somente_leitura', $5, true)`,
    valoresDoContexto(contexto),
  );
}

/** Transação como zflow_app com o contexto do RLS (como o Banco faz). Erro desfaz e relança. */
export async function comoApp<T>(
  contexto: ContextoApp,
  operacao: (conexao: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const conexao = await app.connect();
  try {
    await iniciarComo(conexao, contexto);
    const resultado = await operacao(conexao);
    await conexao.query('commit');
    return resultado;
  } catch (erro) {
    await conexao.query('rollback');
    throw erro;
  } finally {
    conexao.release();
  }
}

/** Transação do dono com vários comandos (constraints adiadas só são conferidas no COMMIT). */
export async function comoDonoEmTransacao(
  operacao: (conexao: pg.PoolClient) => Promise<void>,
): Promise<void> {
  const conexao = await dono.connect();
  try {
    await conexao.query('begin');
    await operacao(conexao);
    await conexao.query('commit');
  } catch (erro) {
    await conexao.query('rollback');
    throw erro;
  } finally {
    conexao.release();
  }
}

function novoDocumentoDaEmpresa(): string {
  return Array.from({ length: 14 }, () => randomInt(10).toString()).join('');
}

export async function criarEmpresa(): Promise<string> {
  const id = randomUUID();
  await dono.query(
    `insert into organizacoes (id, razao_social, nome_fantasia, documento, status, origem_cadastro)
     values ($1, 'Empresa Teste Ltda', 'Empresa', $2, 'ativa', 'plataforma')`,
    [id, novoDocumentoDaEmpresa()],
  );
  return id;
}

export async function criarUsuario(): Promise<string> {
  const id = randomUUID();
  await dono.query(`insert into usuarios (id, nome, email, senha_hash) values ($1, 'Usuário', $2, 'hash')`, [
    id,
    `${id}@teste.local`,
  ]);
  return id;
}

/** Ordem sempre nova: única por empresa (linhas_dre) e global (modelo_linhas_dre). */
let ultimaOrdem = randomInt(1_000_000, 1_000_000_000);
const proximaOrdem = (): number => ++ultimaOrdem;

export interface NovaLinha {
  readonly organizacaoId: string;
  readonly tipo?: string;
  readonly sinal?: string | null;
  readonly ordem?: number;
  readonly codigo?: string;
}

function sinalDe(dados: { readonly tipo?: string; readonly sinal?: string | null }): string | null {
  if (dados.sinal !== undefined) return dados.sinal;
  return dados.tipo === 'subtotal' ? null : 'positivo';
}

export async function inserirLinha(dados: NovaLinha, executor: Executor = dono): Promise<string> {
  const id = randomUUID();
  await executor.query(
    `insert into linhas_dre (id, organizacao_id, codigo, nome, ordem, tipo, sinal)
     values ($1, $2, $3, 'Linha', $4, $5, $6)`,
    [
      id,
      dados.organizacaoId,
      dados.codigo ?? randomUUID(),
      dados.ordem ?? proximaOrdem(),
      dados.tipo ?? 'soma',
      sinalDe(dados),
    ],
  );
  return id;
}

export interface NovaCategoria {
  readonly organizacaoId: string;
  readonly id?: string;
  readonly paiId?: string | null;
  readonly natureza?: string;
  readonly analitica?: boolean;
  readonly linhaDreId?: string | null;
  readonly ativo?: boolean;
  readonly codigo?: string;
}

const PADRAO_DA_CATEGORIA = {
  paiId: null,
  natureza: 'despesa',
  linhaDreId: null,
  analitica: false,
  ativo: true,
} as const;

export async function inserirCategoria(dados: NovaCategoria, executor: Executor = dono): Promise<string> {
  const c = { id: randomUUID(), codigo: randomUUID(), ...PADRAO_DA_CATEGORIA, ...dados };
  await executor.query(
    `insert into categorias (id, organizacao_id, codigo, nome, pai_id, natureza, linha_dre_id, analitica, ativo)
     values ($1, $2, $3, 'Categoria', $4, $5, $6, $7, $8)`,
    [c.id, c.organizacaoId, c.codigo, c.paiId, c.natureza, c.linhaDreId, c.analitica, c.ativo],
  );
  return c.id;
}

/** Analítica não patrimonial com a própria linha da DRE (soma) da empresa. */
export async function inserirAnalitica(dados: NovaCategoria): Promise<string> {
  const linhaDreId = dados.linhaDreId ?? (await inserirLinha({ organizacaoId: dados.organizacaoId }));
  return inserirCategoria({ ...dados, analitica: true, linhaDreId });
}

export interface NovoCentro {
  readonly organizacaoId: string;
  readonly paiId?: string | null;
  readonly ativo?: boolean;
}

export async function inserirCentro(dados: NovoCentro, executor: Executor = dono): Promise<string> {
  const id = randomUUID();
  await executor.query(
    `insert into centros_custo (id, organizacao_id, codigo, nome, pai_id, ativo)
     values ($1, $2, $3, 'Centro', $4, $5)`,
    [id, dados.organizacaoId, randomUUID(), dados.paiId ?? null, dados.ativo ?? true],
  );
  return id;
}

export interface NovaPessoa {
  readonly organizacaoId: string;
  readonly tipoPessoa?: string;
  readonly documento?: string | null;
  readonly ehCliente?: boolean;
  readonly ehFornecedor?: boolean;
  readonly ativo?: boolean;
  readonly uf?: string | null;
  readonly dadosBancarios?: string | null;
}

const PADRAO_DA_PESSOA = {
  tipoPessoa: 'pj',
  documento: null,
  ehCliente: true,
  ehFornecedor: false,
  ativo: true,
  uf: null,
  dadosBancarios: null,
} as const;

export async function inserirPessoa(dados: NovaPessoa, executor: Executor = dono): Promise<string> {
  const id = randomUUID();
  const p = { ...PADRAO_DA_PESSOA, ...dados };
  await executor.query(
    `insert into pessoas (id, organizacao_id, tipo_pessoa, documento, nome, eh_cliente, eh_fornecedor,
                          ativo, uf, dados_bancarios_cifrados)
     values ($1, $2, $3, $4, 'Pessoa', $5, $6, $7, $8, $9)`,
    [
      id,
      p.organizacaoId,
      p.tipoPessoa,
      p.documento,
      p.ehCliente,
      p.ehFornecedor,
      p.ativo,
      p.uf,
      p.dadosBancarios,
    ],
  );
  return id;
}

export interface NovaConta {
  readonly organizacaoId: string;
  readonly tipo?: string;
  readonly nome?: string;
  readonly bancoCodigo?: string | null;
  readonly agencia?: string | null;
  readonly conta?: string | null;
  readonly saldoInicial?: string;
  readonly saldoAtual?: string;
  readonly ativo?: boolean;
  readonly versao?: number;
}

const PADRAO_DA_CONTA = {
  tipo: 'caixa',
  bancoCodigo: null,
  agencia: null,
  conta: null,
  saldoInicial: '0.00',
  ativo: true,
  versao: 1,
} as const;

/** Conta de caixa (sem trio) por padrão; nome sempre novo. Saldo atual nasce igual ao inicial. */
export async function inserirConta(dados: NovaConta, executor: Executor = dono): Promise<string> {
  const id = randomUUID();
  const c = { nome: `Conta ${id}`, ...PADRAO_DA_CONTA, ...dados };
  await executor.query(
    `insert into contas_financeiras (id, organizacao_id, tipo, nome, banco_codigo, agencia, conta,
                                     saldo_inicial, data_saldo_inicial, saldo_atual, ativo, versao)
     values ($1, $2, $3, $4, $5, $6, $7, $8, date '2026-01-01', $9, $10, $11)`,
    [
      id,
      c.organizacaoId,
      c.tipo,
      c.nome,
      c.bancoCodigo,
      c.agencia,
      c.conta,
      c.saldoInicial,
      c.saldoAtual ?? c.saldoInicial,
      c.ativo,
      c.versao,
    ],
  );
  return id;
}

export interface NovaLinhaDoModelo {
  readonly tipo?: string;
  readonly sinal?: string | null;
}

export async function inserirLinhaDoModelo(
  dados: NovaLinhaDoModelo = {},
  executor: Executor = dono,
): Promise<string> {
  const id = randomUUID();
  await executor.query(
    `insert into modelo_linhas_dre (id, codigo, nome, ordem, tipo, sinal) values ($1, $2, 'Linha', $3, $4, $5)`,
    [id, randomUUID(), proximaOrdem(), dados.tipo ?? 'soma', sinalDe(dados)],
  );
  return id;
}

export type NovaCategoriaDoModelo = Omit<NovaCategoria, 'organizacaoId' | 'ativo'>;

export async function inserirCategoriaDoModelo(
  dados: NovaCategoriaDoModelo,
  executor: Executor = dono,
): Promise<string> {
  const id = dados.id ?? randomUUID();
  await executor.query(
    `insert into modelo_categorias (id, codigo, nome, pai_id, natureza, linha_dre_id, analitica)
     values ($1, $2, 'Categoria', $3, $4, $5, $6)`,
    [
      id,
      dados.codigo ?? randomUUID(),
      dados.paiId ?? null,
      dados.natureza ?? 'despesa',
      dados.linhaDreId ?? null,
      dados.analitica ?? false,
    ],
  );
  return id;
}

export interface Comando {
  readonly sql: string;
  readonly valores: unknown[];
}

const TENTATIVAS_DE_ESPERA = 250;
const INTERVALO_DE_ESPERA_MS = 20;

async function esperarAte(consulta: string, pid: number): Promise<void> {
  for (let tentativa = 0; tentativa < TENTATIVAS_DE_ESPERA; tentativa++) {
    const { rows } = await dono.query<{ esperando: boolean }>(consulta, [pid]);
    if (rows[0]?.esperando === true) return;
    await esperar(INTERVALO_DE_ESPERA_MS);
  }
  throw new Error('a segunda transação não chegou a esperar a trava');
}

/** Espera (por consulta, sem sleep fixo) a conexão `pid` ficar parada numa trava. */
export async function esperarBloqueio(pid: number): Promise<void> {
  await esperarAte(`select exists (select 1 from pg_locks where pid = $1 and not granted) as esperando`, pid);
}

/** Espera alguma conexão (ex.: a da rota, de pid desconhecido) ficar parada numa trava de `pid`. */
export async function esperarQuemEspera(pid: number): Promise<void> {
  await esperarAte(
    `select exists (select 1 from pg_stat_activity where $1::int = any(pg_blocking_pids(pid))) as esperando`,
    pid,
  );
}

/**
 * Duas transações reais (dono, READ COMMITTED): a primeira executa e segura a trava da empresa; a
 * segunda começa e fica esperando; a primeira faz COMMIT. Devolve o erro da segunda (ou null, e
 * então ela também faz COMMIT).
 */
export async function emCorrida(primeiro: Comando, segundo: Comando): Promise<unknown> {
  const a = await dono.connect();
  const b = await dono.connect();
  try {
    await a.query('begin');
    await b.query('begin');
    await a.query(primeiro.sql, primeiro.valores);
    const { rows } = await b.query<{ pid: number }>('select pg_backend_pid() as pid');
    const pendente = b.query(segundo.sql, segundo.valores).then(
      () => null,
      (erro: unknown) => erro,
    );
    await esperarBloqueio(rows[0]?.pid ?? 0);
    await a.query('commit');
    const erro = await pendente;
    await b.query(erro === null ? 'commit' : 'rollback');
    return erro;
  } finally {
    a.release(true);
    b.release(true);
  }
}

/** Um lado da corrida: o contexto do RLS e o que ele executa na transação. */
export interface LadoDaCorrida {
  readonly contexto: ContextoApp;
  readonly executar: (conexao: pg.PoolClient) => Promise<unknown>;
}

const erroOuNulo = async (operacao: Promise<unknown>): Promise<unknown> =>
  operacao.then(
    () => null,
    (erro: unknown) => erro,
  );

/**
 * Como `emCorrida`, mas como zflow_app: o primeiro executa e segura as travas; o segundo começa e
 * fica esperando; o primeiro faz COMMIT. Devolve o erro do segundo, inclusive o do COMMIT (ou null).
 */
export async function emCorridaComoApp(primeiro: LadoDaCorrida, segundo: LadoDaCorrida): Promise<unknown> {
  const a = await app.connect();
  const b = await app.connect();
  try {
    await iniciarComo(a, primeiro.contexto);
    await iniciarComo(b, segundo.contexto);
    await primeiro.executar(a);
    const { rows } = await b.query<{ pid: number }>('select pg_backend_pid() as pid');
    const pendente = erroOuNulo(segundo.executar(b));
    await esperarBloqueio(rows[0]?.pid ?? 0);
    await a.query('commit');
    const erro = await pendente;
    return erro ?? (await erroOuNulo(b.query('commit')));
  } finally {
    a.release(true);
    b.release(true);
  }
}
