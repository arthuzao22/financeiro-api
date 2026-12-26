// S7.2a · migration 09 extratos (D97): desfazer anula todas as linhas, libera os únicos e permite reimportar.
// E a conta com extrato não anulado, que não muda corte nem tipo (RN-07c).
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from './cenario-de-cadastros.js';
import {
  abrir,
  type Colunas,
  criarEmpresaDeExtratos,
  desfazendo,
  desfeita,
  type EmpresaDeExtratos,
  extratoDe,
  hashDe,
  importar,
  mudar,
  mudarConta,
  naSessao,
  statusDe,
} from './cenario-de-extratos.js';
import { recusaCom, saldoDe } from './cenario-do-livro.js';

afterAll(async () => {
  await encerrarPools();
});

const LINHAS = [
  { fitid: 'F1', impressao_digital: hashDe('um') },
  { fitid: 'F2', impressao_digital: hashDe('dois') },
];

describe('D97: desfazer', () => {
  it('anula todas, com a data do desfazer, e só as desta importação', async () => {
    const e = await criarEmpresaDeExtratos();
    const outra = await importar(e);
    const id = await importar(e, LINHAS);
    expect(await naSessao(e, desfazendo(e, id))).toBe(1);
    const { rows } = await dono.query(
      `select bool_and(l.anulada_em = i.desfeita_em) as mesma, count(*)::int as linhas
         from extrato_linhas l join importacoes_extrato i on i.id = l.importacao_id where i.id = $1`,
      [id],
    );
    expect(rows).toEqual([{ mesma: true, linhas: 2 }]);
    expect(await extratoDe(outra)).toMatchObject([{ anulada: false }]);
  });

  it('libera FITID e impressão digital: o mesmo arquivo entra de novo, e as anuladas ficam', async () => {
    const e = await criarEmpresaDeExtratos();
    const primeira = await importar(e, LINHAS);
    await naSessao(e, desfazendo(e, primeira));
    const segunda = await importar(e, LINHAS);
    expect(await extratoDe(segunda)).toMatchObject([{ anulada: false }, { anulada: false }]);
    expect(await extratoDe(primeira)).toMatchObject([{ anulada: true }, { anulada: true }]);
  });

  it('a linha anulada não volta, nem pelo dono', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await importar(e);
    await naSessao(e, desfazendo(e, id));
    const voltando = dono.query(`update extrato_linhas set anulada_em = null where importacao_id = $1`, [id]);
    await expect(voltando).rejects.toMatchObject(recusaCom('42501', 'não muda'));
  });

  it('com outra aberta na conta, recusa; descartada a outra, desfaz', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await importar(e);
    const aberta = await naSessao(e, async (x) => abrir(e, x));
    const recusa = recusaCom('42501', 'há importação aberta na conta');
    await expect(naSessao(e, desfazendo(e, id))).rejects.toMatchObject(recusa);
    expect(await extratoDe(id)).toMatchObject([{ anulada: false }]);
    await naSessao(e, async (x) => mudar(aberta, { status: 'descartada' }, x));
    await naSessao(e, desfazendo(e, id));
    expect(await statusDe(id)).toBe('desfeita');
  });

  it('exige justificativa de 10 a 500 caracteres', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await importar(e);
    for (const justificativa_desfazer of [null, ' 123456789 ', 'x'.repeat(501)]) {
      const mudando = naSessao(e, async (x) => mudar(id, { ...desfeita(e), justificativa_desfazer }, x));
      const constraint = 'importacoes_extrato_desfeita_ck';
      await expect(mudando).rejects.toMatchObject({ code: '23514', constraint });
    }
  });

  it('a conta inativada depois ainda desfaz', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await importar(e);
    await naSessao(e, async (x) => mudarConta(e.contaId, { ativo: false }, x));
    await naSessao(e, desfazendo(e, id));
    expect(await extratoDe(id)).toMatchObject([{ anulada: true }]);
  });
});

describe('conta com extrato', () => {
  const alterar = async (e: EmpresaDeExtratos, colunas: Colunas): Promise<void> =>
    naSessao(e, async (x) => mudarConta(e.contaId, colunas, x));

  it('não muda corte nem tipo; o saldo inicial segue livre sem movimentação', async () => {
    const e = await criarEmpresaDeExtratos();
    await importar(e);
    const recusa = recusaCom('42501', 'não muda saldo inicial, data de corte nem tipo');
    for (const colunas of [{ data_saldo_inicial: '2026-02-01' }, { tipo: 'gateway' }]) {
      await expect(alterar(e, colunas)).rejects.toMatchObject(recusa);
    }
    await alterar(e, { saldo_inicial: '150.00' });
    expect(await saldoDe(e.contaId)).toBe('150.00');
  });

  it('só com prévia, ou com tudo anulado, o corte e o tipo mudam', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await importar(e);
    await naSessao(e, desfazendo(e, id));
    await naSessao(e, async (x) => abrir(e, x));
    await expect(alterar(e, { data_saldo_inicial: '2026-02-01', tipo: 'gateway' })).resolves.toBeUndefined();
  });
});
