import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { AlterarCategoriaValidator } from '../validators/alterar-categoria.validator.js';
import { AlterarLinhaDreValidator } from '../validators/alterar-linha-dre.validator.js';
import { AtribuirFuncaoValidator } from '../validators/atribuir-funcao.validator.js';
import { CriarCategoriaValidator } from '../validators/criar-categoria.validator.js';
import { CriarLinhaDreValidator } from '../validators/criar-linha-dre.validator.js';
import { ListarCategoriasValidator } from '../validators/listar-categorias.validator.js';
import { MoverCategoriaValidator } from '../validators/mover-categoria.validator.js';
import { ReordenarLinhasDreValidator } from '../validators/reordenar-linhas-dre.validator.js';

const ID = '019b0000-0000-7000-8000-000000000001';
const OUTRO = '019b0000-0000-7000-8000-000000000002';

const CATEGORIA = {
  codigo: '4.02.99',
  nome: '  Nova  ',
  paiId: ID,
  natureza: 'despesa',
  analitica: true,
  linhaDreId: OUTRO,
};

function recusa(validar: () => unknown): void {
  expect(validar).toThrow(ErroValidacao);
}

describe('CriarCategoriaValidator', () => {
  const validador = new CriarCategoriaValidator();

  it('aceita o corpo completo e apara o nome', () => {
    expect(validador.validar(CATEGORIA)).toEqual({ ...CATEGORIA, nome: 'Nova' });
  });

  it.each([
    ['campo desconhecido', { ...CATEGORIA, funcao: 'juros_pagos' }],
    ['sem paiId (obrigatório, null na raiz)', { ...CATEGORIA, paiId: undefined }],
    ['código fora do formato', { ...CATEGORIA, codigo: '.4' }],
    ['natureza desconhecida', { ...CATEGORIA, natureza: 'ativo' }],
    ['ativo no corpo', { ...CATEGORIA, ativo: false }],
  ])('recusa %s', (_caso, corpo) => {
    recusa(() => validador.validar(corpo));
  });
});

describe('AlterarCategoriaValidator', () => {
  const validador = new AlterarCategoriaValidator();

  it('aceita parte dos campos; linhaDreId null tira a linha', () => {
    expect(validador.validar({ versao: 2, linhaDreId: null, analitica: false })).toEqual({
      versao: 2,
      linhaDreId: null,
      analitica: false,
    });
  });

  it.each([
    ['só a versão', { versao: 1 }],
    ['sem a versão', { nome: 'X' }],
    ['paiId (muda por mover)', { versao: 1, paiId: ID }],
    ['funcao (muda por atribuir-funcao)', { versao: 1, funcao: 'juros_pagos' }],
  ])('recusa %s', (_caso, corpo) => {
    recusa(() => validador.validar(corpo));
  });
});

describe('MoverCategoriaValidator e AtribuirFuncaoValidator', () => {
  it('mover exige paiId (null = raiz)', () => {
    expect(new MoverCategoriaValidator().validar({ versao: 1, paiId: null })).toEqual({
      versao: 1,
      paiId: null,
    });
    recusa(() => new MoverCategoriaValidator().validar({ versao: 1 }));
  });

  it('atribuir-funcao: uma das 11 funções, nunca null (D47 b)', () => {
    const validador = new AtribuirFuncaoValidator();
    expect(validador.validar({ versao: 1, funcao: 'juros_pagos' }).funcao).toBe('juros_pagos');
    recusa(() => validador.validar({ versao: 1, funcao: null }));
    recusa(() => validador.validar({ versao: 1, funcao: 'juros' }));
  });
});

describe('ListarCategoriasValidator', () => {
  it('ativo vira booleano; sem o filtro, undefined', () => {
    const validador = new ListarCategoriasValidator();
    expect(validador.validar({ ativo: 'false' })).toEqual({ ativo: false });
    expect(validador.validar({})).toEqual({});
    recusa(() => validador.validar({ ativo: 'sim' }));
  });
});

describe('linhas da DRE', () => {
  const LINHA = { codigo: 'outras', nome: 'Outras', ordem: 75, tipo: 'soma', sinal: 'negativo' };

  it('criar: sinal só na soma, e nela obrigatório', () => {
    const validador = new CriarLinhaDreValidator();
    expect(validador.validar(LINHA)).toEqual(LINHA);
    expect(validador.validar({ ...LINHA, tipo: 'subtotal', sinal: null }).sinal).toBeNull();
    recusa(() => validador.validar({ ...LINHA, sinal: null }));
    recusa(() => validador.validar({ ...LINHA, tipo: 'subtotal' }));
    recusa(() => validador.validar({ ...LINHA, ordem: 1000 }));
  });

  it('alterar: sem tipo nem ordem; ao menos um campo', () => {
    const validador = new AlterarLinhaDreValidator();
    expect(validador.validar({ versao: 1, sinal: null })).toEqual({ versao: 1, sinal: null });
    recusa(() => validador.validar({ versao: 1, tipo: 'soma' }));
    recusa(() => validador.validar({ versao: 1, ordem: 3 }));
    recusa(() => validador.validar({ versao: 1 }));
  });

  it('reordenar: de 1 a 100 itens, sem id nem ordem repetidos', () => {
    const validador = new ReordenarLinhasDreValidator();
    const linhas = [
      { id: ID, versao: 1, ordem: 20 },
      { id: OUTRO, versao: 1, ordem: 10 },
    ];
    expect(validador.validar({ linhas })).toEqual({ linhas });
    recusa(() => validador.validar({ linhas: [] }));
    recusa(() => validador.validar({ linhas: [linhas[0], { id: ID, versao: 1, ordem: 30 }] }));
    recusa(() => validador.validar({ linhas: [linhas[0], { id: OUTRO, versao: 1, ordem: 20 }] }));
    const muitas = Array.from({ length: 101 }, (_, i) => ({ id: ID, versao: 1, ordem: i + 1 }));
    recusa(() => validador.validar({ linhas: muitas }));
  });
});
