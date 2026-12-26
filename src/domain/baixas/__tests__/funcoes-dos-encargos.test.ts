import { describe, expect, it } from 'vitest';
import { Dinheiro } from '../../valores/dinheiro.js';
import { encargosAClassificar, somarEncargos } from '../funcoes-dos-encargos.js';

const encargos = (
  juros: bigint,
  multa: bigint,
  desconto: bigint,
): Parameters<typeof encargosAClassificar>[1] => ({
  juros: Dinheiro.deCentavos(juros),
  multa: Dinheiro.deCentavos(multa),
  desconto: Dinheiro.deCentavos(desconto),
});

describe('encargosAClassificar', () => {
  it.each([
    ['pagar', ['juros_pagos', 'multa_paga', 'desconto_obtido']],
    ['receber', ['juros_recebidos', 'multa_recebida', 'desconto_concedido']],
  ] as const)('título a %s', (tipo, funcoes) => {
    const lista = encargosAClassificar(tipo, encargos(333n, 2000n, 1000n));
    expect(lista.map(({ componente }) => componente)).toEqual(['juros', 'multa', 'desconto']);
    expect(lista.map(({ funcao }) => funcao)).toEqual(funcoes);
    expect(lista.map(({ valor }) => valor.paraDecimal())).toEqual(['3.33', '20.00', '10.00']);
  });

  it('encargo zero não se classifica', () => {
    expect(encargosAClassificar('pagar', encargos(0n, 0n, 0n))).toEqual([]);
    expect(encargosAClassificar('pagar', encargos(0n, 1n, 0n))).toHaveLength(1);
  });
});

describe('somarEncargos', () => {
  it('uma linha por componente, somando só o mesmo componente', () => {
    const soma = somarEncargos([
      encargos(400n, 2000n, 0n),
      encargos(200n, 1000n, 0n),
      encargos(0n, 0n, 1500n),
    ]);
    const linhas = encargosAClassificar('receber', soma);
    expect(linhas.map(({ funcao, valor }) => [funcao, valor.paraDecimal()])).toEqual([
      ['juros_recebidos', '6.00'],
      ['multa_recebida', '30.00'],
      ['desconto_concedido', '15.00'],
    ]);
  });

  it('nenhuma parcela, ou só parcelas sem encargo: nada a classificar', () => {
    expect(encargosAClassificar('pagar', somarEncargos([]))).toEqual([]);
    expect(encargosAClassificar('pagar', somarEncargos([encargos(0n, 0n, 0n)]))).toEqual([]);
  });
});
