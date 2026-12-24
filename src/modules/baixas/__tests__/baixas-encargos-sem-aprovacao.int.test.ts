// S6.4c1 · D75 pela rota: casos 1, 2, 3 e 8 do parecer, com uma regra a partir de R$ 5.000,00.
import { afterAll, describe, expect, it } from 'vitest';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { inserirRegra, porPapel } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { assinar, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  depoisDe,
  novoTitulo,
  pagarOk,
  recusada,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const PARCELAS_DO_CASO_3 = 12;

const reais = (centavos: bigint): string => Dinheiro.deCentavos(centavos).paraDecimal();
const corpoDe = (principal: bigint, encargos: bigint): object => ({
  valorPago: reais(principal + encargos),
  multa: reais(encargos),
});

/** Empresa com o módulo de aprovações e a R1. */
async function cenaComRegra(): Promise<CenaDePagamento> {
  const cena = await cenaDePagamento();
  await assinar({ organizacaoId: cena.empresa }, { modulos: ['aprovacoes'] });
  const niveis = [porPapel(1, 1, 'admin_empresa')];
  await inserirRegra({ organizacaoId: cena.empresa, valorMinimo: '5000.00', niveis });
  return cena;
}

/** Título que não passou por aprovação, em parcelas iguais, sem multa nem juros previstos. */
async function semAprovacao(cena: CenaDePagamento, valor: bigint, quantas = 1): Promise<TituloDaCena> {
  const parcela = { valor: reais(valor), vencimento: '2026-12-01' };
  const parcelas = Array.from({ length: quantas }, () => parcela);
  return novoTitulo(cena, { total: reais(valor * BigInt(quantas)), parcelas, aprovado: false });
}

interface Valores {
  readonly limite: bigint;
  readonly informado: bigint;
  readonly total: bigint;
}

const recusaDe = ({ limite, informado, total }: Valores): object => ({
  status: 422,
  codigo: 'encargos_exigem_aprovacao',
  detalhes: {
    limite: reais(limite),
    informado: reais(informado),
    excesso: reais(informado - limite),
    totalComEncargos: reais(total),
  },
});

describe('D75: multa e juros que levam à faixa de aprovação', () => {
  it('casos 1 e 2: título de R$ 100,00 para um centavo antes da faixa', async () => {
    const cena = await cenaComRegra();
    const titulo = await semAprovacao(cena, 10_000n);
    const recusar = async (encargos: bigint): Promise<unknown> =>
      recusada(cena, { titulo, corpo: corpoDe(10_000n, encargos) });
    expect(await recusar(5_000_000n)).toEqual(
      recusaDe({ limite: 489_999n, informado: 5_000_000n, total: 5_010_000n }),
    );
    expect(await recusar(490_001n)).toEqual(
      recusaDe({ limite: 489_999n, informado: 490_001n, total: 500_001n }),
    );
    expect(await recusar(490_000n)).toEqual(
      recusaDe({ limite: 489_999n, informado: 490_000n, total: 500_000n }),
    );
    const { titulo: pago } = await pagarOk(cena, titulo, corpoDe(10_000n, 489_999n));
    expect(pago.status).toBe('liquidado');
  });

  it('caso 3: a multa das outras parcelas conta', async () => {
    const cena = await cenaComRegra();
    const titulo = await semAprovacao(cena, 10_000n, PARCELAS_DO_CASO_3);
    const depois = depoisDe(titulo, await pagarOk(cena, titulo, corpoDe(10_000n, 200_000n)));
    const segunda = (encargos: bigint): object => ({
      ...corpoDe(10_000n, encargos),
      parcelaId: titulo.parcelas[1],
    });
    expect(await recusada(cena, { titulo: depois, corpo: segunda(180_001n) })).toEqual(
      recusaDe({ limite: 179_999n, informado: 180_001n, total: 500_001n }),
    );
    expect(await recusada(cena, { titulo: depois, corpo: segunda(180_000n) })).toEqual(
      recusaDe({ limite: 179_999n, informado: 180_000n, total: 500_000n }),
    );
    await pagarOk(cena, depois, segunda(179_999n));
  });

  it('caso 8: o título já na faixa segue a tolerância da D69', async () => {
    const cena = await cenaComRegra();
    for (const encargos of [0n, 4_999n, 5_000n]) {
      await pagarOk(cena, await semAprovacao(cena, 600_000n), corpoDe(600_000n, encargos));
    }
    const titulo = await semAprovacao(cena, 600_000n);
    for (const informado of [5_001n, 5_000_000n]) {
      const recusa = await recusada(cena, { titulo, corpo: corpoDe(600_000n, informado) });
      expect(recusa).toEqual(recusaDe({ limite: 5_000n, informado, total: 600_000n + informado }));
    }
  });
});
