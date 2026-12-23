// S6.2 · migration 08 livro_movimentacoes: saldo_atual = saldo inicial + livro, calculado só pelo banco;
// conta e categoria em uso; corridas reais entre lançamentos, transferências e a edição da conta.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import {
  type ContextoApp,
  comoApp,
  dono,
  emCorridaComoApp,
  encerrarPools,
  inserirConta,
} from './cenario-de-cadastros.js';
import {
  classificado,
  criarEmpresaDoLivro,
  type EmpresaDoLivro,
  esperarRecusa,
  estornoDe,
  gravar,
  lancar,
  type NovoLancamento,
  recusaCom,
  saldoDe,
  transferencia,
} from './cenario-do-livro.js';

afterAll(async () => {
  await encerrarPools();
});

const contexto = ({ organizacaoId, usuarioId }: EmpresaDoLivro): ContextoApp => ({
  organizacaoId,
  usuarioId,
});
const EM_USO = recusaCom('42501', 'conta com movimentação não muda');

async function mudarConta(empresa: EmpresaDoLivro, sets: string, contaId = empresa.contaId): Promise<void> {
  await comoApp(contexto(empresa), async (c) =>
    c.query(`update contas_financeiras set ${sets} where id = $1`, [contaId]),
  );
}

describe('saldo_atual', () => {
  it('nasce igual ao saldo inicial, mesmo que o INSERT mande outro', async () => {
    const { organizacaoId } = await criarEmpresaDoLivro();
    const conta = await inserirConta({ organizacaoId, saldoInicial: '50.00', saldoAtual: '999.00' });
    expect(await saldoDe(conta)).toBe('50.00');
  });

  it('acompanha entradas, saídas e estornos, sem subir a versão', async () => {
    const empresa = await criarEmpresaDoLivro();
    const { contaId } = empresa;
    await mudarConta(empresa, 'saldo_inicial = 100.00');
    const rendimento = classificado({
      id: randomUUID(),
      tipo: 'rendimento',
      sentido: 'entrada',
      valor: '7.35',
    });
    await lancar(empresa, classificado({ valor: '10.10' }), rendimento);
    expect(await saldoDe(contaId)).toBe('97.25');
    await lancar(empresa, estornoDe(rendimento));
    expect(await saldoDe(contaId)).toBe('89.90');
    const { rows } = await dono.query(`select versao from contas_financeiras where id = $1`, [contaId]);
    expect(rows).toEqual([{ versao: 1 }]);
  });

  it('a aplicação não grava saldo_atual, nem o sistema', async () => {
    const empresa = await criarEmpresaDoLivro();
    const semPermissao = recusaCom('42501', 'permission denied');
    for (const quem of [contexto(empresa), { sistema: true }]) {
      const mudar = comoApp(quem, async (c) =>
        c.query(`update contas_financeiras set saldo_atual = 1 where id = $1`, [empresa.contaId]),
      );
      await expect(mudar).rejects.toMatchObject(semPermissao);
    }
  });

  it('lançamento recusado no COMMIT não deixa saldo', async () => {
    const empresa = await criarEmpresaDoLivro();
    await expect(lancar(empresa, { valor: '10.00' })).rejects.toMatchObject({ code: '23514' });
    expect(await saldoDe(empresa.contaId)).toBe('0.00');
  });

  it('saldo que não cabe em numeric(15,2) é recusado (22003), inteiro', async () => {
    const empresa = await criarEmpresaDoLivro();
    await mudarConta(empresa, 'saldo_inicial = 9999999999999.99');
    const entrada = classificado({ tipo: 'ajuste_saldo', sentido: 'entrada', valor: '0.01' });
    await esperarRecusa(empresa, [entrada], { code: '22003' });
    expect(await saldoDe(empresa.contaId)).toBe('9999999999999.99');
  });
});

describe('em uso', () => {
  it('conta sem movimentação: trocar o saldo inicial leva a diferença ao atual', async () => {
    const empresa = await criarEmpresaDoLivro();
    await mudarConta(empresa, `saldo_inicial = -1500.00, data_saldo_inicial = '2026-02-01'`);
    expect(await saldoDe(empresa.contaId)).toBe('-1500.00');
  });

  it.each(['saldo_inicial = 1', `data_saldo_inicial = '2026-02-01'`, `tipo = 'gateway'`])(
    'conta com movimentação recusa %s, também pelo dono',
    async (sets) => {
      const empresa = await criarEmpresaDoLivro();
      await lancar(empresa, classificado({}));
      await expect(mudarConta(empresa, sets)).rejects.toMatchObject(EM_USO);
      const peloDono = dono.query(`update contas_financeiras set ${sets} where id = $1`, [empresa.contaId]);
      await expect(peloDono).rejects.toMatchObject(EM_USO);
    },
  );

  it('conta com movimentação ainda muda de nome, regravando os mesmos valores', async () => {
    const empresa = await criarEmpresaDoLivro();
    await lancar(empresa, classificado({}));
    await mudarConta(
      empresa,
      `nome = 'Novo', tipo = 'caixa', saldo_inicial = 0, data_saldo_inicial = '2026-01-01'`,
    );
    expect(await saldoDe(empresa.contaId)).toBe('-10.00');
  });

  it('categoria usada no livro não muda natureza, nem depois do estorno', async () => {
    const empresa = await criarEmpresaDoLivro();
    const tarifa = classificado({ id: randomUUID() });
    await lancar(empresa, tarifa);
    await lancar(empresa, estornoDe(tarifa));
    const mudar = dono.query(`update categorias set natureza = 'custo' where id = $1`, [empresa.categoriaId]);
    await expect(mudar).rejects.toMatchObject({ code: '23514', constraint: 'categorias_em_uso' });
  });
});

/** Como o service fará (S6.3): trava as contas por id e só então lança. */
async function transferirTravando(empresa: EmpresaDoLivro, pernas: NovoLancamento[]): Promise<void> {
  await comoApp(contexto(empresa), async (c) => {
    await c.query(`select id from contas_financeiras where id = any($1::uuid[]) order by id for update`, [
      [empresa.contaId, empresa.outraContaId],
    ]);
    await gravar(empresa, pernas, c);
  });
}

describe('corridas', () => {
  it('20 lançamentos ao mesmo tempo na mesma conta: saldo exato', async () => {
    const empresa = await criarEmpresaDoLivro();
    const valores = Array.from({ length: 20 }, (_, i) => `${String(i + 1)}.01`);
    await Promise.all(valores.map(async (valor) => lancar(empresa, classificado({ valor }))));
    expect(await saldoDe(empresa.contaId)).toBe('-210.20');
  });

  it('transferências cruzadas com as contas travadas por id: sem impasse, soma zero', async () => {
    const empresa = await criarEmpresaDoLivro();
    const cruzada = { ...empresa, contaId: empresa.outraContaId, outraContaId: empresa.contaId };
    const ida = Array.from({ length: 10 }, () => transferencia(empresa, '3.00'));
    const volta = Array.from({ length: 10 }, () => transferencia(cruzada, '1.00'));
    await Promise.all([...ida, ...volta].map(async (pernas) => transferirTravando(empresa, pernas)));
    expect(await saldoDe(empresa.contaId)).toBe('-20.00');
    expect(await saldoDe(empresa.outraContaId)).toBe('20.00');
  });

  const lancarTarifa =
    (empresa: EmpresaDoLivro) =>
    async (c: pg.PoolClient): Promise<unknown> =>
      gravar(empresa, [classificado({})], c);
  const mudar =
    (empresa: EmpresaDoLivro, sets: string) =>
    async (c: pg.PoolClient): Promise<unknown> =>
      c.query(`update contas_financeiras set ${sets} where id = $1`, [empresa.contaId]);

  it.each([
    ['desativar', 'ativo = false', '42501'],
    ['avançar o corte', `data_saldo_inicial = '2026-12-11'`, '23514'],
  ])('%s antes: o lançamento espera a trava e é recusado', async (_caso, sets, code) => {
    const empresa = await criarEmpresaDoLivro();
    const quem = contexto(empresa);
    const erro = await emCorridaComoApp(
      { contexto: quem, executar: mudar(empresa, sets) },
      { contexto: quem, executar: lancarTarifa(empresa) },
    );
    expect(erro).toMatchObject({ code });
    expect(await saldoDe(empresa.contaId)).toBe('0.00');
  });

  it('lançar antes: quem muda o saldo inicial espera, vê o livro e é recusado', async () => {
    const empresa = await criarEmpresaDoLivro();
    const quem = contexto(empresa);
    const erro = await emCorridaComoApp(
      { contexto: quem, executar: lancarTarifa(empresa) },
      { contexto: quem, executar: mudar(empresa, 'saldo_inicial = 5') },
    );
    expect(erro).toMatchObject(EM_USO);
  });

  it('dois estornos da mesma linha ao mesmo tempo: um passa', async () => {
    const empresa = await criarEmpresaDoLivro();
    const tarifa = classificado({ id: randomUUID() });
    await lancar(empresa, tarifa);
    const estornar = {
      contexto: contexto(empresa),
      executar: async (c: pg.PoolClient) => gravar(empresa, [estornoDe(tarifa)], c),
    };
    const erro = await emCorridaComoApp(estornar, estornar);
    expect(erro).toMatchObject({ code: '23505', constraint: 'movimentacoes_estorno_de_uk' });
    expect(await saldoDe(empresa.contaId)).toBe('0.00');
  });
});
