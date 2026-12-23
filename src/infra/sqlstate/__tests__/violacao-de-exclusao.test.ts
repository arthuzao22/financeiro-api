import { describe, expect, it } from 'vitest';
import { ErroConflito } from '../../../shared/errors/index.js';
import { convertendoExclusao, ehViolacaoDeExclusao, mensagemDaExclusao } from '../violacao-de-exclusao.js';

const doAdapter = (originalCode: string, originalMessage?: string): Error =>
  Object.assign(new Error('falha do banco'), {
    code: 'P2010',
    meta: { driverAdapterError: { cause: { originalCode, originalMessage, kind: 'postgres' } } },
  });

describe('ehViolacaoDeExclusao', () => {
  it('reconhece o 23P01 do adapter', () => {
    expect(ehViolacaoDeExclusao(doAdapter('23P01'))).toBe(true);
  });

  it.each([
    ['unique_violation', doAdapter('23505')],
    ['Error comum', new Error('23P01')],
    ['null', null],
  ])('não reconhece %s', (_caso, erro) => {
    expect(ehViolacaoDeExclusao(erro)).toBe(false);
  });
});

describe('mensagemDaExclusao', () => {
  it('a mensagem do 23P01, o código se ela não veio e null em outro erro', () => {
    expect(mensagemDaExclusao(doAdapter('23P01', 'viola "x_ex"'))).toBe('viola "x_ex"');
    expect(mensagemDaExclusao(doAdapter('23P01'))).toBe('23P01');
    expect(mensagemDaExclusao(doAdapter('23505', 'outro'))).toBeNull();
  });
});

describe('convertendoExclusao', () => {
  const emCaso = (): Error => new ErroConflito('vigencia_sobreposta');

  it('sem erro, devolve o resultado', async () => {
    await expect(convertendoExclusao(async () => Promise.resolve(3), emCaso)).resolves.toBe(3);
  });

  it('23P01 vira o erro de domínio; outro erro passa como veio', async () => {
    await expect(
      convertendoExclusao(async () => Promise.reject(doAdapter('23P01')), emCaso),
    ).rejects.toMatchObject({
      codigo: 'vigencia_sobreposta',
    });
    const outro = doAdapter('23505');
    await expect(convertendoExclusao(async () => Promise.reject(outro), emCaso)).rejects.toBe(outro);
  });
});
