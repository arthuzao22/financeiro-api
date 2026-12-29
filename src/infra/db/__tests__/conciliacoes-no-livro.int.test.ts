// S7.2b · migration 09b conciliacoes, contra o livro e as importações (QA; RN-04, D83 k, D84, D97): o estorno de
// cada tipo de movimentação conciliada, a transferência com as pernas em contas diferentes e a importação com
// uma só linha conciliada entre várias.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from './cenario-de-cadastros.js';
import { desfazendo, extratoDe, naSessao, statusDe } from './cenario-de-extratos.js';
import {
  conciliando,
  conciliar,
  criarEmpresaDeConciliacoes,
  desfazendoConciliacao,
  type EmpresaDeConciliacoes,
  estornando,
  importarValores,
  inserirConciliacao,
  inserirItens,
  linhaDe,
  movimentacaoDe,
  parConciliado,
  situacaoDe,
} from './cenario-de-conciliacoes.js';
import {
  classificado,
  estornoDe,
  lancar,
  novaParcela,
  type NovoLancamento,
  recusaCom,
  saldoDe,
  transferencia,
} from './cenario-do-livro.js';

const NAO_ESTORNA = recusaCom(
  '42501',
  'movimentacoes: movimentação conciliada não se estorna; desfaça a conciliação antes',
);
const NAO_ANULA = recusaCom(
  '42501',
  'extrato_linhas: linha conciliada não se anula; desfaça a conciliação antes',
);

let e: EmpresaDeConciliacoes;
beforeEach(async () => {
  e = await criarEmpresaDeConciliacoes();
});
afterAll(async () => {
  await encerrarPools();
});

async function estornosDe(...originais: readonly NovoLancamento[]): Promise<number> {
  const { rows } = await dono.query<{ n: number }>(
    `select count(*)::int as n from movimentacoes where estorno_de_id = any($1::uuid[])`,
    [originais.map(({ id }) => id)],
  );
  return rows[0]?.n ?? -1;
}

async function baixadoDe(...parcelas: readonly string[]): Promise<string[]> {
  const { rows } = await dono.query<{ v: string }>(
    `select valor_baixado::text as v from parcelas where id = any($1::uuid[]) order by array_position($1, id)`,
    [parcelas],
  );
  return rows.map(({ v }) => v);
}

const comSinal = ({ sentido, valor = '10.00' }: NovoLancamento): string =>
  sentido === 'entrada' ? valor : `-${valor}`;

/** Lança e concilia cada movimentação com uma linha própria, na conta dela. */
async function conciliarCada(...lancamentos: readonly NovoLancamento[]): Promise<string[]> {
  const conciliacoes: string[] = [];
  for (const m of lancamentos) {
    const daConta = { ...e, contaId: m.contaId ?? e.contaId };
    const linhas = [await linhaDe(e, comSinal(m), daConta.contaId)];
    conciliacoes.push(await conciliar(daConta, { linhas, movimentacoes: [m.id ?? ''] }));
  }
  return conciliacoes;
}

const pagamento = (valor: string, alocacoes: NovoLancamento['alocacoes'] = []): NovoLancamento => ({
  id: randomUUID(),
  tipo: 'pagamento',
  sentido: 'saida',
  valor,
  alocacoes,
});

describe('D83 k: estorno de baixa conciliada', () => {
  it('uma movimentação que pagou duas parcelas: recusado inteiro; desconciliada, devolve as duas', async () => {
    const parcelas = [await novaParcela(e, 'pagar'), await novaParcela(e, 'pagar')];
    const [primeira = '', segunda = ''] = parcelas;
    const baixa = pagamento('30.01', [
      { parcelaId: primeira, principal: '10.00' },
      { parcelaId: segunda, principal: '20.01' },
    ]);
    await lancar(e, baixa);
    const [conciliacao = ''] = await conciliarCada(baixa);
    await expect(lancar(e, estornoDe(baixa))).rejects.toMatchObject(NAO_ESTORNA);
    expect(await baixadoDe(...parcelas)).toEqual(['10.00', '20.01']);
    expect([await estornosDe(baixa), await saldoDe(e.contaId)]).toEqual([0, '-30.01']);

    await naSessao(e, desfazendoConciliacao(e, conciliacao));
    await lancar(e, estornoDe(baixa));
    expect(await baixadoDe(...parcelas)).toEqual(['0.00', '0.00']);
    expect([await estornosDe(baixa), await saldoDe(e.contaId)]).toEqual([1, '0.00']);
  });

  it('duas baixas pagas por uma linha só: nenhuma se estorna, nem as duas juntas', async () => {
    const parcelaId = await novaParcela(e, 'pagar');
    const baixas = [
      pagamento('10.00', [{ parcelaId, principal: '10.00' }]),
      pagamento('5.00', [{ parcelaId, principal: '5.00' }]),
    ];
    const movimentacoes = await lancar(e, ...baixas);
    await conciliar(e, { linhas: [await linhaDe(e, '-15.00')], movimentacoes });
    for (const baixa of baixas) await expect(lancar(e, estornoDe(baixa))).rejects.toMatchObject(NAO_ESTORNA);
    const juntas = lancar(e, ...baixas.map((baixa) => estornoDe(baixa)));
    await expect(juntas).rejects.toMatchObject(NAO_ESTORNA);
    expect([await estornosDe(...baixas), ...(await baixadoDe(parcelaId))]).toEqual([0, '15.00']);
  });

  it('estornos num comando só, com a conciliada por último: nenhum fica', async () => {
    const livre = classificado({ id: randomUUID(), valor: '1.00' });
    const presa = classificado({ id: randomUUID(), valor: '2.00' });
    await lancar(e, livre, presa);
    await conciliarCada(presa);
    const estornando = lancar(e, estornoDe(livre), estornoDe(presa));
    await expect(estornando).rejects.toMatchObject(NAO_ESTORNA);
    expect([await estornosDe(livre, presa), await saldoDe(e.contaId)]).toEqual([0, '-3.00']);
    await lancar(e, estornoDe(livre));
    expect(await estornosDe(livre, presa)).toBe(1);
  });

  it('recebimento conciliado', async () => {
    const parcelaId = await novaParcela(e, 'receber');
    const baixa: NovoLancamento = {
      ...pagamento('40.00', [{ parcelaId, principal: '40.00' }]),
      tipo: 'recebimento',
      sentido: 'entrada',
    };
    await lancar(e, baixa);
    await conciliarCada(baixa);
    await expect(lancar(e, estornoDe(baixa))).rejects.toMatchObject(NAO_ESTORNA);
    expect([await estornosDe(baixa), ...(await baixadoDe(parcelaId))]).toEqual([0, '40.00']);
  });
});

describe('D83 k, D84: estorno de avulsa conciliada', () => {
  it.each([
    ['tarifa', 'saida', '-7.77'],
    ['rendimento', 'entrada', '7.77'],
    ['ajuste_saldo', 'saida', '-7.77'],
    ['ajuste_saldo', 'entrada', '7.77'],
  ])('%s de %s', async (tipo, sentido, saldo) => {
    const avulsa = classificado({ id: randomUUID(), tipo, sentido, valor: '7.77' });
    await lancar(e, avulsa);
    const [conciliacao = ''] = await conciliarCada(avulsa);
    await expect(lancar(e, estornoDe(avulsa))).rejects.toMatchObject(NAO_ESTORNA);
    expect([await estornosDe(avulsa), await saldoDe(e.contaId)]).toEqual([0, saldo]);
    await naSessao(e, desfazendoConciliacao(e, conciliacao));
    await lancar(e, estornoDe(avulsa));
    expect([await estornosDe(avulsa), await saldoDe(e.contaId)]).toEqual([1, '0.00']);
  });

  it('na mesma transação: conciliar e estornar é recusado; estornar e conciliar a original passa', async () => {
    const valor = '-3.00';
    const id = await movimentacaoDe(e, valor);
    const lados = { linhas: [await linhaDe(e, valor)], movimentacoes: [id] };
    const conciliarAntes = naSessao(e, async (x) => {
      await conciliando(e, lados)(x);
      await estornando(e, id, valor)(x);
    });
    await expect(conciliarAntes).rejects.toMatchObject(NAO_ESTORNA);
    const conciliacao = await naSessao(e, async (x) => {
      await estornando(e, id, valor)(x);
      return conciliando(e, lados)(x);
    });
    expect(await situacaoDe(conciliacao)).toEqual({ status: 'ativa', itens: 2, ativos: 2 });
    expect(await estornosDe({ id })).toBe(1);
  });
});

/** A transferência gravada; os estornos das pernas, na ordem pedida. */
async function transferida(): Promise<[NovoLancamento, NovoLancamento]> {
  const pernas = transferencia({ ...e, aPagar: '', aReceber: '' }, '10.00');
  await lancar(e, ...pernas);
  return pernas;
}

async function estornarTransferencia(...pernas: readonly NovoLancamento[]): Promise<string[]> {
  const parId = randomUUID();
  return lancar(e, ...pernas.map((perna) => estornoDe(perna, { parId })));
}

const saldos = async (): Promise<string[]> => [await saldoDe(e.contaId), await saldoDe(e.outraContaId)];

describe('D83 k, D84 b: estorno de transferência', () => {
  it('cada perna conciliada na própria conta: só com as duas desconciliadas o estorno passa', async () => {
    const pernas = await transferida();
    const [daSaida = '', daEntrada = ''] = await conciliarCada(...pernas);
    await expect(estornarTransferencia(...pernas)).rejects.toMatchObject(NAO_ESTORNA);
    await naSessao(e, desfazendoConciliacao(e, daSaida));
    await expect(estornarTransferencia(...pernas)).rejects.toMatchObject(NAO_ESTORNA);
    expect([await estornosDe(...pernas), ...(await saldos())]).toEqual([0, '-10.00', '10.00']);
    await naSessao(e, desfazendoConciliacao(e, daEntrada));
    await estornarTransferencia(...pernas);
    expect([await estornosDe(...pernas), ...(await saldos())]).toEqual([2, '0.00', '0.00']);
  });

  it.each([
    ['saída', 0],
    ['entrada', 1],
  ])('só a perna de %s conciliada segura as duas, em qualquer ordem', async (_perna, qual) => {
    const pernas = await transferida();
    await conciliarCada(...pernas.slice(qual, qual + 1));
    await expect(estornarTransferencia(...pernas)).rejects.toMatchObject(NAO_ESTORNA);
    await expect(estornarTransferencia(...pernas.toReversed())).rejects.toMatchObject(NAO_ESTORNA);
    expect([await estornosDe(...pernas), ...(await saldos())]).toEqual([0, '-10.00', '10.00']);
  });

  it('as pernas não cabem na mesma conciliação: são contas diferentes', async () => {
    const pernas = await transferida();
    const linhas = [await linhaDe(e, '-10.00'), await linhaDe(e, '10.00')];
    const juntas = conciliar(e, { linhas, movimentacoes: pernas.map(({ id = '' }) => id) });
    const constraint = 'conciliacao_itens_movimentacao_fk';
    await expect(juntas).rejects.toMatchObject({ code: '23503', constraint });
  });

  it('item declarando a conta de cada perna: também não', async () => {
    const [, entrada] = await transferida();
    const linhas = [await linhaDe(e, '10.00', e.outraContaId)];
    const itens = { linhas, movimentacoes: [entrada.id ?? ''], contaId: e.outraContaId };
    const gravando = naSessao(e, async (x) =>
      inserirItens(e, { ...itens, conciliacaoId: await inserirConciliacao(e, x) }, x),
    );
    const constraint = 'conciliacao_itens_conciliacao_fk';
    await expect(gravando).rejects.toMatchObject({ code: '23503', constraint });
  });
});

const CINCO = ['-1.00', '-2.00', '-3.00', '-4.00', '-5.00'];

async function anuladasDe(importacaoId: string): Promise<boolean[]> {
  return (await extratoDe(importacaoId)).map(({ anulada }) => anulada);
}

describe('D97: desfazer a importação', () => {
  it.each([0, 2, 4])('só a linha de índice %i conciliada, entre cinco: segura as cinco', async (qual) => {
    const { importacaoId, linhas } = await importarValores(e, CINCO);
    const movimentacoes = [await movimentacaoDe(e, CINCO[qual] ?? '')];
    const id = await conciliar(e, { linhas: linhas.slice(qual, qual + 1), movimentacoes });
    await expect(naSessao(e, desfazendo(e, importacaoId))).rejects.toMatchObject(NAO_ANULA);
    expect(await statusDe(importacaoId)).toBe('confirmada');
    expect(await anuladasDe(importacaoId)).toEqual(CINCO.map(() => false));
    expect(await situacaoDe(id)).toEqual({ status: 'ativa', itens: 2, ativos: 2 });
  });

  it('conciliação com linhas de duas importações segura as duas, e só elas', async () => {
    const uma = await importarValores(e, ['-1.00', '-9.00']);
    const duas = await importarValores(e, ['-2.00']);
    const solta = await importarValores(e, ['-3.00']);
    const linhas = [...uma.linhas.slice(0, 1), ...duas.linhas];
    await conciliar(e, { linhas, movimentacoes: [await movimentacaoDe(e, '-3.00')] });
    for (const { importacaoId } of [uma, duas]) {
      await expect(naSessao(e, desfazendo(e, importacaoId))).rejects.toMatchObject(NAO_ANULA);
      expect(await statusDe(importacaoId)).toBe('confirmada');
    }
    await naSessao(e, desfazendo(e, solta.importacaoId));
    expect(await anuladasDe(solta.importacaoId)).toEqual([true]);
  });

  it('desconciliar e desfazer a importação na mesma transação passa; na ordem inversa, não', async () => {
    const { id, importacaoId, linhas, movimentacaoId } = await parConciliado(e);
    const inversa = naSessao(e, async (x) => {
      await desfazendo(e, importacaoId)(x);
      await desfazendoConciliacao(e, id)(x);
    });
    await expect(inversa).rejects.toMatchObject(NAO_ANULA);
    expect(await situacaoDe(id)).toMatchObject({ status: 'ativa', ativos: 2 });
    await naSessao(e, async (x) => {
      await desfazendoConciliacao(e, id)(x);
      await desfazendo(e, importacaoId)(x);
    });
    expect(await situacaoDe(id)).toEqual({ status: 'desfeita', itens: 2, ativos: 0 });
    expect(await anuladasDe(importacaoId)).toEqual([true]);
    const denovo = conciliar(e, { linhas, movimentacoes: [movimentacaoId] });
    await expect(denovo).rejects.toMatchObject(
      recusaCom('42501', 'linha de extrato anulada não se concilia'),
    );
  });

  it('uma linha anulada entre linhas válidas recusa a conciliação inteira', async () => {
    const anulada = await importarValores(e, ['-1.00']);
    const valida = await importarValores(e, ['-2.00']);
    await naSessao(e, desfazendo(e, anulada.importacaoId));
    const lados = {
      linhas: [...valida.linhas, ...anulada.linhas],
      movimentacoes: [await movimentacaoDe(e, '-3.00')],
    };
    const recusa = recusaCom('42501', 'conciliacoes: linha de extrato anulada não se concilia');
    await expect(conciliar(e, lados)).rejects.toMatchObject(recusa);
  });
});
