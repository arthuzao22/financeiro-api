import { describe, expect, it } from 'vitest';
import { ErroNaoAutenticado } from '../../../shared/errors/index.js';
import { convertendoRecusa, ehRecusaDePermissao } from '../recusa-de-permissao.js';

/** Como o Prisma 7 com o adapter-pg entrega um erro do Postgres. */
const doAdapter = (originalCode: string): Error =>
  Object.assign(new Error('falha do banco'), {
    code: 'P2010',
    meta: { driverAdapterError: { cause: { originalCode, kind: 'postgres' } } },
  });

describe('ehRecusaDePermissao', () => {
  it('reconhece o 42501 (insufficient_privilege) do adapter', () => {
    expect(ehRecusaDePermissao(doAdapter('42501'))).toBe(true);
  });

  it.each([
    ['unique_violation', doAdapter('23505')],
    ['check_violation', doAdapter('23514')],
    ['serialization_failure', doAdapter('40001')],
    ['código parecido', doAdapter('425010')],
    ['Error comum', new Error('42501')],
    ['sem meta', { code: '42501' }],
    ['originalCode numérico', { meta: { driverAdapterError: { cause: { originalCode: 42501 } } } }],
    ['null', null],
    ['texto', '42501'],
  ])('não reconhece %s', (_caso, erro) => {
    expect(ehRecusaDePermissao(erro)).toBe(false);
  });
});

describe('convertendoRecusa', () => {
  const emCasoDeRecusa = (): Error => new ErroNaoAutenticado('sessao_invalida');

  it('sem erro, devolve o resultado da escrita', async () => {
    await expect(convertendoRecusa(async () => Promise.resolve(7), emCasoDeRecusa)).resolves.toBe(7);
  });

  it('42501 vira o erro de domínio', async () => {
    const escrita = async (): Promise<never> => Promise.reject(doAdapter('42501'));
    await expect(convertendoRecusa(escrita, emCasoDeRecusa)).rejects.toMatchObject({
      codigo: 'sessao_invalida',
      status: 401,
    });
  });

  it.each(['23505', '40001', '57014'])('outro SQLSTATE (%s) passa como veio', async (codigo) => {
    const original = doAdapter(codigo);
    const escrita = async (): Promise<never> => Promise.reject(original);
    await expect(convertendoRecusa(escrita, emCasoDeRecusa)).rejects.toBe(original);
  });

  it('erro que não é do banco passa como veio', async () => {
    const original = new TypeError('quebrou');
    await expect(convertendoRecusa(async () => Promise.reject(original), emCasoDeRecusa)).rejects.toBe(
      original,
    );
  });
});
