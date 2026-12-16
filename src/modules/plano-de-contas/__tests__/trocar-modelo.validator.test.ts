import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { TrocarModeloValidator } from '../validators/trocar-modelo.validator.js';

const validador = new TrocarModeloValidator();
const VERSAO = 'a'.repeat(64);
const CATEGORIA = {
  codigo: '1.01',
  nome: 'Vendas',
  paiCodigo: null,
  natureza: 'receita',
  analitica: true,
  linhaDreCodigo: 'receita',
  funcao: null,
};
const linhaSubtotal = (i: number): object => ({
  codigo: `l${String(i)}`,
  nome: 'L',
  ordem: i,
  tipo: 'subtotal',
  sinal: null,
});

function corpo(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    versao: VERSAO,
    linhas: [{ codigo: 'receita', nome: ' Receita bruta ', ordem: 10, tipo: 'soma', sinal: 'positivo' }],
    categorias: [CATEGORIA],
    ...extra,
  };
}

function recusa(dados: unknown): void {
  expect(() => validador.validar(dados)).toThrow(ErroValidacao);
}

describe('TrocarModeloValidator (S3.2)', () => {
  it('aceita o modelo e apara os nomes', () => {
    const entrada = validador.validar(corpo());
    expect(entrada.linhas[0]?.nome).toBe('Receita bruta');
    expect(entrada.categorias).toHaveLength(1);
  });

  it('recusa campo desconhecido no corpo, na linha e na categoria', () => {
    recusa(corpo({ extra: 1 }));
    recusa(corpo({ linhas: [{ codigo: 'x', nome: 'X', ordem: 1, tipo: 'subtotal', sinal: null, id: 'y' }] }));
    recusa(corpo({ categorias: [{ ...CATEGORIA, ativo: true }] }));
  });

  it('versao: 64 hex minúsculos', () => {
    recusa(corpo({ versao: 'A'.repeat(64) }));
    recusa(corpo({ versao: 'a'.repeat(63) }));
  });

  it('linhas entre 1 e 30; categorias entre 1 e 200', () => {
    const trinta = Array.from({ length: 30 }, (_, i) => linhaSubtotal(i + 1));
    recusa(corpo({ linhas: [] }));
    recusa(corpo({ linhas: [...trinta, linhaSubtotal(31)] }));
    expect(() => validador.validar(corpo({ linhas: trinta }))).not.toThrow();
    recusa(corpo({ categorias: [] }));
    const duzentas = Array.from({ length: 200 }, () => CATEGORIA);
    recusa(corpo({ categorias: [...duzentas, CATEGORIA] }));
    expect(() => validador.validar(corpo({ categorias: duzentas }))).not.toThrow();
  });

  it('código: letra ou dígito no início, até 40 caracteres de [A-Za-z0-9._-]', () => {
    const comCodigo = (codigo: string): Record<string, unknown> =>
      corpo({ linhas: [{ codigo, nome: 'L', ordem: 1, tipo: 'subtotal', sinal: null }] });
    expect(() => validador.validar(comCodigo('a.b_c-1'))).not.toThrow();
    recusa(comCodigo('.a'));
    recusa(comCodigo('a b'));
    expect(() => validador.validar(comCodigo('a'.repeat(40)))).not.toThrow();
    recusa(comCodigo('a'.repeat(41)));
  });

  it('nome: não vazio, até 100, sem caractere de controle', () => {
    const comNome = (nome: string): Record<string, unknown> =>
      corpo({ linhas: [{ codigo: 'l', nome, ordem: 1, tipo: 'subtotal', sinal: null }] });
    recusa(comNome('  '));
    recusa(comNome('x'.repeat(101)));
    recusa(comNome('a\u0000b'));
  });

  it('ordem inteira de 1 a 999', () => {
    const comOrdem = (ordem: unknown): Record<string, unknown> =>
      corpo({ linhas: [{ codigo: 'l', nome: 'L', ordem, tipo: 'subtotal', sinal: null }] });
    recusa(comOrdem(0));
    recusa(comOrdem(1000));
    recusa(comOrdem(1.5));
    recusa(comOrdem('1'));
  });

  it('sinal presente se e só se a linha é soma', () => {
    const comLinha = (tipo: string, sinal: unknown): Record<string, unknown> =>
      corpo({ linhas: [{ codigo: 'l', nome: 'L', ordem: 1, tipo, sinal }] });
    recusa(comLinha('soma', null));
    recusa(comLinha('subtotal', 'positivo'));
    recusa(comLinha('soma', 'neutro'));
  });

  it('natureza, função e tipo só da lista fechada; analitica booleana', () => {
    recusa(corpo({ categorias: [{ ...CATEGORIA, natureza: 'ativo' }] }));
    recusa(corpo({ categorias: [{ ...CATEGORIA, funcao: 'juros' }] }));
    recusa(corpo({ categorias: [{ ...CATEGORIA, analitica: 'sim' }] }));
    recusa(corpo({ linhas: [{ codigo: 'l', nome: 'L', ordem: 1, tipo: 'total', sinal: null }] }));
  });

  it('campos anuláveis são obrigatórios (null explícito)', () => {
    const semFuncao = Object.fromEntries(Object.entries(CATEGORIA).filter(([campo]) => campo !== 'funcao'));
    recusa(corpo({ categorias: [semFuncao] }));
  });
});
