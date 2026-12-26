import { describe, expect, it } from 'vitest';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { BaixaMultiplaValidator, MAXIMO_DE_PARCELAS } from '../validators/baixa-multipla.validator.js';

const validator = new BaixaMultiplaValidator();

const parcela = (mudancas: object = {}): object => ({
  parcelaId: novoUuidV7(),
  valorPago: '10.00',
  ...mudancas,
});

const titulo = (parcelas: readonly object[], mudancas: object = {}): object => ({
  tituloId: novoUuidV7(),
  versao: 1,
  parcelas,
  ...mudancas,
});

const corpo = (titulos: readonly unknown[], mudancas: object = {}): object => ({
  contaId: novoUuidV7(),
  dataEfetiva: '2026-12-09',
  valorTotal: '10.00',
  titulos,
  ...mudancas,
});

const parcelas = (quantas: number): object[] => Array.from({ length: quantas }, () => parcela());

/** Os caminhos apontados no 400; vazio = aceito. */
function camposDe(dados: object): unknown {
  try {
    validator.validar(dados);
    return [];
  } catch (erro) {
    if (!(erro instanceof ErroValidacao)) throw erro;
    const { campos } = erro.detalhes;
    return Array.isArray(campos) ? campos.map(({ caminho }: { caminho: string }) => caminho) : erro.detalhes;
  }
}

describe('BaixaMultiplaValidator (D82 b, c, d)', () => {
  it('ids em minúsculas, encargos ausentes em zero e o total conferido em centavos', () => {
    const [tituloId, parcelaId] = [novoUuidV7(), novoUuidV7()];
    const pago = parcela({ parcelaId: parcelaId.toUpperCase(), valorPago: '0.1', multa: '0.01' });
    const itens = [titulo([pago, parcela({ valorPago: '0.2' })], { tituloId: tituloId.toUpperCase() })];
    const lido = validator.validar(corpo(itens, { valorTotal: '0.3' }));
    const [doTitulo] = lido.titulos;
    expect([doTitulo?.tituloId, doTitulo?.parcelas[0]?.parcelaId]).toEqual([tituloId, parcelaId]);
    expect(doTitulo?.parcelas[0]?.multa.paraDecimal()).toBe('0.01');
    expect(doTitulo?.parcelas[1]?.desconto.paraDecimal()).toBe('0.00');
  });

  it('título e parcela repetidos, com o id em outra caixa e entre títulos', () => {
    const tituloId = novoUuidV7();
    const doMesmo = [
      titulo(parcelas(1), { tituloId }),
      titulo(parcelas(1), { tituloId: tituloId.toUpperCase() }),
    ];
    expect(camposDe(corpo(doMesmo, { valorTotal: '20.00' }))).toEqual(['titulos.1.tituloId']);
    const repetida = parcela();
    expect(camposDe(corpo([titulo([repetida, parcela(), repetida])], { valorTotal: '30.00' }))).toEqual([
      'titulos.0.parcelas.2.parcelaId',
    ]);
    const entreTitulos = [titulo([repetida]), titulo([parcela(), repetida])];
    expect(camposDe(corpo(entreTitulos, { valorTotal: '30.00' }))).toEqual([
      'titulos.1.parcelas.1.parcelaId',
    ]);
  });

  it('de 1 a 50 parcelas, somando os títulos', () => {
    const noLimite = [titulo(parcelas(30)), titulo(parcelas(MAXIMO_DE_PARCELAS - 30))];
    expect(camposDe(corpo(noLimite, { valorTotal: '500.00' }))).toEqual([]);
    const demais = [titulo(parcelas(30)), titulo(parcelas(21))];
    expect(camposDe(corpo(demais, { valorTotal: '510.00' }))).toEqual(['titulos']);
    expect(camposDe(corpo([titulo(parcelas(51))], { valorTotal: '510.00' }))).toContain('titulos.0.parcelas');
    expect(camposDe(corpo([]))).toContain('titulos');
    expect(camposDe(corpo([titulo(parcelas(1)), titulo([])]))).toContain('titulos.1.parcelas');
  });

  it('7: total diferente da soma por um centavo, e a soma acima do maior valor', () => {
    expect(camposDe(corpo([titulo(parcelas(1))], { valorTotal: '10.01' }))).toEqual(['valorTotal']);
    const maximo = '9999999999999.99';
    const itens = [titulo([parcela({ valorPago: maximo }), parcela({ valorPago: '0.01' })])];
    expect(camposDe(corpo(itens, { valorTotal: maximo }))).toEqual(['valorTotal']);
  });

  it.each([
    [
      'valorPago mal escrito',
      corpo([titulo([parcela({ valorPago: '10,00' })])]),
      'titulos.0.parcelas.0.valorPago',
    ],
    [
      '8: valorPago zero',
      corpo([titulo([parcela({ valorPago: '0.00' })])]),
      'titulos.0.parcelas.0.valorPago',
    ],
    ['valorTotal mal escrito', corpo([titulo(parcelas(1))], { valorTotal: '1e1' }), 'valorTotal'],
    ['id que não é UUID', corpo([titulo([parcela({ parcelaId: 'p1' })])]), 'titulos.0.parcelas.0.parcelaId'],
    ['título nulo', corpo([null]), 'titulos.0'],
  ])('%s: aponta o campo, sem derrubar as conferências do conjunto', (_caso, dados, caminho) => {
    expect(camposDe(dados)).toContain(caminho);
  });

  it('estrito nos três níveis', () => {
    const extra = { principal: '10.00' };
    for (const dados of [
      corpo([titulo(parcelas(1))], extra),
      corpo([titulo(parcelas(1), extra)]),
      corpo([titulo([parcela(extra)])]),
    ]) {
      expect(camposDe(dados)).toHaveLength(1);
    }
  });
});
