// S6.2b · migration 08b titulos_sob_baixa (docs/04 P13; RN-04, RN-13): valor_baixado é o principal das
// alocações de movimentação sem estorno, conferido no COMMIT pelos três lados (parcela, alocação, estorno);
// saldo_atual só muda pelo livro ou pelo saldo inicial; created_at do livro é do banco; e a migration não
// passa sobre dado incoerente.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { lancarAte, parcelaAcompanhaOLivro } from './cenario-de-baixas.js';
import {
  comoApp,
  comoDonoEmTransacao,
  dono,
  encerrarPools,
  type Executor,
  inserirConta,
} from './cenario-de-cadastros.js';
import { baixarParcela, completoDa, levarTituloA } from './cenario-de-titulos.js';
import {
  criarEmpresaDoLivro,
  type EmpresaDoLivro,
  estornoDe,
  gravarSoOLivro,
  lancar,
  novaParcela,
  type NovoLancamento,
  saldoDe,
} from './cenario-do-livro.js';

afterAll(async () => {
  await encerrarPools();
});

const FORA_DO_LIVRO = {
  code: '23514',
  message: 'parcelas: valor_baixado diferente do principal das baixas não estornadas',
};
const SALDO_NA_MAO = {
  code: '42501',
  message: 'contas_financeiras: saldo_atual só muda pelo livro ou pela troca do saldo inicial',
};

let empresa: EmpresaDoLivro;
beforeEach(async () => {
  empresa = await criarEmpresaDoLivro();
});

type Escrita = (x: Executor) => Promise<unknown>;

const noApp = async (escrever: Escrita): Promise<unknown> =>
  comoApp({ organizacaoId: empresa.organizacaoId, usuarioId: empresa.usuarioId }, escrever);

async function recusaNosDois(escrever: Escrita, recusa: object): Promise<void> {
  await expect(noApp(escrever)).rejects.toMatchObject(recusa);
  const pelo = comoDonoEmTransacao(async (x) => {
    await escrever(x);
  });
  await expect(pelo).rejects.toMatchObject(recusa);
}

const pagamento = (principal: string, parcelaId = empresa.aPagar): NovoLancamento => ({
  id: randomUUID(),
  tipo: 'pagamento',
  valor: principal,
  alocacoes: [{ parcelaId, principal }],
});
const soOLivro =
  (...lancamentos: NovoLancamento[]): Escrita =>
  async (x) =>
    gravarSoOLivro(empresa, lancamentos, x);
const parcelaCom =
  (baixado: string, status: string): Escrita =>
  async (x) =>
    x.query(`update parcelas set valor_baixado = $2, status = $3 where id = $1`, [
      empresa.aPagar,
      baixado,
      status,
    ]);

async function baixadoDe(parcelaId: string): Promise<string | undefined> {
  const { rows } = await dono.query<{ v: string }>(
    `select valor_baixado::text as v from parcelas where id = $1`,
    [parcelaId],
  );
  return rows[0]?.v;
}

describe('valor_baixado = livro, no COMMIT', () => {
  it('alocação sem mudar a parcela, e parcela sem alocação → recusadas; o saldo não anda', async () => {
    await recusaNosDois(soOLivro(pagamento('10.00')), FORA_DO_LIVRO);
    await recusaNosDois(parcelaCom('10.00', 'parcial'), FORA_DO_LIVRO);
    expect(await saldoDe(empresa.contaId)).toBe('0.00');
  });

  it('um centavo de diferença → recusada; igual, passa em qualquer ordem', async () => {
    const divergente: Escrita = async (x) => {
      await soOLivro(pagamento('10.00'))(x);
      await parcelaCom('9.99', 'parcial')(x);
    };
    await recusaNosDois(divergente, FORA_DO_LIVRO);
    await noApp(async (x) => {
      await parcelaCom('10.00', 'parcial')(x);
      await soOLivro(pagamento('10.00'))(x);
    });
    expect(await baixadoDe(empresa.aPagar)).toBe('10.00');
  });

  it('encargos e desconto não entram: só o principal', async () => {
    await lancar(empresa, {
      tipo: 'pagamento',
      valor: '12.00',
      alocacoes: [{ parcelaId: empresa.aPagar, principal: '10.00', juros: '2.50', desconto: '0.50' }],
      classificacoes: [
        { componente: 'juros', valor: '2.50' },
        { componente: 'desconto', valor: '0.50' },
      ],
    });
    expect(await baixadoDe(empresa.aPagar)).toBe('10.00');
  });

  it('estorno sem devolver a parcela → recusado; devolvendo, só a outra baixa conta', async () => {
    const primeira = pagamento('10.00');
    await lancar(empresa, primeira);
    await lancar(empresa, pagamento('5.00'));
    await recusaNosDois(soOLivro(estornoDe(primeira)), FORA_DO_LIVRO);
    await recusaNosDois(parcelaCom('5.00', 'parcial'), FORA_DO_LIVRO);
    await lancar(empresa, estornoDe(primeira));
    expect(await baixadoDe(empresa.aPagar)).toBe('5.00');
  });

  it('estorno de pagamento de várias parcelas alcança todas', async () => {
    const outra = await novaParcela(empresa, 'pagar');
    const unico = {
      ...pagamento('30.00'),
      alocacoes: [
        { parcelaId: empresa.aPagar, principal: '10.00' },
        { parcelaId: outra, principal: '20.00' },
      ],
    };
    await lancar(empresa, unico);
    const soUma: Escrita = async (x) => {
      await soOLivro(estornoDe(unico))(x);
      await parcelaAcompanhaOLivro(empresa.aPagar, x);
    };
    await recusaNosDois(soUma, FORA_DO_LIVRO);
    await lancar(empresa, estornoDe(unico));
    expect([await baixadoDe(empresa.aPagar), await baixadoDe(outra)]).toEqual(['0.00', '0.00']);
  });

  it('valor_baixado por SQL direto, até o de uma parcela já paga → recusado', async () => {
    await baixarParcela(empresa.aPagar, '10.00');
    await expect(parcelaCom('0', 'aberta')(dono)).rejects.toMatchObject(FORA_DO_LIVRO);
    await expect(parcelaCom('11.00', 'parcial')(dono)).rejects.toMatchObject(FORA_DO_LIVRO);
  });
});

describe('saldo_atual pela mão do dono', () => {
  const mudar = async (sets: string): Promise<unknown> =>
    dono.query(`update contas_financeiras set ${sets} where id = $1`, [empresa.contaId]);

  it.each(['saldo_atual = 0.01', 'saldo_atual = saldo_atual - 1', `nome = 'Outra', saldo_atual = 5`])(
    '%s → recusado',
    async (sets) => {
      await expect(mudar(sets)).rejects.toMatchObject(SALDO_NA_MAO);
      expect(await saldoDe(empresa.contaId)).toBe('0.00');
    },
  );

  it('o mesmo valor, a troca do saldo inicial (mesmo citando o atual) e o livro passam', async () => {
    await mudar('saldo_atual = saldo_atual');
    await mudar('saldo_inicial = 50, saldo_atual = 999');
    expect(await saldoDe(empresa.contaId)).toBe('50.00');
    await lancar(empresa, pagamento('20.00'));
    expect(await saldoDe(empresa.contaId)).toBe('30.00');
  });
});

describe('created_at do livro', () => {
  it('a aplicação só insere as outras colunas, em todas as tabelas, inclusive como sistema', async () => {
    const { rows } = await dono.query(
      `select table_name as tabela, column_name as coluna
         from information_schema.columns c
        where table_name in ('movimentacoes', 'movimentacao_alocacoes', 'movimentacao_classificacoes')
          and table_schema = 'public'
          and not has_column_privilege('zflow_app', format('public.%I', table_name), column_name, 'INSERT')
        order by 1`,
    );
    expect(rows).toEqual([
      { tabela: 'movimentacao_alocacoes', coluna: 'created_at' },
      { tabela: 'movimentacao_classificacoes', coluna: 'created_at' },
      { tabela: 'movimentacoes', coluna: 'created_at' },
    ]);
    const datar = async (x: Executor): Promise<unknown> =>
      x.query(`insert into movimentacoes (id, created_at) values (gen_random_uuid(), '2020-01-01')`);
    const semGrant = { code: '42501', message: 'permission denied for table movimentacoes' };
    await expect(noApp(datar)).rejects.toMatchObject(semGrant);
    await expect(comoApp({ sistema: true }, datar)).rejects.toMatchObject(semGrant);
  });
});

describe('a migration sobre o que já existe', () => {
  const migration = readFileSync(
    new URL('../../../../prisma/migrations/20261223183000_titulos_sob_baixa/migration.sql', import.meta.url),
    'utf8',
  );
  const conferencia = /DO \$\$[\s\S]*?END\$\$;/.exec(migration)?.[0] ?? '';

  /**
   * Dado de antes da 08b: só existe com os gatilhos desligados, e é ele o objeto do teste. Tudo é desfeito.
   */
  async function conferirCom(estragar: Escrita): Promise<unknown> {
    const desfazer = new Error('desfazer');
    let erro: unknown = null;
    const tentativa = comoDonoEmTransacao(async (x) => {
      for (const tabela of ['titulos', 'parcelas', 'titulo_rateios']) {
        await x.query(`alter table ${tabela} disable trigger user`);
      }
      await estragar(x);
      erro = await x.query(conferencia).then(
        () => null,
        (e: unknown) => e,
      );
      throw desfazer;
    });
    await expect(tentativa).rejects.toBe(desfazer);
    return erro;
  }

  const LIVRO = 'parcelas: há valor_baixado diferente do livro';
  const TITULO = 'titulos: há título não cancelado incoerente com as parcelas ou com o rateio';
  const daParcela = `(select titulo_id from parcelas where id = $1)`;

  it.each<[string, string, string]>([
    ['baixa sem livro', `update parcelas set valor_baixado = 1, status = 'parcial' where id = $1`, LIVRO],
    ['parcelas que não somam', `update parcelas set valor = valor - 0.01 where id = $1`, TITULO],
    ['sem rateio', `delete from titulo_rateios where titulo_id = ${daParcela}`, TITULO],
    ['liquidado sem baixa', `update titulos set status = 'liquidado' where id = ${daParcela}`, TITULO],
  ])('%s → a migration para', async (_caso, sql, message) => {
    const erro = await conferirCom(async (x) => x.query(sql, [empresa.aPagar]));
    expect(erro).toMatchObject({ message });
  });

  it('título com baixa em aprovação → para; tudo coerente (parcial, liquidado, cancelado) → segue', async () => {
    const { id, parcelas } = await completoDa(empresa);
    await baixarParcela(parcelas[0] ?? '', '1.00');
    await levarTituloA((await completoDa(empresa)).id, 'liquidado');
    const emAprovacao = `update titulos set status = 'aguardando_aprovacao' where id = $1`;
    expect(await conferirCom(async (x) => x.query(emAprovacao, [id]))).toMatchObject({ message: TITULO });
    expect(await conferirCom(async () => Promise.resolve())).toBeNull();
  });
});

describe('catálogo da 08b', () => {
  it('funções do dono, com search_path fixo, que ninguém executa direto', async () => {
    const { rows } = await dono.query(
      `select proname as nome, prosecdef as definer, proconfig as config,
              has_function_privilege('zflow_app', oid, 'EXECUTE') as app
         from pg_proc where proname in ('parcelas_baixa', 'contas_financeiras_saldo_do_livro',
                                        'valor_baixado_do_livro', 'titulo_coerente', 'titulos_proteger')
        order by proname`,
    );
    const esperado = { definer: true, config: ['search_path=pg_catalog, public, pg_temp'], app: false };
    expect(rows).toEqual(
      [
        'contas_financeiras_saldo_do_livro',
        'parcelas_baixa',
        'titulo_coerente',
        'titulos_proteger',
        'valor_baixado_do_livro',
      ].map((nome) => ({ nome, ...esperado })),
    );
  });

  it('conta inativa: lançar a baixa segue recusado, e a parcela não muda', async () => {
    const contaId = await inserirConta({ organizacaoId: empresa.organizacaoId, ativo: false });
    const lancando = lancar(empresa, { ...pagamento('10.00'), contaId });
    await expect(lancando).rejects.toMatchObject({ code: '42501' });
    await noApp(async (x) => lancarAte(empresa.aPagar, '0', x));
    expect(await baixadoDe(empresa.aPagar)).toBe('0.00');
  });
});
