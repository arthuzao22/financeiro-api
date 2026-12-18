// S4.5 · planejarEdicao (D54) com os cenários do parecer do finance-analyst (18/12/2026), em centavos.
import { describe, expect, it } from 'vitest';
import { Competencia } from '../../valores/competencia.js';
import type { Dinheiro } from '../../valores/dinheiro.js';
import {
  MAXIMO_DE_PARCELAS_DO_TITULO,
  planejarEdicao,
  rateioDoTotal,
  type LinhaEmEdicao,
  type ParcelaEmEdicao,
  type PedidoDeEdicao,
  type PlanoDeEdicao,
  type TituloEmEdicao,
} from '../edicao-do-titulo.js';
import { RegraDeEncargos } from '../regra-de-encargos.js';
import { capturarRegra, centavos, data, pct } from './apoio.js';

const [A, B, C, X] = ['a', 'b', 'c', 'x'].map((letra) => `019b0000-0000-7000-8000-00000000000${letra}`);
const ID_A = A ?? '';
const ID_B = B ?? '';
const ID_C = C ?? '';
const ALHEIO = X ?? '';
const CAT_1 = '019b0000-0000-7000-8000-000000000101';
const CAT_2 = '019b0000-0000-7000-8000-000000000102';
const CAT_3 = '019b0000-0000-7000-8000-000000000103';
const CONTA = '019b0000-0000-7000-8000-000000000201';
const OUTRA_CONTA = '019b0000-0000-7000-8000-000000000202';
const PESSOA = '019b0000-0000-7000-8000-000000000301';

function parcela(id: string, numero: number, campos: Partial<ParcelaEmEdicao> = {}): ParcelaEmEdicao {
  return {
    id,
    numero,
    valor: centavos(3333),
    vencimento: data('2027-01-10'),
    contaPrevistaId: null,
    status: 'aberta',
    multa: pct('0'),
    jurosAoMes: pct('0'),
    desconto: centavos(0),
    descontoAte: null,
    versao: 1,
    ...campos,
  };
}

const RATEIO_66_33: readonly LinhaEmEdicao[] = [
  { categoriaId: CAT_1, centroDeCustoId: null, valor: centavos(6667), percentual: pct('66.6667') },
  { categoriaId: CAT_2, centroDeCustoId: null, valor: centavos(3333), percentual: pct('33.3333') },
];

/** Base do parecer: A 33,33 10/01 · B 33,33 10/02 · C 33,34 10/03; total 100,00; rateio 66,67/33,33. */
function base(campos: Partial<TituloEmEdicao> = {}): TituloEmEdicao {
  return {
    pessoa: { id: PESSOA },
    descricao: 'Aluguel',
    documentoNumero: null,
    linhaDigitavel: null,
    competencia: Competencia.deTexto('2026-12'),
    valorTotal: centavos(10000),
    parcelas: [
      parcela(ID_A, 1),
      parcela(ID_B, 2, { vencimento: data('2027-02-10') }),
      parcela(ID_C, 3, { valor: centavos(3334), vencimento: data('2027-03-10') }),
    ],
    rateio: RATEIO_66_33,
    ...campos,
  };
}

function planejar(pedido: PedidoDeEdicao, atual: TituloEmEdicao = base()): PlanoDeEdicao {
  const plano = planejarEdicao(atual, pedido);
  if (plano === null) throw new Error('esperava um plano');
  return plano;
}

const centavosDe = (lista: readonly { readonly valor: Dinheiro }[]): bigint[] =>
  lista.map((item) => item.valor.centavos);

const manual = (
  ...parcelas: { id?: string; valor: number; vencimento: string }[]
): PedidoDeEdicao['parcelamento'] => ({
  modo: 'manual',
  parcelas: parcelas.map((p) => ({ id: p.id, valor: centavos(p.valor), vencimento: data(p.vencimento) })),
});

const iguais = (total: number, quantidade: number): PedidoDeEdicao['parcelamento'] => ({
  modo: 'partes_iguais',
  valorTotal: centavos(total),
  quantidade,
  primeiroVencimento: data('2027-01-10'),
  intervalo: { unidade: 'meses', quantidade: 1 },
});

describe('planejarEdicao: sem mudança (D54 k)', () => {
  it('corpo igual ao gravado → null', () => {
    expect(planejarEdicao(base(), { descricao: 'Aluguel', pessoaId: PESSOA })).toBeNull();
  });

  it('rateio reenviado na mesma ordem com os mesmos valores → null', () => {
    const rateio: PedidoDeEdicao['rateio'] = {
      modo: 'percentual',
      linhas: [
        { categoriaId: CAT_1, centroDeCustoId: null, percentual: pct('66.6667') },
        { categoriaId: CAT_2, centroDeCustoId: null, percentual: pct('33.3333') },
      ],
    };
    expect(planejarEdicao(base(), { rateio })).toBeNull();
  });

  it('linhas reordenadas = mudança (o resto muda de linha)', () => {
    const plano = planejar({
      rateio: {
        modo: 'percentual',
        linhas: [
          { categoriaId: CAT_2, centroDeCustoId: null, percentual: pct('33.3333') },
          { categoriaId: CAT_1, centroDeCustoId: null, percentual: pct('66.6667') },
        ],
      },
    });
    expect(plano.rateio === null ? [] : centavosDe(plano.rateio.linhas)).toEqual([3333n, 6667n]);
  });
});

describe('planejarEdicao: campos do título', () => {
  it('só a descrição: parcelas intactas, sem pares nem rateio', () => {
    const plano = planejar({ descricao: 'Aluguel de janeiro' });
    expect(plano.campos.descricao).toBe('Aluguel de janeiro');
    expect(plano.mantidas.every((m) => !m.mudou)).toBe(true);
    expect([plano.novas, plano.canceladas, plano.pares]).toEqual([[], [], []]);
    expect(plano.rateio).toBeNull();
    expect(plano.valorTotal.centavos).toBe(10000n);
  });

  it('documento null tira; competência muda', () => {
    const plano = planejar(
      { documentoNumero: null, competencia: Competencia.deTexto('2027-01') },
      base({ documentoNumero: 'NF 1' }),
    );
    expect(plano.campos.documentoNumero).toBeNull();
    expect(plano.campos.competencia.paraTexto()).toBe('2027-01');
  });

  it('RN-07b: pessoa trocada → todas as parcelas finais são pares', () => {
    const plano = planejar({ pessoaId: '019b0000-0000-7000-8000-000000000302' });
    expect(plano.pessoaTrocada).toBe(true);
    expect(centavosDe(plano.pares)).toEqual([3333n, 3333n, 3334n]);
  });
});

describe('planejarEdicao: parcelas manuais (D54 c)', () => {
  it('[A 50,00, B 50,00] → C cancelada, total 100,00 e rateio inalterado', () => {
    const plano = planejar({
      parcelamento: manual(
        { id: ID_A, valor: 5000, vencimento: '2027-01-10' },
        { id: ID_B, valor: 5000, vencimento: '2027-02-10' },
      ),
    });
    expect(plano.canceladas).toEqual([{ id: ID_C, versao: 1 }]);
    expect(plano.mantidas.map((m) => [m.id, m.numero, m.mudou, m.mudouOPar])).toEqual([
      [ID_A, 1, true, true],
      [ID_B, 2, true, true],
    ]);
    expect(plano.valorTotal.centavos).toBe(10000n);
    expect(plano.rateio).toBeNull();
    expect(centavosDe(plano.pares)).toEqual([5000n, 5000n]);
  });

  it('3→2→3: com C cancelada, uma parcela sem id entra como nº 3; nada sai', () => {
    const atual = base({
      parcelas: [
        parcela(ID_A, 1, { valor: centavos(5000) }),
        parcela(ID_B, 2, { valor: centavos(5000), vencimento: data('2027-02-10') }),
        parcela(ID_C, 3, { status: 'cancelada', vencimento: data('2027-03-10') }),
      ],
    });
    const plano = planejar(
      {
        parcelamento: manual(
          { id: ID_A, valor: 5000, vencimento: '2027-01-10' },
          { id: ID_B, valor: 5000, vencimento: '2027-02-10' },
          { valor: 2500, vencimento: '2027-03-10' },
        ),
      },
      atual,
    );
    expect(plano.canceladas).toEqual([]);
    expect(plano.novas.map((n) => [n.numero, n.valor.centavos])).toEqual([[3, 2500n]]);
    expect(plano.mantidas.every((m) => !m.mudou)).toBe(true);
    expect(plano.valorTotal.centavos).toBe(12500n);
    expect(centavosDe(plano.pares)).toEqual([2500n]);
  });

  it('empate: [novo X 10,00 10/02, B 10,00 10/02, A 80,00 10/01] → A nº1, X nº2, B nº3', () => {
    const plano = planejar({
      parcelamento: manual(
        { valor: 1000, vencimento: '2027-02-10' },
        { id: ID_B, valor: 1000, vencimento: '2027-02-10' },
        { id: ID_A, valor: 8000, vencimento: '2027-01-10' },
      ),
    });
    expect(plano.mantidas.map((m) => [m.id, m.numero])).toEqual([
      [ID_A, 1],
      [ID_B, 3],
    ]);
    expect(plano.novas.map((n) => n.numero)).toEqual([2]);
    expect(plano.canceladas.map((c) => c.id)).toEqual([ID_C]);
  });

  it('id alheio ou de parcela cancelada → 422 parcela_inexistente', () => {
    const atual = base({
      parcelas: [parcela(ID_A, 1, { valor: centavos(10000) }), parcela(ID_C, 2, { status: 'cancelada' })],
    });
    const erro = capturarRegra(() =>
      planejarEdicao(atual, {
        parcelamento: manual(
          { id: ALHEIO, valor: 5000, vencimento: '2027-01-10' },
          { id: ID_C, valor: 5000, vencimento: '2027-01-10' },
        ),
      }),
    );
    expect([erro.codigo, erro.detalhes]).toEqual(['parcela_inexistente', { parcelaIds: [ALHEIO, ID_C] }]);
  });

  it('renumeração sozinha é mudança da parcela, não par da RN-07b', () => {
    const plano = planejar({
      parcelamento: manual(
        { id: ID_A, valor: 3333, vencimento: '2027-04-10' },
        { id: ID_B, valor: 3333, vencimento: '2027-02-10' },
        { id: ID_C, valor: 3334, vencimento: '2027-03-10' },
      ),
    });
    expect(plano.mantidas.map((m) => [m.id, m.numero, m.mudou, m.mudouOPar])).toEqual([
      [ID_B, 1, true, false],
      [ID_C, 2, true, false],
      [ID_A, 3, true, true],
    ]);
    expect(centavosDe(plano.pares)).toEqual([3333n]);
  });
});

describe('planejarEdicao: partes iguais (D54 c, D21)', () => {
  it('RN-06: 100,01 × 3 → 33,33 · 33,33 · 33,35 nas mesmas ids; rateio 66,67 · 33,34', () => {
    const plano = planejar({ parcelamento: iguais(10001, 3) });
    expect(plano.mantidas.map((m) => [m.id, m.valor.centavos])).toEqual([
      [ID_A, 3333n],
      [ID_B, 3333n],
      [ID_C, 3335n],
    ]);
    expect(plano.valorTotal.centavos).toBe(10001n);
    expect(plano.rateio === null ? [] : centavosDe(plano.rateio.linhas)).toEqual([6667n, 3334n]);
  });

  it('1º vencimento 31/01 → 31/01, 28/02 e 31/03 nas mesmas ids', () => {
    const plano = planejar({
      parcelamento: {
        modo: 'partes_iguais',
        valorTotal: centavos(10000),
        quantidade: 3,
        primeiroVencimento: data('2027-01-31'),
        intervalo: { unidade: 'meses', quantidade: 1 },
      },
    });
    expect(plano.mantidas.map((m) => [m.id, m.vencimento.paraTexto()])).toEqual([
      [ID_A, '2027-01-31'],
      [ID_B, '2027-02-28'],
      [ID_C, '2027-03-31'],
    ]);
  });

  it('3→5: as 3 ativas mudam e entram 2 novas (nº 4 e 5)', () => {
    const plano = planejar({ parcelamento: iguais(10000, 5) });
    expect(plano.mantidas.map((m) => m.id)).toEqual([ID_A, ID_B, ID_C]);
    expect(plano.novas.map((n) => [n.numero, n.valor.centavos])).toEqual([
      [4, 2000n],
      [5, 2000n],
    ]);
    expect(plano.canceladas).toEqual([]);
  });

  it('3→2: a sobra (C) é cancelada', () => {
    const plano = planejar({ parcelamento: iguais(10000, 2) });
    expect(plano.mantidas.map((m) => m.id)).toEqual([ID_A, ID_B]);
    expect(plano.canceladas.map((c) => c.id)).toEqual([ID_C]);
  });
});

describe('planejarEdicao: rateio sobre o total novo (D54 e)', () => {
  const tres: readonly LinhaEmEdicao[] = [
    { categoriaId: CAT_1, centroDeCustoId: null, valor: centavos(3333), percentual: pct('33.3333') },
    { categoriaId: CAT_2, centroDeCustoId: null, valor: centavos(3333), percentual: pct('33.3333') },
    { categoriaId: CAT_3, centroDeCustoId: null, valor: centavos(3334), percentual: pct('33.3334') },
  ];
  const meio: readonly LinhaEmEdicao[] = [
    { categoriaId: CAT_1, centroDeCustoId: null, valor: centavos(5000), percentual: pct('50') },
    { categoriaId: CAT_2, centroDeCustoId: null, valor: centavos(5000), percentual: pct('50') },
  ];

  it('33,3333/33,3333/33,3334 sobre 100,01 → 33,34 · 33,34 · 33,33 (a última cai)', () => {
    expect(centavosDe(rateioDoTotal(tres, centavos(10001)).linhas)).toEqual([3334n, 3334n, 3333n]);
  });

  it('50/50 sobre 100,01 → 50,00 · 50,01; sobre 100,03 → 50,02 · 50,01', () => {
    expect(centavosDe(rateioDoTotal(meio, centavos(10001)).linhas)).toEqual([5000n, 5001n]);
    expect(centavosDe(rateioDoTotal(meio, centavos(10003)).linhas)).toEqual([5002n, 5001n]);
  });

  it('50/50 sobre 0,01 → 422 rateio_linha_sem_valor', () => {
    expect(capturarRegra(() => rateioDoTotal(meio, centavos(1))).codigo).toBe('rateio_linha_sem_valor');
  });

  it('percentual 100,00 → 100,01 em 3 linhas, pela edição das parcelas', () => {
    const plano = planejar({ parcelamento: iguais(10001, 3) }, base({ rateio: tres }));
    expect(plano.rateio === null ? [] : centavosDe(plano.rateio.linhas)).toEqual([3334n, 3334n, 3333n]);
  });

  it('por valor com total diferente e sem rateio no corpo → 422 rateio_nao_fecha', () => {
    const porValor = RATEIO_66_33.map((linha) => ({ ...linha, percentual: null }));
    const erro = capturarRegra(() =>
      planejarEdicao(base({ rateio: porValor }), { parcelamento: iguais(10001, 3) }),
    );
    expect(erro.codigo).toBe('rateio_nao_fecha');
  });

  it('percentual → valor com os mesmos centavos é mudança (o modo muda)', () => {
    const linhas = RATEIO_66_33.map(({ categoriaId, centroDeCustoId, valor }) => ({
      categoriaId,
      centroDeCustoId,
      valor,
    }));
    const plano = planejar({ rateio: { modo: 'valor', linhas } });
    expect(plano.rateio?.linhas.map((l) => [l.valor.centavos, l.percentual])).toEqual([
      [6667n, null],
      [3333n, null],
    ]);
    expect(plano.mantidas.some((m) => m.mudou)).toBe(false);
  });

  it('rateio enviado fecha no total novo', () => {
    const plano = planejar({
      parcelamento: iguais(20000, 2),
      rateio: {
        modo: 'valor',
        linhas: [{ categoriaId: CAT_3, centroDeCustoId: null, valor: centavos(20000) }],
      },
    });
    expect(plano.rateio?.linhas.map((l) => l.categoriaId)).toEqual([CAT_3]);
  });
});

describe('planejarEdicao: encargos (D54 f)', () => {
  const comDesconto = (ate: string): TituloEmEdicao =>
    base({
      parcelas: base().parcelas.map((p) => ({
        ...p,
        multa: pct('2'),
        desconto: centavos(3332),
        descontoAte: data(ate),
      })),
    });

  it('ausentes: ficam os gravados e as novas recebem os mesmos', () => {
    const plano = planejar({ parcelamento: iguais(20000, 4) }, comDesconto('2027-01-05'));
    expect(plano.encargos.multa.paraDecimal()).toBe('2.0000');
    expect(plano.encargos.desconto.centavos).toBe(3332n);
    expect(plano.novas.map((n) => n.numero)).toEqual([4]);
  });

  it('a parcela que recusa sai com o número final, depois de renumerar (A era a 1, vira a 2)', () => {
    const parcelamento = manual(
      { id: ID_A, valor: 3332, vencimento: '2027-02-15' },
      { id: ID_B, valor: 3333, vencimento: '2027-02-10' },
      { id: ID_C, valor: 3335, vencimento: '2027-03-10' },
    );
    const erro = capturarRegra(() => planejarEdicao(comDesconto('2027-01-05'), { parcelamento }));
    expect([erro.codigo, erro.detalhes]).toEqual([
      'encargos_invalidos',
      { motivo: 'desconto_maior_que_parcela', parcela: 2 },
    ]);
  });

  it('desconto 33,32 e partes_iguais 100,00 × 4 → 422 encargos_invalidos (parcela 1)', () => {
    const atual = comDesconto('2027-01-05');
    const erro = capturarRegra(() => planejarEdicao(atual, { parcelamento: iguais(10000, 4) }));
    expect([erro.codigo, erro.detalhes]).toEqual([
      'encargos_invalidos',
      { motivo: 'desconto_maior_que_parcela', parcela: 1 },
    ]);
  });

  it('desconto até 05/01 e A vencendo 04/01 → 422 desconto_depois_do_vencimento; 05/01 passa', () => {
    const corpo = (vencimento: string): PedidoDeEdicao => ({
      parcelamento: manual(
        { id: ID_A, valor: 3333, vencimento },
        { id: ID_B, valor: 3333, vencimento: '2027-02-10' },
        { id: ID_C, valor: 3334, vencimento: '2027-03-10' },
      ),
    });
    const erro = capturarRegra(() => planejarEdicao(comDesconto('2027-01-05'), corpo('2027-01-04')));
    expect([erro.codigo, erro.detalhes]).toEqual([
      'encargos_invalidos',
      { motivo: 'desconto_depois_do_vencimento', parcela: 1 },
    ]);
    expect(planejar(corpo('2027-01-05'), comDesconto('2027-01-05')).mantidas[0]?.mudouOPar).toBe(true);
  });

  it('null limpa: todas mudam (versão), nenhuma vira par', () => {
    const plano = planejar({ encargos: null }, comDesconto('2027-01-05'));
    expect(plano.encargos.desconto.ehZero()).toBe(true);
    expect(plano.mantidas.every((m) => m.mudou && !m.mudouOPar)).toBe(true);
    expect(plano.pares).toEqual([]);
  });

  it('encargos iguais aos gravados → null', () => {
    expect(planejarEdicao(base(), { encargos: { multa: pct('0'), jurosAoMes: pct('0') } })).toBeNull();
    expect(RegraDeEncargos.vazia().multa.ehZero()).toBe(true);
  });
});

describe('planejarEdicao: conta prevista (D54 g, parecer)', () => {
  it('presente: vai para todas; só a conta muda → mudou, sem par', () => {
    const plano = planejar({ contaPrevistaId: CONTA });
    expect(plano.mantidas.map((m) => m.contaPrevistaId)).toEqual([CONTA, CONTA, CONTA]);
    expect(plano.mantidas.every((m) => m.mudou && !m.mudouOPar)).toBe(true);
    expect(plano.contaDasNovas).toBe(CONTA);
  });

  it('ausente: a nova herda a conta comum a todas as ativas', () => {
    const atual = base({ parcelas: base().parcelas.map((p) => ({ ...p, contaPrevistaId: CONTA })) });
    expect(planejar({ parcelamento: iguais(10000, 4) }, atual).contaDasNovas).toBe(CONTA);
  });

  it('ausente com contas divergentes: a nova nasce sem conta', () => {
    const [p1, ...resto] = base().parcelas;
    const atual = base({
      parcelas: [...(p1 === undefined ? [] : [{ ...p1, contaPrevistaId: OUTRA_CONTA }]), ...resto],
    });
    expect(planejar({ parcelamento: iguais(10000, 4) }, atual).contaDasNovas).toBeNull();
  });
});

describe('planejarEdicao: linha digitável (D54 i)', () => {
  const LINHA = '1'.repeat(47);
  const unica = (campos: Partial<TituloEmEdicao> = {}): TituloEmEdicao =>
    base({ parcelas: [parcela(ID_A, 1, { valor: centavos(10000) })], ...campos });

  it('linha com 3 parcelas gravadas → 422 parcelamento_invalido (linha_digitavel_exige_parcela_unica)', () => {
    const erro = capturarRegra(() => planejarEdicao(base(), { linhaDigitavel: LINHA }));
    expect([erro.codigo, erro.detalhes]).toEqual([
      'parcelamento_invalido',
      { motivo: 'linha_digitavel_exige_parcela_unica' },
    ]);
  });

  it('título com linha e parcelamento em 2 → 422 parcelamento_invalido', () => {
    const erro = capturarRegra(() =>
      planejarEdicao(unica({ linhaDigitavel: LINHA }), { parcelamento: iguais(10000, 2) }),
    );
    expect(erro.codigo).toBe('parcelamento_invalido');
  });

  it('linha nova (com separadores) → mudou e a conferir', () => {
    const plano = planejar({ linhaDigitavel: `${LINHA.slice(0, 5)}.${LINHA.slice(5)}` }, unica());
    expect(plano.linha).toEqual({ digitos: LINHA, mudou: true, aConferir: true });
  });

  it('linha inalterada e parcela única mudando valor → relida, sem mudar', () => {
    const plano = planejar(
      { parcelamento: manual({ id: ID_A, valor: 9000, vencimento: '2027-01-10' }) },
      unica({ linhaDigitavel: LINHA }),
    );
    expect(plano.linha).toEqual({ digitos: LINHA, mudou: false, aConferir: true });
  });

  it('linha inalterada com parcela inalterada não é relida; null tira', () => {
    const atual = unica({ linhaDigitavel: LINHA });
    expect(planejar({ descricao: 'Outra' }, atual).linha.aConferir).toBe(false);
    expect(planejar({ linhaDigitavel: null }, atual).linha).toEqual({
      digitos: null,
      mudou: true,
      aConferir: false,
    });
    expect(planejarEdicao(atual, { linhaDigitavel: LINHA })).toBeNull();
  });
});

describe('planejarEdicao: teto de parcelas do título, canceladas inclusive', () => {
  /** A, B e C ativas mais `quantas` canceladas. */
  const comCanceladas = (quantas: number): TituloEmEdicao => {
    const canceladas = Array.from({ length: quantas }, (_, i) =>
      parcela(`019b0000-0000-7000-8000-${String(i + 1000).padStart(12, '0')}`, i + 4, {
        status: 'cancelada',
      }),
    );
    return base({ parcelas: [...base().parcelas, ...canceladas] });
  };

  it('o teto é 1.000', () => {
    expect(MAXIMO_DE_PARCELAS_DO_TITULO).toBe(1000);
  });

  it('998 gravadas + 2 novas = 1.000 → passa', () => {
    expect(planejar({ parcelamento: iguais(10000, 5) }, comCanceladas(995)).novas).toHaveLength(2);
  });

  it('999 gravadas + 2 novas = 1.001 → 422 titulo_com_parcelas_demais com limite e total', () => {
    const erro = capturarRegra(() => planejarEdicao(comCanceladas(996), { parcelamento: iguais(10000, 5) }));
    expect([erro.status, erro.codigo, erro.detalhes]).toEqual([
      422,
      'titulo_com_parcelas_demais',
      { limite: 1000, total: 1001 },
    ]);
  });

  it('acima do teto, a edição que não cria parcela passa (descrição, menos parcelas)', () => {
    const cheio = comCanceladas(1200);
    expect(planejar({ descricao: 'Outra' }, cheio).campos.descricao).toBe('Outra');
    expect(planejar({ parcelamento: iguais(10000, 2) }, cheio).canceladas).toHaveLength(1);
  });
});
