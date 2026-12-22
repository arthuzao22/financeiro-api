import { describe, expect, it } from 'vitest';
import { ErroConflito } from '../../../shared/errors/index.js';
import { convertendoTravaIndisponivel, ehTravaIndisponivel } from '../trava-indisponivel.js';

const doAdapter = (originalCode: string): Error =>
  Object.assign(new Error('falha do banco'), {
    code: 'P2010',
    meta: { driverAdapterError: { cause: { originalCode, kind: 'postgres' } } },
  });

describe('ehTravaIndisponivel', () => {
  it('reconhece o 55P03 do adapter', () => {
    expect(ehTravaIndisponivel(doAdapter('55P03'))).toBe(true);
  });

  it.each([
    ['deadlock_detected', doAdapter('40P01')],
    ['Error comum', new Error('55P03')],
    ['null', null],
  ])('não reconhece %s', (_caso, erro) => {
    expect(ehTravaIndisponivel(erro)).toBe(false);
  });
});

describe('convertendoTravaIndisponivel', () => {
  const emCaso = (): Error => new ErroConflito('modulo_em_uso');

  it('sem erro, devolve o resultado', async () => {
    await expect(convertendoTravaIndisponivel(async () => Promise.resolve(3), emCaso)).resolves.toBe(3);
  });

  it('55P03 vira o erro de domínio; outro erro passa como veio', async () => {
    await expect(
      convertendoTravaIndisponivel(async () => Promise.reject(doAdapter('55P03')), emCaso),
    ).rejects.toMatchObject({ codigo: 'modulo_em_uso' });
    const outro = doAdapter('40P01');
    await expect(convertendoTravaIndisponivel(async () => Promise.reject(outro), emCaso)).rejects.toBe(outro);
  });
});
