// S7.F3 (QA) · um livro de qualquer tamanho gravado direto pelo dono, sem gatilhos: baixas com pessoa e título,
// avulsas classificadas, estornos, um título de 360 parcelas pagas e uma baixa que paga 200 títulos.
import type pg from 'pg';
import { z } from 'zod';
import { comoDonoEmTransacao } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import type { Cena } from '../../conciliacao/__tests__/apoio-das-sugestoes.js';

const PESSOAS = 5_000;
const PARCELAS_DO_GRANDE = 360;
const TITULOS_DA_MULTIPLA = 200;

export interface LivroCheio {
  /** 360 parcelas, cada uma paga por uma baixa. */
  readonly tituloGrande: string;
  /** Um dos 200 pagos pela mesma baixa. */
  readonly tituloDaMultipla: string;
  /** Com poucas dezenas de parcelas, todas pagas. */
  readonly pessoaRara: string;
}

type Parametros = readonly [string, string, string, string];

/**
 * De cada dez, seis baixas, três tarifas e o estorno de uma delas. O título das últimas 360 baixas é o mesmo.
 */
const sorteio = (quantas: number): string => `
  create temp table livro on commit drop as
  select g, gen_random_uuid() as mov, gen_random_uuid() as titulo, gen_random_uuid() as parcela,
         gen_random_uuid() as linha, g % 10 as caso, date '2026-01-01' + g % 340 as dia,
         (g % 700 + 1) / 100.0 as valor
    from generate_series(1, ${String(quantas)}) g`;

const PESSOAS_DO_LIVRO = `
  create temp table gente on commit drop as
  select n, gen_random_uuid() as id from generate_series(0, ${String(PESSOAS - 1)}) n`;

async function prepararSorteio(x: pg.PoolClient, empresa: string, quantas: number): Promise<void> {
  await x.query(sorteio(quantas));
  await x.query(PESSOAS_DO_LIVRO);
  await x.query('create index on livro (g)');
  await x.query(
    `update livro set titulo = (select titulo from livro order by g desc limit 1)
      where g in (select g from livro where caso < 6 order by g desc limit ${String(PARCELAS_DO_GRANDE)})`,
  );
  await x.query('analyze livro, gente');
  await x.query(
    `insert into pessoas (id, organizacao_id, tipo_pessoa, nome, eh_fornecedor)
     select id, $1, 'pj', 'Fornecedor ' || n, true from gente`,
    [empresa],
  );
}

/** A pessoa é a do título: no grande, a mesma nas 360. */
const BAIXAS = `
  select l.*, p.id as pessoa, row_number() over (partition by l.titulo order by l.g) as numero
    from (select l.*, min(g) over (partition by titulo) as primeiro from livro l where caso < 6) l
    join gente p on p.n = l.primeiro % ${String(PESSOAS)}`;

async function gravarTitulos(x: pg.PoolClient, parametros: Parametros): Promise<void> {
  const [empresa, , usuarioId, categoriaId] = parametros;
  await x.query(`create temp table baixas on commit drop as ${BAIXAS}`);
  await x.query(
    `insert into titulos (id, organizacao_id, tipo, status, pessoa_id, descricao, competencia, valor_total,
                          criado_por)
     select titulo, $1, 'pagar', 'liquidado', pessoa, 'Compra ' || min(g), '2026-12-01', sum(valor), $2::uuid
       from baixas group by titulo, pessoa`,
    [empresa, usuarioId],
  );
  await x.query(
    `insert into titulo_rateios (id, organizacao_id, titulo_id, categoria_id, valor)
     select gen_random_uuid(), $1, titulo, $2, sum(valor) from baixas group by titulo`,
    [empresa, categoriaId],
  );
  await x.query(
    `insert into parcelas (id, organizacao_id, titulo_id, numero, valor, valor_baixado, vencimento, status)
     select parcela, $1, titulo, numero, valor, valor, dia, 'liquidada' from baixas`,
    [empresa],
  );
}

/** O estorno é o da tarifa logo antes dele. */
async function gravarMovimentacoes(x: pg.PoolClient, parametros: Parametros): Promise<void> {
  const [empresa, contaId, usuarioId, categoriaId] = parametros;
  await x.query(
    `insert into movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao, origem,
                                chave_idempotencia, criado_por, pessoa_id, estorno_de_id)
     select l.mov, $1, $2, l.dia, coalesce(o.valor, l.valor), case when o.g is null then 'saida' else 'entrada' end,
            case when b.g is not null then 'pagamento' when o.g is not null then 'estorno' else 'tarifa' end,
            'Lançamento ' || l.g, 'manual', 'livro cheio ' || l.g, $3, b.pessoa, o.mov
       from livro l
       left join baixas b on b.g = l.g
       left join livro o on l.caso = 9 and o.g = l.g - 1`,
    [empresa, contaId, usuarioId],
  );
  await x.query(
    `insert into movimentacao_alocacoes (id, organizacao_id, movimentacao_id, parcela_id, principal)
     select gen_random_uuid(), $1, mov, parcela, valor from baixas`,
    [empresa],
  );
  await x.query(
    `insert into movimentacao_classificacoes (id, organizacao_id, movimentacao_id, componente, categoria_id, valor)
     select gen_random_uuid(), $1, mov, 'valor', $2, valor from livro where caso between 6 and 8`,
    [empresa, categoriaId],
  );
}

/** Uma baixa a mais, a mais nova do livro, que paga também os 200 primeiros títulos. */
async function pagarVarios(x: pg.PoolClient, [empresa, contaId, usuarioId]: Parametros): Promise<void> {
  await x.query(
    `with pagas as (select parcela, valor, pessoa from baixas where primeiro = g order by g
                     limit ${String(TITULOS_DA_MULTIPLA)}),
          m as (insert into movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao,
                                           origem, chave_idempotencia, criado_por, pessoa_id)
                select gen_random_uuid(), $1, $2, '2026-12-31', sum(valor), 'saida', 'pagamento', 'Vários', 'manual',
                       'livro cheio, vários', $3, (array_agg(pessoa))[1] from pagas returning id)
     insert into movimentacao_alocacoes (id, organizacao_id, movimentacao_id, parcela_id, principal)
     select gen_random_uuid(), $1, m.id, parcela, valor from pagas, m`,
    [empresa, contaId, usuarioId],
  );
}

/** Uma linha do extrato por baixa; a metade, conciliada com ela. */
async function gravarExtrato(x: pg.PoolClient, [empresa, contaId, usuarioId]: Parametros): Promise<void> {
  await x.query(
    `insert into extrato_linhas (id, organizacao_id, conta_id, importacao_id, posicao, data, valor, descricao,
                                 impressao_digital, ocorrencia)
     select linha, $1, $2::uuid, gen_random_uuid(), 1, dia, -valor, 'PIX ' || g,
            encode(sha256(convert_to($2::uuid::text || g, 'UTF8')), 'hex'), 1 from baixas`,
    [empresa, contaId],
  );
  await x.query(
    `with c as (insert into conciliacoes (id, organizacao_id, conta_id, status, criada_por)
                values (gen_random_uuid(), $1, $2, 'ativa', $3) returning id)
     insert into conciliacao_itens (id, organizacao_id, conciliacao_id, conta_id, extrato_linha_id, movimentacao_id,
                                    ativo)
     select gen_random_uuid(), $1, c.id, $2, i.linha, i.mov, true
       from c, baixas b
      cross join lateral (values (b.linha, null::uuid), (null::uuid, b.mov)) i(linha, mov)
      where b.caso % 2 = 0`,
    [empresa, contaId, usuarioId],
  );
}

const Cheio = z.tuple([
  z.object({ tituloGrande: z.uuid(), tituloDaMultipla: z.uuid(), pessoaRara: z.uuid() }),
]);

export async function encherOLivro(x: pg.PoolClient, cena: Cena, quantas: number): Promise<LivroCheio> {
  const parametros = [cena.empresa, cena.contaId, cena.usuarioId, cena.categoriaId] as const;
  await prepararSorteio(x, cena.empresa, quantas);
  await gravarTitulos(x, parametros);
  await gravarMovimentacoes(x, parametros);
  await pagarVarios(x, parametros);
  await gravarExtrato(x, parametros);
  const { rows } = await x.query(
    `select (select titulo from livro where caso < 6 order by g desc limit 1) as "tituloGrande",
            (select titulo from baixas where primeiro = g order by g limit 1) as "tituloDaMultipla",
            (select id from gente where n = 1) as "pessoaRara"`,
  );
  return Cheio.parse(rows)[0];
}

/**
 * O livro gravado direto não fecha com o saldo nem passou pelos gatilhos: nada disto pode ficar para os outros. Sem o
 * rateio, `apagarTitulosDiretos` leva os títulos também.
 */
export async function limparOLivro({ empresa }: Cena): Promise<void> {
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    for (const tabela of [
      'conciliacao_itens',
      'conciliacoes',
      'extrato_linhas',
      'importacao_linhas',
      'importacoes_extrato',
      'movimentacao_classificacoes',
      'movimentacao_alocacoes',
      'movimentacoes',
      'titulo_rateios',
    ]) {
      await x.query(`delete from ${tabela} where organizacao_id = $1`, [empresa]);
    }
    await x.query(`delete from pessoas where organizacao_id = $1 and nome like 'Fornecedor %'`, [empresa]);
    await x.query('update contas_financeiras set saldo_atual = saldo_inicial where organizacao_id = $1', [
      empresa,
    ]);
  });
}
