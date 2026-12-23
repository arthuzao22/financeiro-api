// S6.2 · migration 08 livro_movimentacoes, conferências do COMMIT: alocações e classificações fecham a
// movimentação componente a componente (RN-13, RN-02), e a transferência tem as duas pernas (C-02).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comoApp, encerrarPools, inserirCentro } from './cenario-de-cadastros.js';
import {
  classificado,
  criarEmpresaDoLivro,
  type EmpresaDoLivro,
  esperarRecusa,
  estornoDe,
  gravar,
  inserirAlocacao,
  inserirClassificacao,
  lancar,
  lancarUm,
  type NovaAlocacao,
  type NovaClassificacao,
  novaParcela,
  type NovoLancamento,
  recusaCom,
  saldoDe,
  transferencia,
} from './cenario-do-livro.js';

let empresa: EmpresaDoLivro;

beforeAll(async () => {
  empresa = await criarEmpresaDoLivro();
});
afterAll(async () => {
  await encerrarPools();
});

const texto = (parte: string): object => recusaCom('23514', parte);
const recusa = (constraint: string): object => ({ code: '23514', constraint });
const SEM_FECHAR = texto('as alocações não fecham');
const SEM_CLASSIFICAR = texto('as classificações não fecham');
const TIPO_ERRADO = texto('não combina com o do título');

/** R$ 100,00 de principal, 2,00 de juros, 3,00 de multa e 5,00 de desconto: R$ 100,00 pagos. */
const ENCARGOS = { principal: '100.00', juros: '2.00', multa: '3.00', desconto: '5.00' } as const;
const DOS_ENCARGOS: readonly NovaClassificacao[] = [
  { componente: 'juros', valor: '2.00' },
  { componente: 'multa', valor: '3.00' },
  { componente: 'desconto', valor: '5.00' },
];
const comEncargos = (dados: NovoLancamento = {}): NovoLancamento => ({
  tipo: 'pagamento',
  valor: '100.00',
  alocacoes: [{ parcelaId: empresa.aPagar, ...ENCARGOS }],
  classificacoes: DOS_ENCARGOS,
  ...dados,
});

describe('alocações: CHECKs e título', () => {
  it.each<[string, Omit<NovaAlocacao, 'parcelaId'>, string]>([
    ['sem principal', { principal: '0' }, 'movimentacao_alocacoes_desconto_ck'],
    ['juros negativos', { principal: '10', juros: '-1' }, 'movimentacao_alocacoes_encargos_ck'],
    ['multa negativa', { principal: '10', multa: '-1' }, 'movimentacao_alocacoes_encargos_ck'],
    ['desconto negativo', { principal: '10', desconto: '-1' }, 'movimentacao_alocacoes_desconto_ck'],
    [
      'desconto igual ao principal',
      { principal: '10', desconto: '10' },
      'movimentacao_alocacoes_desconto_ck',
    ],
  ])('%s é recusado', async (_caso, dados, constraint) => {
    const alocacoes = [{ parcelaId: empresa.aPagar, ...dados }];
    await esperarRecusa(empresa, [{ tipo: 'pagamento', alocacoes }], recusa(constraint));
  });

  it('pagamento só paga título a pagar; recebimento, a receber; os outros tipos, nenhum', async () => {
    const pagar = [{ parcelaId: empresa.aPagar, principal: '10.00' }];
    const receber = [{ parcelaId: empresa.aReceber, principal: '10.00' }];
    const recebimento = { tipo: 'recebimento', sentido: 'entrada' };
    await esperarRecusa(empresa, [{ tipo: 'pagamento', alocacoes: receber }], TIPO_ERRADO);
    await esperarRecusa(empresa, [{ ...recebimento, alocacoes: pagar }], TIPO_ERRADO);
    await esperarRecusa(empresa, [{ ...classificado({}), alocacoes: pagar }], TIPO_ERRADO);
    await expect(lancar(empresa, { tipo: 'pagamento', alocacoes: pagar })).resolves.toHaveLength(1);
    await expect(lancar(empresa, { ...recebimento, alocacoes: receber })).resolves.toHaveLength(1);
  });

  it('a mesma parcela não entra duas vezes na movimentação', async () => {
    const metade = { parcelaId: empresa.aPagar, principal: '5.00' };
    const repetida = { code: '23505', constraint: 'movimentacao_alocacoes_parcela_uk' };
    await esperarRecusa(empresa, [{ tipo: 'pagamento', alocacoes: [metade, metade] }], repetida);
  });
});

describe('no COMMIT: baixa', () => {
  it('fecha com principal + juros + multa - desconto e cada encargo classificado', async () => {
    await expect(lancar(empresa, comEncargos())).resolves.toHaveLength(1);
  });

  it('uma movimentação paga várias parcelas, com o encargo dividido por centro de custo', async () => {
    const outra = await novaParcela(empresa, 'pagar');
    const centroCustoId = await inserirCentro({ organizacaoId: empresa.organizacaoId });
    const alocacoes = [
      { parcelaId: empresa.aPagar, principal: '10.00', juros: '1.00' },
      { parcelaId: outra, principal: '20.00', juros: '2.00' },
    ];
    const classificacoes = [
      { componente: 'juros', valor: '1.50' },
      { componente: 'juros', valor: '1.50', centroCustoId },
    ];
    await expect(
      lancar(empresa, { tipo: 'pagamento', valor: '33.00', alocacoes, classificacoes }),
    ).resolves.toHaveLength(1);
  });

  it.each<[string, NovoLancamento, object]>([
    ['sem alocação', { alocacoes: [], classificacoes: [] }, SEM_FECHAR],
    ['com um centavo a mais que as alocações', { valor: '100.01' }, SEM_FECHAR],
    ['com um centavo a menos', { valor: '99.99' }, SEM_FECHAR],
    ['sem classificar os encargos', { classificacoes: [] }, SEM_CLASSIFICAR],
    ['sem classificar um deles', { classificacoes: DOS_ENCARGOS.slice(1) }, SEM_CLASSIFICAR],
    [
      'com juros e multa trocados (o total fecha)',
      {
        classificacoes: [
          { componente: 'juros', valor: '3.00' },
          { componente: 'multa', valor: '2.00' },
          { componente: 'desconto', valor: '5.00' },
        ],
      },
      SEM_CLASSIFICAR,
    ],
    [
      'com o principal classificado',
      { classificacoes: [...DOS_ENCARGOS, { componente: 'valor', valor: '100.00' }] },
      SEM_CLASSIFICAR,
    ],
  ])('%s é recusada', async (_caso, dados, erro) => {
    await esperarRecusa(empresa, [comEncargos(dados)], erro);
  });
});

describe('estorno de baixa com encargos (RN-04)', () => {
  it.each<[string, string, () => string]>([
    ['pagamento', 'saida', () => empresa.aPagar],
    ['recebimento', 'entrada', () => empresa.aReceber],
  ])('%s: passa sem alocação nem classificação e devolve o saldo', async (tipo, sentido, parcela) => {
    const antes = await saldoDe(empresa.contaId);
    const alocacoes = [{ parcelaId: parcela(), ...ENCARGOS }];
    const baixa = comEncargos({ id: randomUUID(), tipo, sentido, alocacoes });
    await lancar(empresa, baixa);
    expect(await saldoDe(empresa.contaId)).not.toBe(antes);
    await esperarRecusa(empresa, [estornoDe(baixa, { classificacoes: DOS_ENCARGOS })], SEM_CLASSIFICAR);
    await esperarRecusa(empresa, [estornoDe(baixa, { alocacoes })], TIPO_ERRADO);
    await lancar(empresa, estornoDe(baixa));
    expect(await saldoDe(empresa.contaId)).toBe(antes);
  });
});

describe('no COMMIT: tarifa, rendimento, ajuste e estorno', () => {
  it.each([
    ['tarifa', 'saida'],
    ['rendimento', 'entrada'],
    ['ajuste_saldo', 'entrada'],
  ])('%s sem classificação, incompleta ou de encargo é recusado', async (tipo, sentido) => {
    const base = { tipo, sentido, valor: '10.00' };
    const casos: (readonly NovaClassificacao[])[] = [
      [],
      [{ componente: 'valor', valor: '9.99' }],
      [{ componente: 'juros', valor: '10.00' }],
    ];
    for (const classificacoes of casos) {
      await esperarRecusa(empresa, [{ ...base, classificacoes }], SEM_CLASSIFICAR);
    }
  });

  it('transferência e estorno não têm classificação', async () => {
    const [saida, entrada] = transferencia(empresa);
    await esperarRecusa(empresa, [classificado(saida), entrada], SEM_CLASSIFICAR);
    const tarifa = classificado({ id: randomUUID() });
    await lancar(empresa, tarifa);
    await esperarRecusa(empresa, [classificado(estornoDe(tarifa))], SEM_CLASSIFICAR);
  });

  it('classificação: componente e valor válidos, destino sem repetição (sem centro também conflita)', async () => {
    const com = (...classificacoes: NovaClassificacao[]): NovoLancamento[] => [{ classificacoes }];
    const metade = { componente: 'valor', valor: '5.00' };
    await esperarRecusa(
      empresa,
      com({ componente: 'principal', valor: '10.00' }),
      recusa('movimentacao_classificacoes_componente_ck'),
    );
    await esperarRecusa(
      empresa,
      com({ componente: 'valor', valor: '0' }),
      recusa('movimentacao_classificacoes_valor_ck'),
    );
    await esperarRecusa(empresa, com(metade, metade), {
      code: '23505',
      constraint: 'movimentacao_classificacoes_destino_uk',
    });
  });
});

describe('detalhe acrescentado depois', () => {
  it('antecipar a conferência não dispensa a do que vier depois', async () => {
    const { organizacaoId, usuarioId } = empresa;
    const antecipar = comoApp({ organizacaoId, usuarioId }, async (conexao) => {
      const [movimentacaoId = ''] = await gravar(empresa, [comEncargos()], conexao);
      await conexao.query('set constraints all immediate');
      await conexao.query('set constraints all deferred');
      const extra = { movimentacaoId, componente: 'valor', valor: '0.01' };
      await inserirClassificacao(empresa, extra, conexao);
    });
    await expect(antecipar).rejects.toMatchObject(SEM_CLASSIFICAR);
  });

  it('alocação e classificação em movimentação já gravada são recusadas', async () => {
    const movimentacaoId = await lancarUm(empresa, comEncargos());
    const nova = { parcelaId: await novaParcela(empresa, 'pagar'), principal: '0.01' };
    await expect(inserirAlocacao(empresa, { ...nova, movimentacaoId })).rejects.toMatchObject(SEM_FECHAR);
    const centroCustoId = await inserirCentro({ organizacaoId: empresa.organizacaoId });
    await expect(
      inserirClassificacao(empresa, { movimentacaoId, componente: 'juros', valor: '0.01', centroCustoId }),
    ).rejects.toMatchObject(SEM_CLASSIFICAR);
  });
});

describe('no COMMIT: transferência', () => {
  const PAR = texto('uma saída e uma entrada');

  it('as duas pernas passam e a soma das contas não muda', async () => {
    const nova = await criarEmpresaDoLivro();
    await lancar(nova, ...transferencia(nova, '25.00'));
    expect(await saldoDe(nova.contaId)).toBe('-25.00');
    expect(await saldoDe(nova.outraContaId)).toBe('25.00');
  });

  it('uma perna só é recusada', async () => {
    const [saida, entrada] = transferencia(empresa);
    await esperarRecusa(empresa, [saida], PAR);
    await esperarRecusa(empresa, [entrada], PAR);
  });

  it.each<[string, () => NovoLancamento]>([
    ['mesma conta', () => ({ contaId: empresa.contaId })],
    ['valores diferentes', () => ({ valor: '10.01' })],
    ['datas diferentes', () => ({ data: '2026-12-11' })],
  ])('%s é recusada', async (_caso, dados) => {
    const [saida, entrada] = transferencia(empresa);
    await esperarRecusa(empresa, [saida, { ...entrada, ...dados() }], PAR);
  });

  it('duas saídas no mesmo par são recusadas; terceira perna depois, também', async () => {
    const [saida, entrada] = transferencia(empresa);
    const repetida = { code: '23505', constraint: 'movimentacoes_par_uk' };
    await esperarRecusa(empresa, [saida, { ...entrada, sentido: 'saida' }], repetida);
    await lancar(empresa, saida, entrada);
    await esperarRecusa(empresa, [{ ...entrada, id: randomUUID() }], repetida);
  });

  it('o estorno desfaz as duas pernas num par novo', async () => {
    const [saida, entrada] = transferencia(empresa);
    await lancar(empresa, saida, entrada);
    const parId = randomUUID();
    await esperarRecusa(empresa, [estornoDe(saida, { parId })], PAR);
    const estornos = [estornoDe(saida, { parId }), estornoDe(entrada, { parId })];
    await expect(lancar(empresa, ...estornos)).resolves.toHaveLength(2);
  });

  it('estorno que junta pernas de transferências diferentes é recusado', async () => {
    const [saida, entrada] = transferencia(empresa);
    const [outraSaida, outraEntrada] = transferencia(empresa);
    await lancar(empresa, saida, entrada, outraSaida, outraEntrada);
    const parId = randomUUID();
    const misturados = [estornoDe(saida, { parId }), estornoDe(outraEntrada, { parId })];
    await esperarRecusa(empresa, misturados, texto('as duas pernas do mesmo par'));
  });
});
