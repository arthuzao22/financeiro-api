import { describe, expect, it } from 'vitest';
import { impressaoDigital, type DadosDaImpressao } from '../impressao-digital.js';
import { centavos, dia } from './apoio.js';

const CONTA = '019b0000-0000-7000-8000-000000000001';
const TARIFA: DadosDaImpressao = {
  data: dia('2026-12-10'),
  valor: centavos(-1290n),
  descricao: 'Tarifa PIX',
  documento: null,
};
const com = (dados: Partial<DadosDaImpressao>): string => impressaoDigital(CONTA, { ...TARIFA, ...dados });

describe('impressaoDigital (RN-07c)', () => {
  // Se um destes mudar, tudo o que já foi importado deixa de ser reconhecido.
  it('valores fixos', () => {
    expect(com({})).toBe('dbfa44295342f128b633c1e7c25dbaf32c4908a0c612d21d3298947974d83c7e');
    expect(com({ valor: centavos(100000n), descricao: 'Manutenção', documento: '000123' })).toBe(
      '41cd340ae973c717228735af471b2456593ef81d405b6a115d012d7947e593fa',
    );
  });

  it('acento, caixa, pontuação e espaços não mudam', () => {
    expect(com({ descricao: '  TARÍFA -- pix. ' })).toBe(com({}));
  });

  it('conta, data, valor, sinal, dígitos da descrição e documento mudam', () => {
    const outras = [
      impressaoDigital('019b0000-0000-7000-8000-000000000002', TARIFA),
      com({ data: dia('2026-12-11') }),
      com({ valor: centavos(-1291n) }),
      com({ valor: centavos(1290n) }),
      com({ descricao: 'Tarifa PIX 2' }),
      com({ documento: '123' }),
      com({ descricao: 'Tarifa', documento: 'PIX' }),
    ];
    expect(new Set([com({}), ...outras]).size).toBe(8);
  });
});
