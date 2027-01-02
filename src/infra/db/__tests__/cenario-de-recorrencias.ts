// Cenário dos testes de banco da migration 10 recorrencias (S8.2, docs/04 P15; D114 a D116): a recorrência
// com rateio e valor num COMMIT só, como zflow_app, e a geração como o job fará (título, geração e contador na
// mesma transação do sistema). Cada apoio grava o caso válido; o teste troca só a coluna que quer ver recusada.
import { randomUUID } from 'node:crypto';
import { comoApp, type ContextoApp, criarUsuario, dono, type Executor } from './cenario-de-cadastros.js';
import { criarEmpresaDeTitulos, type EmpresaDeTitulos, inserirTituloDa } from './cenario-de-titulos.js';

export type Colunas = Readonly<Record<string, unknown>>;
export type Escrita = (x: Executor) => Promise<unknown>;
export { criarEmpresaDeTitulos, criarUsuario, type EmpresaDeTitulos };

export const INICIO = '2027-02-10';
export const SISTEMA: ContextoApp = { sistema: true };

/** A sessão de quem criou o cenário, ou de outra pessoa da mesma empresa. */
export const sessaoDe = (e: EmpresaDeTitulos, usuarioId = e.usuarioId): ContextoApp => ({
  organizacaoId: e.organizacaoId,
  usuarioId,
});

async function inserir(tabela: string, linha: Colunas, x: Executor): Promise<string> {
  const id = randomUUID();
  const colunas = Object.entries({ id, ...linha });
  const nomes = colunas.map(([nome]) => nome).join(', ');
  const marcas = colunas.map((_coluna, indice) => `$${String(indice + 1)}`).join(', ');
  await x.query(
    `insert into ${tabela} (${nomes}) values (${marcas})`,
    colunas.map(([, valor]) => valor),
  );
  return id;
}

/** Só a linha de recorrencias: mensal, sem fim. Sozinha, o COMMIT recusa. */
export const inserirModelo = async (e: EmpresaDeTitulos, x: Executor, troca: Colunas = {}): Promise<string> =>
  inserir(
    'recorrencias',
    {
      organizacao_id: e.organizacaoId,
      tipo_titulo: 'pagar',
      pessoa_id: e.pessoaId,
      descricao: 'Aluguel',
      frequencia: 'mensal',
      inicio: INICIO,
      antecedencia_dias: 10,
      proxima_data: troca.inicio ?? INICIO,
      criado_por: e.usuarioId,
      ...troca,
    },
    x,
  );

/** Uma parte aponta para a empresa e a recorrência; o resto é da tabela. */
export interface Alvo {
  readonly e: EmpresaDeTitulos;
  readonly id: string;
}

const doAlvo = ({ e, id }: Alvo): Colunas => ({ organizacao_id: e.organizacaoId, recorrencia_id: id });

export const inserirRateioDe = async (alvo: Alvo, x: Executor, troca: Colunas = {}): Promise<string> =>
  inserir(
    'recorrencia_rateios',
    { ...doAlvo(alvo), categoria_id: alvo.e.categoriaId, percentual: '100', ...troca },
    x,
  );

export const inserirValorDe = async (alvo: Alvo, x: Executor, troca: Colunas = {}): Promise<string> =>
  inserir(
    'recorrencia_valores',
    { ...doAlvo(alvo), valor: '100.00', vigente_desde: INICIO, criado_por: alvo.e.usuarioId, ...troca },
    x,
  );

/** Modelo, rateio de 100% e valor desde o início, na transação de quem chama. */
export async function inserirRecorrencia(
  e: EmpresaDeTitulos,
  x: Executor,
  troca: Colunas = {},
): Promise<string> {
  const id = await inserirModelo(e, x, troca);
  await inserirRateioDe({ e, id }, x);
  await inserirValorDe({ e, id }, x, { vigente_desde: troca.inicio ?? INICIO });
  return id;
}

export const criarRecorrencia = async (e: EmpresaDeTitulos, troca: Colunas = {}): Promise<string> =>
  comoApp(sessaoDe(e), async (x) => inserirRecorrencia(e, x, troca));

/** UPDATE em recorrencias; devolve quantas linhas alcançou. */
export async function mudar(id: string, colunas: Colunas, x: Executor): Promise<number> {
  const nomes = Object.keys(colunas).map((nome, indice) => `${nome} = $${String(indice + 2)}`);
  const sql = `update recorrencias set ${nomes.join(', ')}, versao = versao + 1 where id = $1`;
  const { rowCount } = await x.query(sql, [id, ...Object.values(colunas)]);
  return rowCount ?? 0;
}

export const mudando =
  (id: string, colunas: Colunas): Escrita =>
  async (x) =>
    mudar(id, colunas, x);

/** O que o job grava depois de gerar `data`: a seguinte, ou nula quando acabou. */
export interface Geracao {
  readonly data: string;
  readonly proxima: string | null;
  readonly titulo?: Parameters<typeof inserirTituloDa>[1];
}

export const registrarGeracao = async (alvo: Alvo, x: Executor, troca: Colunas): Promise<string> =>
  inserir('recorrencia_geracoes', { ...doAlvo(alvo), ...troca }, x);

/** Trava a recorrência → título → geração → contador e próxima data (encerra na última), como o job. */
export const gerando =
  (alvo: Alvo, { data, proxima, titulo = {} }: Geracao): Escrita =>
  async (x) => {
    await x.query(`select 1 from recorrencias where id = $1 for no key update`, [alvo.id]);
    const tituloId = await inserirTituloDa(alvo.e, titulo, x);
    await registrarGeracao(alvo, x, { data_referencia: data, titulo_id: tituloId });
    await x.query(
      `update recorrencias set ocorrencias_geradas = ocorrencias_geradas + 1, proxima_data = $2,
              bloqueio_codigo = null, duplicidade_confirmada_por = null, duplicidade_justificativa = null,
              status = case when $2::date is null then 'encerrada' else status end
        where id = $1`,
      [alvo.id, proxima],
    );
    return tituloId;
  };

export const gerar = async (alvo: Alvo, geracao: Geracao): Promise<unknown> =>
  comoApp(SISTEMA, gerando(alvo, geracao));

export interface SituacaoDaRecorrencia {
  readonly status: string;
  readonly geradas: number;
  readonly proxima: string | null;
  readonly editores: string[];
  readonly bloqueada: boolean;
}

export async function situacaoDe(id: string): Promise<SituacaoDaRecorrencia | undefined> {
  const { rows } = await dono.query<SituacaoDaRecorrencia & Record<string, unknown>>(
    `select status, ocorrencias_geradas as geradas, proxima_data::text as proxima,
            editores_sensiveis as editores, bloqueada_em is not null as bloqueada
       from recorrencias where id = $1`,
    [id],
  );
  return rows[0];
}
