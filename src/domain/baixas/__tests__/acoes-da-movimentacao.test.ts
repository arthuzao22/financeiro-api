import { expect, it } from 'vitest';
import type { AtorDaTransicao } from '../../estados/tipos.js';
import type { Permissao } from '../../permissoes/catalogo.js';
import { acoesDaAvulsa, PERMISSOES_DO_ESTORNO_DE_AVULSA } from '../acoes-da-movimentacao.js';

const atorCom = (...permissoes: readonly Permissao[]): AtorDaTransicao => ({
  usuarioId: 'u1',
  pode: (permissao: Permissao): boolean => permissoes.includes(permissao),
});

it('D84 a, k: estornar com as três permissões e só na que ainda vale', () => {
  const todas = PERMISSOES_DO_ESTORNO_DE_AVULSA;
  expect(acoesDaAvulsa({ estornada: false }, atorCom(...todas))).toEqual(['estornar']);
  expect(acoesDaAvulsa({ estornada: true }, atorCom(...todas))).toEqual([]);
  for (const falta of todas) {
    const resto = todas.filter((permissao) => permissao !== falta);
    expect(acoesDaAvulsa({ estornada: false }, atorCom(...resto)), falta).toEqual([]);
  }
});
