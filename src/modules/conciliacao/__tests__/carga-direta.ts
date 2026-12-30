// S7.6 (QA) · linhas de extrato, movimentações e parcelas gravadas direto pelo dono, sem gatilhos, para volume e
// para estados que as rotas não alcançam no passado do relógio. Os CHECKs do banco continuam valendo. Centavos em
// número inteiro, com sinal (negativo é saída).
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { comoDonoEmTransacao } from '../../../infra/db/__tests__/cenario-de-cadastros.js';

export interface LinhaCrua {
  readonly id: string;
  readonly data: string;
  readonly centavos: number;
  readonly descricao: string;
  readonly situacao: 'pendente' | 'conciliada' | 'anulada';
}

export interface MovimentacaoCrua {
  readonly id: string;
  readonly data: string;
  readonly centavos: number;
  readonly tipo: string;
  readonly pessoaId: string | null;
  readonly estornoDe: string | null;
  readonly conciliada: boolean;
}

export interface ParcelaCrua {
  readonly id: string;
  readonly tituloId: string;
  readonly tipo: 'pagar' | 'receber';
  readonly valor: number;
  readonly baixado: number;
  readonly vencimento: string;
  readonly agendada: string | null;
  /** Centésimos de ponto percentual: 200 = 2%. */
  readonly multa: number;
  readonly juros: number;
  readonly desconto: number;
  readonly descontoAte: string | null;
  readonly status: string;
  readonly statusDoTitulo: string;
  readonly pessoaId: string;
}

export interface Carga {
  readonly linhas: readonly LinhaCrua[];
  readonly movimentacoes: readonly MovimentacaoCrua[];
  readonly parcelas: readonly ParcelaCrua[];
}

export interface Destino {
  readonly empresa: string;
  readonly contaId: string;
  readonly usuarioId: string;
}

/** Marcas que não podem aparecer na resposta. */
export const FITID_SECRETO = 'FITID-SECRETO';
export const DOCUMENTO_DO_EXTRATO = 'DOC-DO-EXTRATO';

export const novaLinha = (dados: Partial<LinhaCrua> = {}): LinhaCrua => ({
  id: randomUUID(),
  data: '2026-12-10',
  centavos: -10_000,
  descricao: 'PIX',
  situacao: 'pendente',
  ...dados,
});

export const novaMovimentacao = (dados: Partial<MovimentacaoCrua> = {}): MovimentacaoCrua => ({
  id: randomUUID(),
  data: '2026-12-10',
  centavos: -10_000,
  tipo: (dados.centavos ?? -1) < 0 ? 'tarifa' : 'rendimento',
  pessoaId: null,
  estornoDe: null,
  conciliada: false,
  ...dados,
});

export const novaParcelaCrua = (
  dados: Partial<ParcelaCrua> & Pick<ParcelaCrua, 'pessoaId'>,
): ParcelaCrua => ({
  id: randomUUID(),
  tituloId: randomUUID(),
  tipo: 'pagar',
  valor: 10_000,
  baixado: 0,
  vencimento: '2026-12-10',
  agendada: null,
  multa: 0,
  juros: 0,
  desconto: 0,
  descontoAte: null,
  status: 'aberta',
  statusDoTitulo: 'aberto',
  ...dados,
});

export const vezes = <T>(quantas: number, fazer: (indice: number) => T): T[] =>
  Array.from({ length: quantas }, (_, indice) => fazer(indice));

async function gravarLinhas(x: pg.PoolClient, d: Destino, linhas: readonly LinhaCrua[]): Promise<void> {
  await x.query(
    `insert into extrato_linhas (id, organizacao_id, conta_id, importacao_id, posicao, data, valor, descricao,
                                 documento, fitid, impressao_digital, ocorrencia, anulada_em)
     select l.id, $1::uuid, $2::uuid, $3::uuid, row_number() over (), l.data, l.centavos / 100.0, l.descricao,
            $5, $6 || '-' || l.id, encode(sha256(convert_to(l.id::text, 'UTF8')), 'hex'), 1,
            case when l.situacao = 'anulada' then now() end
       from jsonb_to_recordset($4::jsonb) as l(id uuid, data date, centavos bigint, descricao text, situacao text)`,
    [d.empresa, d.contaId, randomUUID(), JSON.stringify(linhas), DOCUMENTO_DO_EXTRATO, FITID_SECRETO],
  );
}

async function gravarLivro(
  x: pg.PoolClient,
  d: Destino,
  movimentacoes: readonly MovimentacaoCrua[],
): Promise<void> {
  await x.query(
    `insert into movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao,
                                origem, chave_idempotencia, criado_por, pessoa_id, estorno_de_id, par_id)
     select m.id, $1::uuid, $2::uuid, m.data, abs(m.centavos) / 100.0,
            case when m.centavos < 0 then 'saida' else 'entrada' end, m.tipo, 'Lançamento', 'manual', m.id::text,
            $3::uuid, m."pessoaId", m."estornoDe",
            case when m.tipo = 'transferencia' then gen_random_uuid() end
       from jsonb_to_recordset($4::jsonb)
         as m(id uuid, data date, centavos bigint, tipo text, "pessoaId" uuid, "estornoDe" uuid)`,
    [d.empresa, d.contaId, d.usuarioId, JSON.stringify(movimentacoes)],
  );
}

async function gravarTitulos(x: pg.PoolClient, d: Destino, parcelas: readonly ParcelaCrua[]): Promise<void> {
  await x.query(
    `with p as (select * from jsonb_to_recordset($3::jsonb)
                  as p(id uuid, "tituloId" uuid, tipo text, valor bigint, baixado bigint, vencimento date,
                       agendada date, multa bigint, juros bigint, desconto bigint, "descontoAte" date,
                       status text, "statusDoTitulo" text, "pessoaId" uuid)),
          t as (insert into titulos (id, organizacao_id, tipo, status, pessoa_id, descricao, competencia,
                                     valor_total, criado_por, cancelado_motivo)
                select "tituloId", $1::uuid, tipo, "statusDoTitulo", "pessoaId", 'Título', '2026-12-01',
                       valor / 100.0, $2::uuid, case when "statusDoTitulo" = 'cancelado' then 'Engano' end from p)
     insert into parcelas (id, organizacao_id, titulo_id, numero, valor, valor_baixado, vencimento,
                           data_programada, multa_pct, juros_mes_pct, desconto_valor, desconto_ate, status)
     select id, $1, "tituloId", 1, valor / 100.0, baixado / 100.0, vencimento, agendada, multa / 100.0,
            juros / 100.0, desconto / 100.0, "descontoAte", status from p`,
    [d.empresa, d.usuarioId, JSON.stringify(parcelas)],
  );
}

/** Muitas parcelas a pagar em aberto, de R$ 0,01 a R$ 7,00, espalhadas por 340 dias de 2026. */
export async function encherDeParcelas(
  x: pg.PoolClient,
  { empresa, pessoaId, usuarioId }: Omit<Destino, 'contaId'> & { readonly pessoaId: string },
  quantas: number,
): Promise<void> {
  await x.query(
    `with t as (insert into titulos (id, organizacao_id, tipo, status, pessoa_id, descricao, competencia,
                                     valor_total, criado_por)
                select gen_random_uuid(), $1, 'pagar', 'aberto', $2, 'Volume ' || g, '2026-12-01',
                       (g % 700 + 1) / 100.0, $3 from generate_series(1, ${String(quantas)}) g
                returning id, valor_total)
     insert into parcelas (id, organizacao_id, titulo_id, numero, valor, vencimento, status, multa_pct,
                           juros_mes_pct)
     select gen_random_uuid(), $1, id, 1, valor_total,
            date '2026-01-01' + (row_number() over ())::int % 340, 'aberta', 2, 1 from t`,
    [empresa, pessoaId, usuarioId],
  );
}

/** Uma conciliação ativa só, com todas as linhas e movimentações marcadas. */
async function gravarConciliadas(
  x: pg.PoolClient,
  d: Destino,
  { linhas, movimentacoes }: Pick<Carga, 'linhas' | 'movimentacoes'>,
): Promise<void> {
  await x.query(
    `with c as (insert into conciliacoes (id, organizacao_id, conta_id, status, criada_por)
                values (gen_random_uuid(), $1, $2, 'ativa', $3) returning id)
     insert into conciliacao_itens (id, organizacao_id, conciliacao_id, conta_id, extrato_linha_id,
                                    movimentacao_id, ativo)
     select gen_random_uuid(), $1, c.id, $2, i.linha, i.mov, true
       from c cross join (select unnest($4::uuid[]) as linha, null::uuid as mov
                          union all select null, unnest($5::uuid[])) i`,
    [
      d.empresa,
      d.contaId,
      d.usuarioId,
      linhas.filter(({ situacao }) => situacao === 'conciliada').map(({ id }) => id),
      movimentacoes.filter(({ conciliada }) => conciliada).map(({ id }) => id),
    ],
  );
}

export async function carregar(
  destino: Destino,
  { linhas = [], movimentacoes = [], parcelas = [] }: Partial<Carga>,
): Promise<void> {
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    await gravarLinhas(x, destino, linhas);
    await gravarLivro(x, destino, movimentacoes);
    await gravarTitulos(x, destino, parcelas);
    await gravarConciliadas(x, destino, { linhas, movimentacoes });
  });
}

/**
 * Para o `afterAll` de quem grava título direto. Eles não têm rateio nem baixa no livro, o que nenhuma rota
 * produz, e outro arquivo no mesmo banco confere se tudo soma (`livro-e-parcelas.int.test.ts`).
 */
export async function apagarTitulosDiretos(): Promise<void> {
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    // Sem isto, a estatística de antes da carga leva a um plano que varre a tabela a cada título.
    await x.query('analyze titulos, titulo_rateios, parcelas');
    await x.query(
      `with sem_rateio as (delete from titulos t
                            where not exists (select from titulo_rateios r where r.titulo_id = t.id)
                           returning t.id)
       delete from parcelas p using sem_rateio s where p.titulo_id = s.id`,
    );
  });
}

/** Os mesmos dados com outros ids, para pôr na conta ou na empresa ao lado. */
export function copiaDa(carga: Carga, pessoas: ReadonlyMap<string, string> = new Map()): Carga {
  const ids = new Map(carga.movimentacoes.map(({ id }) => [id, randomUUID()]));
  const pessoaDe = (id: string): string => pessoas.get(id) ?? id;
  return {
    linhas: carga.linhas.map((linha) => ({ ...linha, id: randomUUID() })),
    movimentacoes: carga.movimentacoes.map((m) => ({
      ...m,
      id: ids.get(m.id) ?? randomUUID(),
      pessoaId: m.pessoaId === null ? null : pessoaDe(m.pessoaId),
      estornoDe: m.estornoDe === null ? null : (ids.get(m.estornoDe) ?? null),
    })),
    parcelas: carga.parcelas.map((p) => ({
      ...p,
      id: randomUUID(),
      tituloId: randomUUID(),
      pessoaId: pessoaDe(p.pessoaId),
    })),
  };
}
