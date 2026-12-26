// S6.6b · o núcleo com várias parcelas: os cenários do finance-analyst (o número está em cada teste), em
// centavos. Nos de limite, a decisão é a mesma em todas as ordens dos itens (D82 f).
import { describe, expect, it } from 'vitest';
import {
  centavos,
  type CenaDoNucleo,
  dia,
  montarNucleo,
  ordensDe,
  type Pagamento,
  recusadosEm,
  recusaDe,
  titulosDoPedido,
  type TituloDaCena,
} from './apoio-do-nucleo.js';

const paga = (parcela: string, principal: bigint, encargos: Partial<Pagamento> = {}): Pagamento => ({
  titulo: 't1',
  parcela,
  principal,
  ...encargos,
});

const totalDe = async (cena: CenaDoNucleo, pagamentos: readonly Pagamento[]): Promise<bigint | undefined> => {
  const { baixar, lancamentos } = montarNucleo(cena);
  await baixar(pagamentos);
  return lancamentos[0]?.valor === undefined ? undefined : emCentavos(lancamentos[0].valor.paraDecimal());
};
const emCentavos = (decimal: string): bigint => BigInt(decimal.replace('.', ''));

/** Os recusados por parcela, que tem de ser os mesmos em toda ordem, sempre na ordem do corpo. */
async function recusadosEmTodaOrdem(
  cena: CenaDoNucleo,
  pagamentos: readonly Pagamento[],
): Promise<Record<string, unknown>> {
  const vistos: Record<string, unknown>[] = [];
  for (const ordem of ordensDe(pagamentos)) {
    const { baixar, lancamentos } = montarNucleo(cena);
    const recusados = recusadosEm(await recusaDe(baixar(ordem)));
    expect(lancamentos).toEqual([]);
    const ids = recusados.map(({ parcelaId }) => String(parcelaId));
    const doCorpo = titulosDoPedido(ordem).flatMap(({ parcelas }) => parcelas);
    expect(ids).toEqual(doCorpo.map(({ parcelaId }) => parcelaId).filter((id) => ids.includes(id)));
    const porParcela = new Map(recusados.map((recusado) => [String(recusado.parcelaId), recusado]));
    vistos.push(Object.fromEntries(porParcela));
  }
  const [primeira = {}, ...outras] = vistos;
  for (const outra of outras) expect(outra).toEqual(primeira);
  return primeira;
}

async function passaEmTodaOrdem(
  cena: CenaDoNucleo,
  pagamentos: readonly Pagamento[],
  total: bigint,
): Promise<void> {
  for (const ordem of ordensDe(pagamentos)) expect(await totalDe(cena, ordem)).toBe(total);
}

describe('valores e livro', () => {
  it('1: três parcelas de dois títulos → uma movimentação sem classificação', async () => {
    const { baixar, lancamentos, aplicadas, passos } = montarNucleo({
      titulos: [
        {
          id: 't1',
          parcelas: [
            { id: 'p1', valor: 100_000n },
            { id: 'p2', valor: 50_000n },
          ],
        },
        { id: 't2', parcelas: [{ id: 'p3', valor: 33_333n }] },
      ],
    });
    const pagamentos = [paga('p1', 100_000n), paga('p2', 50_000n), paga('p3', 33_333n, { titulo: 't2' })];
    const { movimentacao } = await baixar(pagamentos);
    expect(lancamentos).toMatchObject([
      {
        tipo: 'pagar',
        valor: centavos(183_333n),
        classificacoes: [],
        descricao: 'Baixa múltipla (3 parcelas)',
      },
    ]);
    expect(movimentacao.alocacoes.map(({ parcelaId, principal }) => [parcelaId, principal])).toEqual([
      ['p1', centavos(100_000n)],
      ['p2', centavos(50_000n)],
      ['p3', centavos(33_333n)],
    ]);
    expect(aplicadas.map(({ titulo, baixas }) => [titulo.id, baixas.length])).toEqual([
      ['t1', 2],
      ['t2', 1],
    ]);
    // Um comando por nível de trava, sem regra nem teto lidos: nenhum encargo.
    const travas = ['títulos', 'parcelas de t1 t2', 'conta', 'vínculo'];
    expect(passos).toEqual([...travas, 'lança', 'aplica t1', 'aplica t2']);
  });

  const COM_ENCARGOS = [
    paga('pA', 100_000n, { multa: 2_000n, juros: 400n }),
    paga('pB', 50_000n, { multa: 1_000n, juros: 200n }),
    paga('pC', 30_000n, { titulo: 't2', desconto: 1_500n }),
  ];
  it.each([
    ['2: a pagar', 'pagar', ['juros_pagos', 'multa_paga', 'desconto_obtido']],
    ['3: a receber', 'receber', ['juros_recebidos', 'multa_recebida', 'desconto_concedido']],
  ] as const)('%s, cada encargo somado numa linha da função dele', async (_caso, tipo, funcoes) => {
    const { baixar, lancamentos } = montarNucleo({
      titulos: [
        {
          id: 't1',
          tipo,
          parcelas: [
            { id: 'pA', valor: 100_000n },
            { id: 'pB', valor: 50_000n },
          ],
        },
        { id: 't2', tipo, parcelas: [{ id: 'pC', valor: 30_000n }] },
      ],
    });
    await baixar(COM_ENCARGOS, { justificativa: 'Acordo de pagamento' });
    const [juros, multa, desconto] = funcoes.map((funcao) => `categoria ${funcao}`);
    expect(lancamentos).toMatchObject([
      {
        tipo,
        valor: centavos(182_100n),
        classificacoes: [
          { componente: 'juros', categoriaId: juros, valor: centavos(600n) },
          { componente: 'multa', categoriaId: multa, valor: centavos(3_000n) },
          { componente: 'desconto', categoriaId: desconto, valor: centavos(1_500n) },
        ],
      },
    ]);
  });

  const A_E_B: TituloDaCena = {
    id: 't1',
    parcelas: [
      { id: 'pA', valor: 100_000n },
      { id: 'pB', valor: 50_000n },
    ],
  };

  it('4 e 20: uma parcial e uma liquidada; só o pedido de excesso desta é encerrado', async () => {
    const { baixar, lancamentos, aplicadas, encerrados } = montarNucleo({
      titulos: [A_E_B],
      comPedido: ['pA', 'pB'],
    });
    await baixar([paga('pA', 40_000n), paga('pB', 50_000n)]);
    expect(lancamentos[0]?.valor).toEqual(centavos(90_000n));
    expect(aplicadas[0]?.baixas.map(({ baixa }) => [baixa.situacao, baixa.valorBaixado])).toEqual([
      ['parcial', centavos(40_000n)],
      ['liquidada', centavos(50_000n)],
    ]);
    expect(encerrados).toEqual(['pedido de pB']);
  });

  it('6: uma acima do saldo recusa tudo, com o saldo dela', async () => {
    const cena = {
      titulos: [
        {
          ...A_E_B,
          parcelas: [
            { id: 'pA', valor: 100_000n, baixado: 40_000n },
            { id: 'pB', valor: 50_000n },
          ],
        },
      ],
    };
    expect(await recusadosEmTodaOrdem(cena, [paga('pA', 60_001n), paga('pB', 50_000n)])).toEqual({
      pA: { tituloId: 't1', parcelaId: 'pA', codigo: 'baixa_acima_do_saldo', saldo: '600.00' },
    });
  });

  it('D82 j: a auditoria tem um registro por parcela, com o total e a quantidade', async () => {
    const outro = { id: 't2', tipo: 'pagar', parcelas: [{ id: 'pC', valor: 30_000n }] } as const;
    const { baixar, auditorias } = montarNucleo({ titulos: [A_E_B, outro], cadastrosAlterados: ['t2'] });
    await baixar(COM_ENCARGOS);
    const comum = { valorDaMovimentacao: '1821.00', quantidadeDeParcelas: 3 };
    expect(auditorias.map(({ acao, entidadeId }) => [acao, entidadeId])).toEqual(
      Array.from({ length: 3 }, () => ['baixa.pagar', 'mov']),
    );
    expect(auditorias.map(({ depois }) => depois)).toMatchObject([
      { ...comum, tituloId: 't1', parcelaId: 'pA', valorPago: '1024.00', cadastroAlterado: false },
      { ...comum, tituloId: 't1', parcelaId: 'pB', valorPago: '512.00', cadastroAlterado: false },
      { ...comum, tituloId: 't2', parcelaId: 'pC', valorPago: '285.00', cadastroAlterado: true },
    ]);
  });
});

/** 490000 em 10 × 49000, sem aprovação; regra a partir de 500000. */
const EM_DEZ = (id: string, mudancas: Readonly<Record<string, object>> = {}): TituloDaCena => ({
  id,
  parcelas: Array.from({ length: 10 }, (_, i) => {
    const daVez = `${id === 't1' ? 'p' : 'q'}${String(i + 1)}`;
    return { id: daVez, valor: 49_000n, ...mudancas[daVez] };
  }),
});
const REGRA = 500_000n;
const p = (n: number, multa: bigint): Pagamento => paga(`p${String(n)}`, 49_000n, { multa });

describe('limite de multa e juros no estado final do título', () => {
  const acima = (limite: string, informado: string, totais: readonly [string, string]): object => {
    const [excesso, totalComEncargos] = totais;
    return { codigo: 'encargos_exigem_aprovacao', limite, informado, excesso, totalComEncargos };
  };

  it('10: cada uma caberia sozinha; juntas alcançam a faixa e as duas saem recusadas', async () => {
    const cena = { titulos: [EM_DEZ('t1')], regra: REGRA };
    const daVez = acima('39.99', '60.00', ['20.01', '5020.00']);
    expect(await recusadosEmTodaOrdem(cena, [p(1, 6_000n), p(2, 6_000n)])).toEqual({
      p1: { tituloId: 't1', parcelaId: 'p1', ...daVez },
      p2: { tituloId: 't1', parcelaId: 'p2', ...daVez },
    });
    await passaEmTodaOrdem(cena, [p(1, 6_000n)], 55_000n);
  });

  it('11: um centavo antes da faixa passa; na faixa, recusa', async () => {
    const cena = { titulos: [EM_DEZ('t1')], regra: REGRA };
    await passaEmTodaOrdem(cena, [p(1, 6_000n), p(2, 3_999n)], 107_999n);
    expect(await recusadosEmTodaOrdem(cena, [p(1, 6_000n), p(2, 4_000n)])).toMatchObject({
      p1: acima('59.99', '60.00', ['0.01', '5000.00']),
      p2: acima('39.99', '40.00', ['0.01', '5000.00']),
    });
  });

  it('12: soma o que as outras já têm no livro, fora do pedido ou sem encargo nele', async () => {
    const titulos = [EM_DEZ('t1', { p1: { multaPaga: 5_000n, liquidada: true } })];
    const daVez = acima('19.99', '30.00', ['10.01', '5010.00']);
    expect(await recusadosEmTodaOrdem({ titulos, regra: REGRA }, [p(2, 3_000n), p(3, 3_000n)])).toMatchObject(
      {
        p2: daVez,
        p3: daVez,
      },
    );
    const emParte = { titulos: [EM_DEZ('t1', { p1: { multaPaga: 5_000n, baixado: 1n } })], regra: REGRA };
    const recusados = await recusadosEmTodaOrdem(emParte, [paga('p1', 48_999n), p(2, 5_000n)]);
    expect(recusados).toMatchObject({ p2: acima('49.99', '50.00', ['0.01', '5000.00']) });
    expect(Object.keys(recusados)).toEqual(['p2']);
  });

  it('13: títulos diferentes não se somam, com as regras travadas uma vez para os dois', async () => {
    const cena = { titulos: [EM_DEZ('t1'), EM_DEZ('t2')], regra: REGRA };
    const pagamentos = [p(1, 6_000n), paga('q1', 49_000n, { titulo: 't2', multa: 6_000n })];
    await passaEmTodaOrdem(cena, pagamentos, 110_000n);
    const { baixar, passos } = montarNucleo(cena);
    await baixar(pagamentos);
    expect(passos.slice(2, 7)).toEqual(['conta', 'regras de 2', 'baixas', 'tetos', 'vínculo']);
  });

  it('14: a coberta pelo teto não ocupa a faixa das outras', async () => {
    const cena = { titulos: [EM_DEZ('t1', { p1: { teto: 20_000n } })], regra: REGRA };
    await passaEmTodaOrdem(cena, [p(1, 20_000n), p(2, 9_999n)], 127_999n);
  });

  it('15: a que passa do teto conta inteira para a outra', async () => {
    const cena = { titulos: [EM_DEZ('t1', { p1: { teto: 20_000n } })], regra: REGRA };
    expect(await recusadosEmTodaOrdem(cena, [p(1, 20_001n), p(2, 1_000n)])).toMatchObject({
      p1: acima('200.00', '200.01', ['0.01', '5110.01']),
      p2: acima('0.00', '10.00', ['10.00', '5110.01']),
    });
  });

  const DUAS = (valor: bigint, aprovado: boolean): TituloDaCena => ({
    id: 't1',
    aprovado,
    parcelas: [
      { id: 'p1', valor },
      { id: 'p2', valor },
    ],
  });

  it('16: aprovado, cada parcela com a própria tolerância; a folga de uma não serve à outra', async () => {
    const cena = { titulos: [DUAS(100_000n, true)], regra: REGRA };
    const [p1, p2] = [paga('p1', 100_000n, { multa: 2_000n }), paga('p2', 100_000n, { multa: 2_000n })];
    await passaEmTodaOrdem(cena, [p1, p2], 204_000n);
    const comExcesso = [{ ...p1, multa: 2_001n }, paga('p2', 100_000n)];
    expect(await recusadosEmTodaOrdem(cena, comExcesso)).toEqual({
      p1: {
        tituloId: 't1',
        parcelaId: 'p1',
        codigo: 'baixa_acima_do_aprovado',
        limite: '20.00',
        informado: '20.01',
        excesso: '0.01',
      },
    });
  });

  it('17: já na faixa sem aprovação vale a tolerância, e só a que passou é recusada', async () => {
    const cena = { titulos: [DUAS(300_000n, false)], regra: REGRA };
    const [p1, p2] = [paga('p1', 300_000n, { multa: 5_000n }), paga('p2', 300_000n, { multa: 5_000n })];
    await passaEmTodaOrdem(cena, [p1, p2], 610_000n);
    const recusados = await recusadosEmTodaOrdem(cena, [{ ...p1, multa: 5_001n }, p2]);
    expect(recusados).toMatchObject({ p1: acima('50.00', '50.01', ['0.01', '6100.01']) });
    expect(Object.keys(recusados)).toEqual(['p1']);
  });

  it('três parcelas em seis ordens, e aprovado com não aprovado no mesmo pedido', async () => {
    const aprovado = { id: 't2', aprovado: true, parcelas: [{ id: 'q1', valor: 100_000n }] };
    const cena = { titulos: [EM_DEZ('t1'), aprovado], regra: REGRA };
    const doOutro = (multa: bigint): Pagamento => paga('q1', 100_000n, { titulo: 't2', multa });
    await passaEmTodaOrdem(cena, [p(1, 5_000n), p(2, 4_999n), doOutro(2_000n)], 209_999n);
    expect(await recusadosEmTodaOrdem(cena, [p(1, 5_000n), p(2, 5_000n), doOutro(2_001n)])).toMatchObject({
      p1: { codigo: 'encargos_exigem_aprovacao', limite: '49.99' },
      p2: { codigo: 'encargos_exigem_aprovacao', limite: '49.99' },
      q1: { codigo: 'baixa_acima_do_aprovado', limite: '20.00' },
    });
  });

  it('D80 d: a receber, sem limite e sem ler regra, baixa ou teto', async () => {
    const { baixar, passos } = montarNucleo({
      titulos: [{ ...EM_DEZ('t1'), tipo: 'receber' }],
      regra: REGRA,
    });
    await baixar([p(1, 600_000n), p(2, 600_000n)]);
    expect(passos.slice(0, 4)).toEqual(['títulos', 'parcelas de t1', 'conta', 'vínculo']);
  });
});

describe('recusas da primeira etapa', () => {
  const umDe = (id: string, mudancas: Partial<TituloDaCena> = {}): TituloDaCena => ({
    id,
    parcelas: [{ id: `p de ${id}`, valor: 30_000n }],
    ...mudancas,
  });
  const integral = (titulo: string, versao = 1): Pagamento =>
    paga(`p de ${titulo}`, 30_000n, { titulo, versao });

  it('18: um título aguardando aprovação recusa tudo', async () => {
    const cena = { titulos: [umDe('t1'), umDe('t2', { status: 'aguardando_aprovacao' })] };
    const { baixar, lancamentos } = montarNucleo(cena);
    const erro = await recusaDe(baixar([integral('t1'), integral('t2')]));
    expect([erro?.status, erro?.codigo]).toEqual([422, 'lote_recusado']);
    expect(recusadosEm(erro)).toEqual([
      { tituloId: 't2', codigo: 'aprovacao_pendente', status: 'aguardando_aprovacao' },
    ]);
    expect(lancamentos).toEqual([]);
  });

  it('D82 e: todas juntas, na ordem do corpo; só trava parcela de título aceito', async () => {
    const { baixar, passos } = montarNucleo({
      titulos: [
        umDe('t1', { versao: 7 }),
        umDe('t3', { status: 'liquidado' }),
        umDe('t4', { parcelas: [{ id: 'p de t4', valor: 30_000n, liquidada: true }] }),
        umDe('t5'),
      ],
    });
    const pagamentos = [
      integral('t4'),
      integral('ausente'),
      integral('t5'),
      integral('t1'),
      { ...integral('t5'), parcela: 'p de t4' },
      integral('t3'),
    ];
    expect(recusadosEm(await recusaDe(baixar(pagamentos)))).toEqual([
      { tituloId: 't4', parcelaId: 'p de t4', codigo: 'parcela_liquidada' },
      { tituloId: 'ausente', codigo: 'nao_encontrado', recurso: 'Título' },
      { tituloId: 't5', parcelaId: 'p de t4', codigo: 'nao_encontrado', recurso: 'Parcela' },
      { tituloId: 't1', codigo: 'estado_alterado', versao: 7 },
      { tituloId: 't3', codigo: 'transicao_invalida', maquina: 'titulo', acao: 'liquidar', de: 'liquidado' },
    ]);
    expect(passos).toEqual(['títulos', 'parcelas de t4 t5']);
  });

  it('nenhum título aceito: nem trava as parcelas', async () => {
    const { baixar, passos } = montarNucleo({ titulos: [] });
    expect(recusadosEm(await recusaDe(baixar([integral('t1'), integral('t2')])))).toHaveLength(2);
    expect(passos).toEqual(['títulos']);
  });

  it.each<[string, Partial<TituloDaCena>]>([
    ['baixa_multipla_pessoas_diferentes', { pessoaId: 'outra' }],
    ['baixa_multipla_tipos_diferentes', { tipo: 'receber', pessoaId: 'outra' }],
  ])('19: %s, direta e com só os títulos travados', async (codigo, outro) => {
    const { baixar, passos } = montarNucleo({ titulos: [umDe('t1'), umDe('t2', outro)] });
    const erro = await recusaDe(baixar([integral('t1', 9), integral('t2')]));
    expect([erro?.status, erro?.codigo]).toEqual([422, codigo]);
    expect(passos).toEqual(['títulos']);
  });

  it('data futura é do pedido: sai direta, uma vez, antes das recusas dos itens', async () => {
    const { baixar } = montarNucleo({ titulos: [umDe('t1'), umDe('t2')] });
    const amanha = { dataEfetiva: dia('2027-03-11') };
    const erro = await recusaDe(baixar([integral('t1', 9), integral('t2')], amanha));
    expect(erro?.codigo).toBe('data_efetiva_futura');
  });
});
