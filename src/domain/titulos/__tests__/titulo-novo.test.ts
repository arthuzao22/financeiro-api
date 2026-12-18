import { describe, expect, it } from 'vitest';
import { montarTituloNovo, type PedidoDeTituloNovo } from '../titulo-novo.js';
import { capturarRegra, centavos, data, pct } from './apoio.js';

const CAT_A = '019b0000-0000-7000-8000-00000000000a';
const CAT_B = '019b0000-0000-7000-8000-00000000000b';

const IGUAIS_3: PedidoDeTituloNovo['parcelamento'] = {
  modo: 'partes_iguais',
  valorTotal: centavos(10000),
  quantidade: 3,
  primeiroVencimento: data('2027-01-31'),
  intervalo: { unidade: 'meses', quantidade: 1 },
};

const POR_VALOR: PedidoDeTituloNovo['rateio'] = {
  modo: 'valor',
  linhas: [{ categoriaId: CAT_A, centroDeCustoId: null, valor: centavos(10000) }],
};

const valores = (lista: readonly { valor: { centavos: bigint } }[]): bigint[] =>
  lista.map((item) => item.valor.centavos);

describe('montarTituloNovo (D52 b, i; RN-06)', () => {
  it('RN-06: partes iguais 10000 em 3 → 3333 · 3333 · 3334, mensal com fim de mês', () => {
    const titulo = montarTituloNovo({ parcelamento: IGUAIS_3, rateio: POR_VALOR });
    expect(valores(titulo.parcelamento.parcelas)).toEqual([3333n, 3333n, 3334n]);
    expect(titulo.parcelamento.parcelas.map((p) => p.vencimento.paraTexto())).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
    ]);
    expect(titulo.parcelamento.total.centavos).toBe(10000n);
    expect(titulo.encargos.multa.ehZero()).toBe(true);
  });

  it('manual: renumera pela ordem do vencimento e soma o total', () => {
    const titulo = montarTituloNovo({
      parcelamento: {
        modo: 'manual',
        parcelas: [
          { valor: centavos(7000), vencimento: data('2027-03-10') },
          { valor: centavos(3000), vencimento: data('2027-02-10') },
        ],
      },
      rateio: POR_VALOR,
    });
    expect(titulo.parcelamento.parcelas.map((p) => [p.numero, p.valor.centavos])).toEqual([
      [1, 3000n],
      [2, 7000n],
    ]);
  });

  it('manual com o mesmo vencimento mantém a ordem do corpo (ordenação estável)', () => {
    const titulo = montarTituloNovo({
      parcelamento: {
        modo: 'manual',
        parcelas: [
          { valor: centavos(500), vencimento: data('2027-03-10') },
          { valor: centavos(100), vencimento: data('2027-02-10') },
          { valor: centavos(300), vencimento: data('2027-02-10') },
          { valor: centavos(200), vencimento: data('2027-02-10') },
        ],
      },
      rateio: {
        modo: 'valor',
        linhas: [{ categoriaId: CAT_A, centroDeCustoId: null, valor: centavos(1100) }],
      },
    });
    expect(titulo.parcelamento.parcelas.map((p) => [p.numero, p.valor.centavos])).toEqual([
      [1, 100n],
      [2, 300n],
      [3, 200n],
      [4, 500n],
    ]);
  });

  it('RN-06: rateio percentual sobre o total das parcelas (66.6667 / 33.3333 de 10000 → 6667 · 3333)', () => {
    const titulo = montarTituloNovo({
      parcelamento: IGUAIS_3,
      rateio: {
        modo: 'percentual',
        linhas: [
          { categoriaId: CAT_A, centroDeCustoId: null, percentual: pct('66.6667') },
          { categoriaId: CAT_B, centroDeCustoId: null, percentual: pct('33.3333') },
        ],
      },
    });
    expect(valores(titulo.rateio.linhas)).toEqual([6667n, 3333n]);
    expect(titulo.rateio.modo).toBe('percentual');
  });

  it('RN-06: rateio por valor que não fecha o total → 422 rateio_nao_fecha', () => {
    const erro = capturarRegra(() =>
      montarTituloNovo({
        parcelamento: IGUAIS_3,
        rateio: {
          modo: 'valor',
          linhas: [{ categoriaId: CAT_A, centroDeCustoId: null, valor: centavos(9999) }],
        },
      }),
    );
    expect(erro.codigo).toBe('rateio_nao_fecha');
  });

  it('parcelamento inválido sobe do domínio (intervalo fora da faixa)', () => {
    const erro = capturarRegra(() =>
      montarTituloNovo({
        parcelamento: { ...IGUAIS_3, intervalo: { unidade: 'meses', quantidade: 13 } },
        rateio: POR_VALOR,
      }),
    );
    expect([erro.codigo, erro.detalhes]).toEqual([
      'parcelamento_invalido',
      { motivo: 'intervalo_fora_da_faixa' },
    ]);
  });

  it('encargos iguais para todas as parcelas: multa e juros copiados', () => {
    const titulo = montarTituloNovo({
      parcelamento: IGUAIS_3,
      rateio: POR_VALOR,
      encargos: { multa: pct('2'), jurosAoMes: pct('1') },
    });
    expect([titulo.encargos.multa.paraDecimal(), titulo.encargos.jurosAoMes.paraDecimal()]).toEqual([
      '2.0000',
      '1.0000',
    ]);
    expect(titulo.encargos.descontoAte).toBeNull();
  });

  it('desconto precisa caber em todas: 3333 não cabe na 1ª parcela → 422 com detalhes.parcela', () => {
    const erro = capturarRegra(() =>
      montarTituloNovo({
        parcelamento: IGUAIS_3,
        rateio: POR_VALOR,
        encargos: {
          multa: pct('0'),
          jurosAoMes: pct('0'),
          desconto: centavos(3333),
          descontoAte: data('2027-01-31'),
        },
      }),
    );
    expect([erro.codigo, erro.detalhes]).toEqual([
      'encargos_invalidos',
      { motivo: 'desconto_maior_que_parcela', parcela: 1 },
    ]);
  });

  it('descontoAte depois do vencimento da 1ª parcela → 422 com a parcela 1', () => {
    const erro = capturarRegra(() =>
      montarTituloNovo({
        parcelamento: IGUAIS_3,
        rateio: POR_VALOR,
        encargos: {
          multa: pct('0'),
          jurosAoMes: pct('0'),
          desconto: centavos(100),
          descontoAte: data('2027-02-01'),
        },
      }),
    );
    expect(erro.detalhes).toEqual({ motivo: 'desconto_depois_do_vencimento', parcela: 1 });
  });

  it('regra de encargos inválida em si (desconto sem data) → 422 sem parcela', () => {
    const erro = capturarRegra(() =>
      montarTituloNovo({
        parcelamento: IGUAIS_3,
        rateio: POR_VALOR,
        encargos: { multa: pct('0'), jurosAoMes: pct('0'), desconto: centavos(100) },
      }),
    );
    expect(erro.detalhes).toEqual({ motivo: 'desconto_sem_data' });
  });

  it('desconto que cabe em todas é aceito', () => {
    const titulo = montarTituloNovo({
      parcelamento: IGUAIS_3,
      rateio: POR_VALOR,
      encargos: {
        multa: pct('0'),
        jurosAoMes: pct('0'),
        desconto: centavos(100),
        descontoAte: data('2027-01-20'),
      },
    });
    expect(titulo.encargos.desconto.centavos).toBe(100n);
  });

  it('erro que não é de regra passa adiante sem virar 422', () => {
    expect(() =>
      montarTituloNovo({
        parcelamento: IGUAIS_3,
        rateio: { modo: 'valor', linhas: [] },
      }),
    ).toThrow(/Rateio: de 1 a 100 linhas/);
  });
});
