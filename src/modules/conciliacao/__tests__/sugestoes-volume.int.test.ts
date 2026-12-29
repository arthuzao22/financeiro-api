// S7.6 · 200.000 linhas e 200.000 movimentações na conta, metade conciliada, e 50.000 parcelas em aberto, com a
// estatística do Postgres de antes de tudo isso entrar (o pior caso) e depois com a certa. O limite de tempo é
// folgado: pega plano que explode com o volume, não máquina lenta.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import {
  type Cena,
  conciliarPar,
  noExtrato,
  novaCenaDeConciliacao,
  novaParcela,
  pagamento,
  pagina,
  tudo,
} from './apoio-das-sugestoes.js';
import { apagarTitulosDiretos } from './carga-direta.js';

const VOLUME = 200_000;
const PARCELAS = 50_000;
const LIMITE_MS = 5_000;
/** 200 dias e valores diferentes: cerca de 2 s sozinha, 5 a 8 s com a suíte toda. O prazo da consulta é 15 s. */
const LIMITE_ESPALHADA_MS = 10_000;
const TABELAS = [
  'extrato_linhas',
  'movimentacoes',
  'conciliacoes',
  'conciliacao_itens',
  'titulos',
  'parcelas',
  'pessoas',
];
const app = novaApp();
let cena: Cena;

/** Linhas iguais às movimentações: 700 valores em 340 dias; as pares, conciliadas entre si. */
async function encher({ empresa, contaId, usuarioId, pessoaId }: Cena, importacaoId: string): Promise<void> {
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    await x.query(
      `create temp table volume on commit drop as
       select g, gen_random_uuid() as linha, gen_random_uuid() as mov, date '2026-01-01' + g % 340 as dia,
              (g % 700 + 1) / 100.0 as valor from generate_series(1, ${String(VOLUME)}) g`,
    );
    await x.query(
      `insert into extrato_linhas (id, organizacao_id, conta_id, importacao_id, posicao, data, valor, descricao,
                                   impressao_digital, ocorrencia)
       select linha, $1, $2::uuid, $3, g + 10, dia, -valor, 'PIX ' || g,
              encode(sha256(convert_to($2::uuid::text || g, 'UTF8')), 'hex'), 1 from volume`,
      [empresa, contaId, importacaoId],
    );
    await x.query(
      `insert into movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao,
                                  origem, chave_idempotencia, criado_por, pessoa_id)
       select mov, $1, $2, dia, valor, 'saida', 'pagamento', 'Compra ' || g, 'manual', 'volume ' || g, $3, $4
         from volume`,
      [empresa, contaId, usuarioId, pessoaId],
    );
    await x.query(
      `with c as (insert into conciliacoes (id, organizacao_id, conta_id, status, criada_por)
                  values (gen_random_uuid(), $1, $2, 'ativa', $3) returning id)
       insert into conciliacao_itens (id, organizacao_id, conciliacao_id, conta_id, extrato_linha_id,
                                      movimentacao_id, ativo)
       select gen_random_uuid(), $1, c.id, $2, i.linha, i.mov, true
         from c, volume v
        cross join lateral (values (v.linha, null::uuid), (null::uuid, v.mov)) i(linha, mov)
        where v.g % 2 = 0`,
      [empresa, contaId, usuarioId],
    );
    await x.query(
      `with t as (insert into titulos (id, organizacao_id, tipo, status, pessoa_id, descricao, competencia,
                                       valor_total, criado_por)
                  select gen_random_uuid(), $1, 'pagar', 'aberto', $2, 'Volume ' || g, '2026-12-01',
                         (g % 700 + 1) / 100.0, $3 from generate_series(1, ${String(PARCELAS)}) g
                  returning id, valor_total)
       insert into parcelas (id, organizacao_id, titulo_id, numero, valor, vencimento, status, multa_pct,
                             juros_mes_pct)
       select gen_random_uuid(), $1, id, 1, valor_total,
              date '2026-01-01' + (row_number() over ())::int % 340, 'aberta', 2, 1 from t`,
      [empresa, pessoaId, usuarioId],
    );
  });
}

/** A melhor de duas: a máquina ocupada atrasa uma medida, o plano ruim atrasa as duas. */
async function medir(consulta: object): Promise<number> {
  const medidas: number[] = [];
  for (let i = 0; i < 2; i += 1) {
    const inicio = performance.now();
    await pagina(cena, consulta);
    medidas.push(performance.now() - inicio);
  }
  return Math.min(...medidas);
}

async function todasRapidas(estatistica: string, limiteMs = LIMITE_MS): Promise<void> {
  const { meta } = await pagina(cena, { limite: 200 });
  const medidas = {
    primeira50: await medir({ limite: 50 }),
    primeira200: await medir({ limite: 200 }),
    ...(meta.proximoCursor !== null && {
      segunda200: await medir({ limite: 200, cursor: meta.proximoCursor }),
    }),
  };
  process.stdout.write(`${estatistica}: ${JSON.stringify(medidas)}\n`);
  expect(Math.max(...Object.values(medidas))).toBeLessThan(limiteMs);
}

beforeAll(async () => {
  for (const tabela of TABELAS) await dono.query(`alter table ${tabela} set (autovacuum_enabled = false)`);
  cena = await novaCenaDeConciliacao(app);
  const [semente = ''] = await noExtrato(cena, [{ centavos: -1_000_000n }, { centavos: -1_000_001n }]);
  await conciliarPar(cena, semente, await pagamento(cena, 1_000_000n));
  await novaParcela(cena, { tipo: 'pagar', centavos: 1_000_000n, dia: 10 });
  await dono.query(`analyze ${TABELAS.join(', ')}`);
  const { rows } = await dono.query<{ importacao_id: string }>(
    'select importacao_id from extrato_linhas where id = $1',
    [semente],
  );
  await encher(cena, rows[0]?.importacao_id ?? '');
}, 120_000);

afterAll(async () => {
  await apagarTitulosDiretos();
  for (const tabela of TABELAS) await dono.query(`alter table ${tabela} reset (autovacuum_enabled)`);
  await dono.query(`analyze ${TABELAS.join(', ')}`);
  await encerrarTudo();
  await encerrarPools();
}, 60_000);

describe('conta grande', () => {
  it('com a estatística velha', async () => todasRapidas('velha'), 60_000);

  it('com a estatística certa', async () => {
    await dono.query(`analyze ${TABELAS.join(', ')}`);
    await todasRapidas('certa');
  }, 60_000);

  it('página com dias espalhados pelo ano todo e quase tudo conciliado', async () => {
    await comoDonoEmTransacao(async (x) => {
      await x.query(`set local session_replication_role = 'replica'`);
      await x.query(
        `update extrato_linhas set anulada_em = now()
          where conta_id = $1 and posicao % 2 = 1 and posicao % 501 <> 0`,
        [cena.contaId],
      );
    });
    await todasRapidas('espalhada', LIMITE_ESPALHADA_MS);
  }, 120_000);
});

describe('limite de pares', () => {
  it('muitas iguais: a linha avisa e vem sem sugestões; as outras seguem, em qualquer página', async () => {
    const iguais = await novaCenaDeConciliacao(app);
    await novaParcela(iguais, { tipo: 'pagar', centavos: 500n, dia: 10 });
    await pagamento(iguais, 700n);
    await pagamento(iguais, 500n);
    const linhas = Array.from({ length: 600 }, () => ({ centavos: -500n }));
    await noExtrato(iguais, [...linhas, { centavos: -700n, dia: 12 }]);
    const antes = await tudo(iguais, 200);
    expect(antes.itens.every(({ candidatasDemais }) => !candidatasDemais)).toBe(true);
    await noExtrato(iguais, [...linhas, { centavos: -500n, dia: 14 }]);

    const { itens } = await tudo(iguais, 200);
    const doDia = (dia: string): typeof itens => itens.filter(({ linha }) => linha.data === dia);
    expect(doDia('2026-12-10')).toHaveLength(1_200);
    for (const { candidatasDemais, sugestoes } of doDia('2026-12-10')) {
      expect([candidatasDemais, sugestoes.length]).toEqual([true, 0]);
    }
    expect(doDia('2026-12-12')[0]?.sugestoes[0]?.confianca).toBe('media');
    expect(doDia('2026-12-14')[0]?.candidatasDemais).toBe(false);
    expect((await tudo(iguais, 150)).itens).toEqual(itens);
  }, 120_000);

  it('a página para em um milhão de pares e o cursor segue daí, sem pular nem repetir linha', async () => {
    const cheia = await novaCenaDeConciliacao(app);
    const { empresa, contaId, usuarioId, pessoaId } = cheia;
    await comoDonoEmTransacao(async (x) => {
      await x.query(`set local session_replication_role = 'replica'`);
      await x.query(
        `insert into movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao,
                                    origem, chave_idempotencia, criado_por, pessoa_id)
         select gen_random_uuid(), $1, $2, date '2026-12-10', 1 + g % 5, 'saida', 'pagamento', 'Compra', 'manual',
                'cheia ' || g, $3, $4 from generate_series(1, 4500) g`,
        [empresa, contaId, usuarioId, pessoaId],
      );
    });
    await noExtrato(
      cheia,
      Array.from({ length: 4_500 }, (_, i) => ({ centavos: BigInt((i % 5) + 1) * -100n, dia: 10 })),
    );
    const lidas: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 5; i += 1) {
      const inicio = performance.now();
      const lida = await pagina(cheia, { limite: 200, ...(cursor !== null && { cursor }) });
      process.stdout.write(`pares no limite: ${String(performance.now() - inicio)}\n`);
      expect(lida.dados.length).toBeGreaterThan(0);
      expect(lida.dados.length).toBeLessThan(200);
      expect(lida.dados.every(({ sugestoes }) => sugestoes.length === 5)).toBe(true);
      lidas.push(...lida.dados.map(({ linha }) => linha.id));
      cursor = lida.meta.proximoCursor;
    }
    const { rows } = await dono.query<{ id: string }>(
      'select id from extrato_linhas where conta_id = $1 order by data desc, id desc limit $2',
      [contaId, lidas.length],
    );
    expect(lidas).toEqual(rows.map(({ id }) => id));
  }, 60_000);
});
