// S6.3 · a conta com movimentação no livro, pela rota (D48 c, RN-01): saldo inicial, data de corte e tipo não
// mudam, `emUso` não vaza entre empresas e a corrida com o lançamento nunca dá 500.
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import {
  app as conexoes,
  comoApp,
  dono,
  encerrarPools,
  esperarBloqueio,
  esperarQuemEspera,
  iniciarComo,
  inserirAnalitica,
  inserirPessoa,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import type { EmpresaDeTitulos } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { classificado, estornoDe, gravar, lancar } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, erroDe, novaApp, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { cenario } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  alterar,
  auditoriasDa,
  CAIXA,
  contaDe,
  criada,
  linhaDa,
  ListaResposta,
  listar,
  obter,
  TRIO,
} from './cenario-de-contas.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

interface Cena {
  readonly app: Express;
  readonly sessao: SessaoWeb;
  /** A empresa da sessão, como o livro a grava, com a conta criada pela rota. */
  readonly livro: EmpresaDeTitulos;
}

async function cena(): Promise<Cena> {
  const app = novaApp();
  const { empresa: organizacaoId, ator, sessao } = await cenario(app);
  const conta = await criada(app, sessao, { ...CAIXA, saldoInicial: '100.00' });
  const livro = {
    organizacaoId,
    usuarioId: ator.usuarioId,
    pessoaId: await inserirPessoa({ organizacaoId, ehFornecedor: true }),
    categoriaId: await inserirAnalitica({ organizacaoId }),
    contaId: conta.id,
  };
  return { app, sessao, livro };
}

const TARIFA = classificado({ valor: '10.00' });
const patch = async ({ app, sessao, livro }: Cena, corpo: object): Promise<Response> =>
  alterar(app, sessao, livro.contaId).send({ versao: 1, ...corpo });

const PROTEGIDOS: readonly (readonly [campo: string, corpo: object])[] = [
  ['saldoInicial', { saldoInicial: '50.00' }],
  ['dataSaldoInicial', { dataSaldoInicial: '2026-11-30' }],
  ['tipo', { tipo: 'banco', ...TRIO }],
];

describe('PATCH /contas/:id da conta com movimentação', () => {
  it.each(PROTEGIDOS)('RN-01: %s → 422 conta_em_uso e nada muda', async (campo, corpo) => {
    const c = await cena();
    await lancar(c.livro, TARIFA);
    const antes = await linhaDa(c.livro.contaId);

    const resposta = await patch(c, corpo);

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta)).toMatchObject({ codigo: 'conta_em_uso', detalhes: { campos: [campo] } });
    expect(await linhaDa(c.livro.contaId)).toEqual(antes);
    expect(await auditoriasDa(c.livro.contaId)).toHaveLength(1);
  });

  it('o nome segue editável, e o saldo do livro fica', async () => {
    const c = await cena();
    await lancar(c.livro, TARIFA);
    const resposta = await patch(c, { nome: 'Caixa do balcão' });
    expect(resposta.status).toBe(200);
    expect(contaDe(resposta)).toMatchObject({ nome: 'Caixa do balcão', emUso: true, saldoAtual: '90.00' });
  });

  it('só com movimentação estornada, continua em uso', async () => {
    const c = await cena();
    const original = { ...TARIFA, id: randomUUID() };
    await lancar(c.livro, original);
    await lancar(c.livro, estornoDe({ ...original, sentido: 'saida' }));
    const resposta = await patch(c, { saldoInicial: '50.00' });
    expect(erroDe(resposta).codigo).toBe('conta_em_uso');
    expect(await linhaDa(c.livro.contaId)).toMatchObject({ saldo_inicial: '100.00', saldo_atual: '100.00' });
  });

  it('sem movimentação, muda tudo', async () => {
    const c = await cena();
    const tudo = {
      nome: 'Itaú',
      saldoInicial: '50.00',
      dataSaldoInicial: '2026-11-30',
      tipo: 'banco',
      ...TRIO,
    };
    const resposta = await patch(c, tudo);
    expect(resposta.status).toBe(200);
    expect(contaDe(resposta)).toMatchObject({ ...tudo, saldoAtual: '50.00', emUso: false });
  });
});

describe('emUso no GET e na lista', () => {
  it('verdadeiro só na conta com movimentação, sem vazar entre empresas', async () => {
    const [a, b] = [await cena(), await cena()];
    const semUso = await criada(a.app, a.sessao, { ...CAIXA, nome: 'Sem uso' });
    await lancar(a.livro, TARIFA);

    const usoNaLista = async ({ app, sessao }: Cena): Promise<unknown> =>
      ListaResposta.parse((await listar(app, sessao)).body).dados.map(({ id, emUso }) => [id, emUso]);

    expect(contaDe(await obter(a.app, a.sessao, a.livro.contaId)).emUso).toBe(true);
    expect(contaDe(await obter(a.app, a.sessao, semUso.id)).emUso).toBe(false);
    expect(await usoNaLista(a)).toEqual([
      [a.livro.contaId, true],
      [semUso.id, false],
    ]);
    expect(await usoNaLista(b)).toEqual([[b.livro.contaId, false]]);
    expect((await obter(b.app, b.sessao, a.livro.contaId)).status).toBe(404);
  });
});

describe('corrida: lançar × PATCH do saldo inicial', () => {
  it('o lançamento primeiro: o PATCH espera e recebe 422 conta_em_uso', async () => {
    const c = await cena();
    const conexao = await conexoes.connect();
    try {
      await iniciarComo(conexao, c.livro);
      await gravar(c.livro, [TARIFA], conexao);
      const { rows } = await conexao.query<{ pid: number }>('select pg_backend_pid() as pid');
      const pedido = patch(c, { saldoInicial: '50.00' });
      await esperarQuemEspera(rows[0]?.pid ?? 0);
      await conexao.query('commit');
      const resposta = await pedido;
      expect(resposta.status).toBe(422);
      expect(erroDe(resposta).codigo).toBe('conta_em_uso');
      expect(await linhaDa(c.livro.contaId)).toMatchObject({ saldo_inicial: '100.00', saldo_atual: '90.00' });
    } finally {
      conexao.release(true);
    }
  });

  it('o PATCH primeiro: grava, e o lançamento espera e soma sobre o saldo novo', async () => {
    const c = await cena();
    const pausa = await dono.connect();
    try {
      await pausa.query('begin');
      const { rows } = await pausa.query<{ pid: number }>(
        'select pg_backend_pid() as pid from contas_financeiras where id = $1 for update',
        [c.livro.contaId],
      );
      const pedido = patch(c, { saldoInicial: '50.00' });
      await esperarQuemEspera(rows[0]?.pid ?? 0);
      const lancamento = comoApp(c.livro, async (conexao) => {
        const { rows: minha } = await conexao.query<{ pid: number }>('select pg_backend_pid() as pid');
        const gravacao = gravar(c.livro, [TARIFA], conexao);
        await esperarBloqueio(minha[0]?.pid ?? 0);
        await pausa.query('commit');
        return gravacao;
      });
      expect((await pedido).status).toBe(200);
      expect(await lancamento).toHaveLength(1);
      expect(await linhaDa(c.livro.contaId)).toMatchObject({ saldo_inicial: '50.00', saldo_atual: '40.00' });
    } finally {
      pausa.release(true);
    }
  });
});
