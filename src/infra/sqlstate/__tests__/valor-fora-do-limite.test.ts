import { describe, expect, it } from 'vitest';
import { ErroRegra } from '../../../shared/errors/index.js';
import { convertendoForaDoLimite, ehValorForaDoLimite } from '../valor-fora-do-limite.js';

const doAdapter = (originalCode: string): Error =>
  Object.assign(new Error('falha do banco'), {
    code: 'P2010',
    meta: { driverAdapterError: { cause: { originalCode, kind: 'ValueOutOfRange' } } },
  });

describe('ehValorForaDoLimite', () => {
  it('reconhece o 22003 do adapter', () => {
    expect(ehValorForaDoLimite(doAdapter('22003'))).toBe(true);
  });

  it.each([
    ['check_violation', doAdapter('23514')],
    ['Error comum', new Error('22003')],
    ['null', null],
  ])('não reconhece %s', (_caso, erro) => {
    expect(ehValorForaDoLimite(erro)).toBe(false);
  });
});

describe('convertendoForaDoLimite', () => {
  const emCaso = (): Error => new ErroRegra('saldo_fora_do_limite');

  it('sem erro, devolve o resultado', async () => {
    await expect(convertendoForaDoLimite(async () => Promise.resolve(3), emCaso)).resolves.toBe(3);
  });

  it('22003 vira o erro de domínio; outro erro passa como veio', async () => {
    await expect(
      convertendoForaDoLimite(async () => Promise.reject(doAdapter('22003')), emCaso),
    ).rejects.toMatchObject({ status: 422, codigo: 'saldo_fora_do_limite' });
    const outro = doAdapter('23514');
    await expect(convertendoForaDoLimite(async () => Promise.reject(outro), emCaso)).rejects.toBe(outro);
  });
});
