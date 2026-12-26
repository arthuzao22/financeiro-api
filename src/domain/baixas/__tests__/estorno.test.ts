import { describe, expect, it } from 'vitest';
import { ErroConflito } from '../../../shared/errors/index.js';
import { capturarAppError } from '../../estados/__tests__/capturar-app-error.js';
import { capturarRegra, centavos, data } from '../../titulos/__tests__/apoio.js';
import { Estorno, type MovimentacaoGravada } from '../estorno.js';
import { Transferencia } from '../transferencia.js';

const HOJE = data('2027-04-05');
const pagamento: MovimentacaoGravada = {
  contaId: 'conta-a',
  tipo: 'pagamento',
  sentido: 'saida',
  valor: centavos(104333),
  dataEfetiva: data('2027-03-11'),
  estornoId: null,
};
const estornar = (originais: readonly MovimentacaoGravada[], em = '2027-04-05'): Estorno =>
  Estorno.de(originais, { data: data(em), hoje: HOJE });

describe('Estorno (RN-04)', () => {
  it('E01: movimentação inversa, mesma conta e valor, na data do estorno', () => {
    expect(estornar([pagamento]).movimentacoes).toEqual([
      {
        contaId: 'conta-a',
        tipo: 'estorno',
        sentido: 'entrada',
        valor: centavos(104333),
        dataEfetiva: HOJE,
      },
    ]);
  });

  it('recebimento estornado vira saída; na mesma data da original vale (E04)', () => {
    const recebimento: MovimentacaoGravada = { ...pagamento, tipo: 'recebimento', sentido: 'entrada' };
    expect(estornar([recebimento], '2027-03-11').movimentacoes[0]?.sentido).toBe('saida');
  });

  it.each<[string, MovimentacaoGravada, [em: string, codigo: string]]>([
    ['E04 antes da original', pagamento, ['2027-03-10', 'estorno_antes_da_movimentacao']],
    ['no futuro', pagamento, ['2027-04-06', 'data_efetiva_futura']],
    ['E05 estorno de estorno', { ...pagamento, tipo: 'estorno' }, ['2027-04-05', 'estorno_nao_estornavel']],
    ['entre empresas', { ...pagamento, tipo: 'intragrupo' }, ['2027-04-05', 'estorno_intragrupo']],
  ])('recusa: %s', (_caso, original, [em, codigo]) => {
    expect(capturarRegra(() => estornar([original], em)).codigo).toBe(codigo);
  });

  it('E05: estornar de novo → 409 com o estorno que já existe, porque o livro já mudou', () => {
    const erro = capturarAppError(() => estornar([{ ...pagamento, estornoId: 'estorno-1' }]));
    expect(erro).toBeInstanceOf(ErroConflito);
    expect(erro).toMatchObject({ codigo: 'estorno_existente', detalhes: { estornoId: 'estorno-1' } });
  });

  it.each<[string, [baixado: number, principal: number], [bigint, string]]>([
    ['E01 devolve tudo', [100000, 100000], [0n, 'aberta']],
    ['E02 devolve uma das duas', [100000, 40000], [60000n, 'parcial']],
  ])('%s', (_caso, [baixado, principal], esperado) => {
    const parcela = { valor: centavos(100000), valorBaixado: centavos(baixado) };
    const reaberta = Estorno.reabrir(parcela, centavos(principal));
    expect([reaberta.valorBaixado.centavos, reaberta.situacao]).toEqual(esperado);
  });

  it('devolver mais do que foi baixado é erro de programação', () => {
    const parcela = { valor: centavos(100000), valorBaixado: centavos(1) };
    expect(() => Estorno.reabrir(parcela, centavos(2))).toThrow('situacaoApos');
  });
});

describe('Transferencia', () => {
  const dados = {
    contaOrigemId: 'conta-a',
    contaDestinoId: 'conta-b',
    valor: centavos(50000),
    data: data('2027-04-01'),
  };
  const { saida, entrada } = Transferencia.entre(dados, HOJE);
  const pernas = [saida, entrada].map((perna) => ({ ...perna, estornoId: null }));

  it('X01: sai de uma conta e entra na outra, mesmo valor e data', () => {
    const comum = { tipo: 'transferencia', valor: centavos(50000), dataEfetiva: data('2027-04-01') };
    expect(saida).toEqual({ ...comum, contaId: 'conta-a', sentido: 'saida' });
    expect(entrada).toEqual({ ...comum, contaId: 'conta-b', sentido: 'entrada' });
  });

  it.each([
    ['X02 mesma conta', { contaDestinoId: 'conta-a' }, 'transferencia_mesma_conta'],
    ['X02 zero', { valor: centavos(0) }, 'transferencia_sem_valor'],
    ['negativo', { valor: centavos(-1) }, 'transferencia_sem_valor'],
    ['no futuro', { data: data('2027-04-06') }, 'data_efetiva_futura'],
  ])('recusa: %s', (_caso, mudanca, codigo) => {
    expect(capturarRegra(() => Transferencia.entre({ ...dados, ...mudanca }, HOJE)).codigo).toBe(codigo);
  });

  it('X03: o estorno desfaz as duas pernas', () => {
    const feitas = estornar(pernas).movimentacoes.map(({ contaId, sentido, tipo }) => [
      contaId,
      sentido,
      tipo,
    ]);
    expect(feitas).toEqual([
      ['conta-a', 'entrada', 'estorno'],
      ['conta-b', 'saida', 'estorno'],
    ]);
  });

  it('nada, uma perna só ou pernas que não formam par: erro de programação', () => {
    const [uma, outra] = [
      { ...saida, estornoId: null },
      { ...entrada, estornoId: null },
    ];
    expect(() => estornar([])).toThrow('ausente');
    const errados = [
      [uma],
      [uma, uma],
      [uma, { ...outra, valor: centavos(1) }],
      [uma, { ...pagamento, sentido: 'entrada' as const, valor: centavos(50000) }],
      [uma, outra, outra],
      [pagamento, pagamento],
    ];
    for (const originais of errados) expect(() => estornar(originais)).toThrow('duas pernas');
  });
});
