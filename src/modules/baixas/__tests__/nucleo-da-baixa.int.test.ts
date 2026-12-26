// S6.6b · o núcleo com várias parcelas no Postgres real, sem rota (S6.6c): os cenários do finance-analyst com
// as datas três meses antes, para caberem no passado. O número do cenário está em cada teste.
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools, inserirPessoa } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Pagamento, recusadosEm, recusaDe } from './apoio-do-nucleo.js';
import { alocacoesDe, loteNaCena, pagando, parcelaDe } from './apoio-do-lote.js';
import { comTeto, novaSala, semAprovacao } from './apoio-do-teto.js';
import {
  cenaDePagamento,
  classificacoesDe,
  gravadoNa,
  movimentacoesNa,
  novaConta,
  novoTitulo,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** `[status, versão]` de cada título, na ordem dada. */
async function situacaoDos(ids: readonly string[]): Promise<unknown[]> {
  const { rows } = await dono.query<{ status: string; versao: number }>(
    'select status, versao from titulos where id = any($1::uuid[]) order by array_position($1::uuid[], id)',
    [[...ids]],
  );
  return rows.map(({ status, versao }) => [status, versao]);
}

async function auditadasEm(movimentacaoId: string): Promise<unknown[]> {
  const { rows } = await dono.query<{ depois: Record<string, unknown> }>(
    `select depois from auditoria_logs where entidade_id = $1 and entidade_tipo = 'baixa' order by id`,
    [movimentacaoId],
  );
  return rows.map(({ depois }) => depois);
}

const EM_DIA = { vencimento: '2026-12-10' };
const cena = async (): ReturnType<typeof cenaDePagamento> => cenaDePagamento({}, app);

describe('várias parcelas numa movimentação', () => {
  it('1, 9 e 22: três de dois títulos com a conta curta; repetir a chave não paga de novo', async () => {
    const sala = await cena();
    const contaId = await novaConta(sala.empresa, '1000.00');
    const t1 = await novoTitulo(sala, {
      total: '1500.00',
      parcelas: [
        { valor: '1000.00', ...EM_DIA },
        { valor: '500.00', ...EM_DIA },
      ],
      aprovado: false,
    });
    const t2 = await novoTitulo(sala, {
      total: '333.33',
      parcelas: [{ valor: '333.33', ...EM_DIA }],
      aprovado: false,
    });
    const itens = [pagando(t1, 0, [100_000n]), pagando(t2, 0, [33_333n]), pagando(t1, 1, [50_000n])];
    const pedido = { contaId, chave: 'lote-0001' };
    const { movimentacao } = await loteNaCena(sala, itens, pedido);
    expect(await saldoDe(contaId)).toBe('-833.33');
    expect(await situacaoDos([t1.tituloId, t2.tituloId])).toEqual([
      ['liquidado', 2],
      ['liquidado', 2],
    ]);
    expect(await classificacoesDe(movimentacao.id)).toEqual({});
    expect(await alocacoesDe(movimentacao.id)).toEqual({
      [parcelaDe(t1, 0)]: '1000.00 0.00 0.00 0.00',
      [parcelaDe(t1, 1)]: '500.00 0.00 0.00 0.00',
      [parcelaDe(t2, 0)]: '333.33 0.00 0.00 0.00',
    });
    const depois = await gravadoNa(sala);
    const repetida = await loteNaCena(sala, itens.toReversed(), pedido);
    expect(repetida.movimentacao.id).toBe(movimentacao.id);
    expect(repetida.movimentacao.alocacoes.map(({ parcelaId }) => parcelaId)).toEqual([
      parcelaDe(t1, 1),
      parcelaDe(t1, 0),
      parcelaDe(t2, 0),
    ]);
    const outroValor = [pagando(t1, 0, [100_000n]), pagando(t1, 1, [49_999n]), pagando(t2, 0, [33_333n])];
    const daOutraUrl = [
      pagando(t1, 0, [100_000n]),
      pagando(t1, 1, [50_000n]),
      {
        ...pagando(t2, 0, [33_333n]),
        titulo: t1.tituloId,
      },
    ];
    for (const outro of [outroValor, daOutraUrl]) {
      expect((await recusaDe(loteNaCena(sala, outro, pedido)))?.codigo).toBe('idempotencia_conflito');
    }
    expect(await gravadoNa(sala)).toEqual(depois);
  });

  it.each([
    [
      '2: a pagar',
      'pagar',
      '8179.00',
      { juros_pagos: '6.00', multa_paga: '30.00', desconto_obtido: '15.00' },
    ],
    [
      '3: a receber',
      'receber',
      '11821.00',
      { juros_recebidos: '6.00', multa_recebida: '30.00', desconto_concedido: '15.00' },
    ],
  ] as const)('%s, uma linha por componente e a auditoria por parcela', async (...caso) => {
    const [, tipo, saldo, linhas] = caso;
    const sala = await cena();
    const comEncargos = { vencimento: '2026-11-27', multaPct: '2', jurosMesPct: '1' };
    const t1 = await novoTitulo(sala, {
      tipo,
      total: '1500.00',
      parcelas: [
        { valor: '1000.00', ...comEncargos },
        { valor: '500.00', ...comEncargos },
      ],
      aprovado: tipo === 'pagar',
    });
    const t2 = await novoTitulo(sala, {
      tipo,
      total: '300.00',
      parcelas: [{ valor: '300.00', vencimento: '2026-12-20' }],
      aprovado: false,
    });
    const { movimentacao } = await loteNaCena(sala, [
      pagando(t1, 0, [100_000n, { multa: 2_000n, juros: 400n }]),
      pagando(t1, 1, [50_000n, { multa: 1_000n, juros: 200n }]),
      pagando(t2, 0, [30_000n, { desconto: 1_500n }]),
    ]);
    expect(await saldoDe(sala.contaId)).toBe(saldo);
    expect(await classificacoesDe(movimentacao.id)).toEqual(linhas);
    expect(await alocacoesDe(movimentacao.id)).toEqual({
      [parcelaDe(t1, 0)]: '1000.00 20.00 4.00 0.00',
      [parcelaDe(t1, 1)]: '500.00 10.00 2.00 0.00',
      [parcelaDe(t2, 0)]: '300.00 0.00 0.00 15.00',
    });
    const comum = { valorDaMovimentacao: '1821.00', quantidadeDeParcelas: 3 };
    const sugeridos = { multa: '20.00', juros: '4.00', desconto: '0.00' };
    expect(await auditadasEm(movimentacao.id)).toMatchObject([
      { ...comum, tituloId: t1.tituloId, parcelaId: parcelaDe(t1, 0), encargosSugeridos: sugeridos },
      { ...comum, tituloId: t1.tituloId, parcelaId: parcelaDe(t1, 1), valorPago: '512.00' },
      { ...comum, tituloId: t2.tituloId, parcelaId: parcelaDe(t2, 0), valorPago: '285.00' },
    ]);
  });

  it('5: 10000 = 3333 + 3333 + 3334 liquida o título, com a versão uma vez acima', async () => {
    const sala = await cena();
    const parcelas = ['33.33', '33.33', '33.34'].map((valor) => ({ valor, ...EM_DIA }));
    const titulo = await novoTitulo(sala, { total: '100.00', parcelas, aprovado: false });
    const itens = [3_333n, 3_333n, 3_334n].map((valor, i) => pagando(titulo, i, [valor]));
    await loteNaCena(sala, itens.toReversed());
    expect(await saldoDe(sala.contaId)).toBe('9900.00');
    expect(await situacaoDos([titulo.tituloId])).toEqual([['liquidado', 2]]);
  });
});

describe('recusas: nada grava', () => {
  it('10, 11 e 14: o limite em conjunto com a regra e o teto gravados', async () => {
    const sala = await novaSala(app);
    const titulo = await semAprovacao(
      sala,
      Array.from({ length: 10 }, () => 49_000n),
    );
    const comMulta = (indice: number, multa: bigint): Pagamento =>
      pagando(titulo, indice, [49_000n, { multa }]);
    const antes = await gravadoNa(sala);
    const recusa = await recusaDe(loteNaCena(sala, [comMulta(1, 6_000n), comMulta(0, 6_000n)]));
    const daVez = { limite: '39.99', informado: '60.00', excesso: '20.01', totalComEncargos: '5020.00' };
    expect(recusadosEm(recusa)).toEqual(
      [1, 0].map((indice) => ({
        tituloId: titulo.tituloId,
        parcelaId: parcelaDe(titulo, indice),
        codigo: 'encargos_exigem_aprovacao',
        ...daVez,
      })),
    );
    expect(await gravadoNa(sala)).toEqual(antes);
    await comTeto(sala, titulo, { teto: 20_000n });
    await loteNaCena(sala, [comMulta(1, 9_999n), comMulta(0, 20_000n)]);
    expect(await saldoDe(sala.contaId)).toBe('8720.01');
  });

  it('23 e outra empresa: a versão velha e o título alheio saem juntos, e nada é pago', async () => {
    const [sala, alheia] = [await cena(), await cena()];
    const [t1, t2, deFora] = [await novoTitulo(sala), await novoTitulo(sala), await novoTitulo(alheia)];
    const antes = [await gravadoNa(sala), await gravadoNa(alheia)];
    const itens = [
      pagando(t1, 0, [100_000n]),
      pagando({ ...t2, versao: 1 }, 0, [100_000n]),
      pagando(deFora, 0, [100_000n]),
    ];
    expect(recusadosEm(await recusaDe(loteNaCena(sala, itens)))).toEqual([
      { tituloId: t2.tituloId, codigo: 'estado_alterado', versao: 2 },
      { tituloId: deFora.tituloId, codigo: 'nao_encontrado', recurso: 'Título' },
    ]);
    expect([await gravadoNa(sala), await gravadoNa(alheia)]).toEqual(antes);
  });

  it('19: pessoas ou tipos diferentes, lidos dos títulos travados', async () => {
    const sala = await cena();
    const pessoaId = await inserirPessoa({ organizacaoId: sala.empresa, ehFornecedor: true });
    const t1 = await novoTitulo(sala);
    const deOutra = await novoTitulo({ ...sala, pessoaId });
    const aReceber = await novoTitulo(sala, { tipo: 'receber', aprovado: false });
    const codigos = [];
    for (const outro of [deOutra, aReceber]) {
      const lote = loteNaCena(sala, [pagando(t1, 0, [100_000n]), pagando(outro, 0, [100_000n])]);
      codigos.push((await recusaDe(lote))?.codigo);
    }
    expect(codigos).toEqual(['baixa_multipla_pessoas_diferentes', 'baixa_multipla_tipos_diferentes']);
    expect(await movimentacoesNa(sala.empresa)).toBe(0);
  });
});
