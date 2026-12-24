// S6.4b · D69 pela rota: L1 a L6 do finance-analyst, no centavo (1 a menos, igual, 1 a mais).
import { afterAll, describe, expect, it } from 'vitest';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  depoisDe,
  novoTitulo,
  type OpcoesDoTitulo,
  pagarOk,
  recusada,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const reais = (centavos: bigint): string => Dinheiro.deCentavos(centavos).paraDecimal();

/** Principal mais encargos, todos como juros. */
const corpoDe = (dataEfetiva: string, principal: bigint, encargos: bigint): object => ({
  dataEfetiva,
  valorPago: reais(principal + encargos),
  juros: reais(encargos),
});

const SEM_ENCARGOS: OpcoesDoTitulo = {
  total: '10000.00',
  parcelas: [{ valor: '10000.00', vencimento: '2026-12-01' }],
};

const recusaDe = (limite: bigint, informado: bigint): object => ({
  status: 422,
  codigo: 'baixa_acima_do_aprovado',
  detalhes: { limite: reais(limite), informado: reais(informado), excesso: reais(informado - limite) },
});

describe('D69: multa e juros até o limite aprovado', () => {
  it.each<{
    readonly caso: string;
    readonly data: string;
    readonly principal: bigint;
    readonly limite: bigint;
    readonly titulo?: OpcoesDoTitulo;
  }>([
    { caso: 'L1: atraso de 10 dias', data: '2026-12-11', principal: 100_000n, limite: 4333n },
    { caso: 'L2: em dia', data: '2026-12-01', principal: 100_000n, limite: 2000n },
    {
      caso: 'L3: teto de R$ 50,00',
      data: '2026-12-01',
      principal: 1_000_000n,
      limite: 5000n,
      titulo: SEM_ENCARGOS,
    },
    { caso: 'L4: parcial', data: '2026-12-11', principal: 40_000n, limite: 1733n },
  ])('$caso', async ({ data, principal, limite, titulo }) => {
    const cena = await cenaDePagamento();
    const comEncargos = (encargos: bigint): object => corpoDe(data, principal, encargos);
    await pagarOk(cena, await novoTitulo(cena, titulo), comEncargos(limite - 1n));
    await pagarOk(cena, await novoTitulo(cena, titulo), comEncargos(limite));
    const alvo = { titulo: await novoTitulo(cena, titulo), corpo: comEncargos(limite + 1n) };
    expect(await recusada(cena, alvo)).toEqual(recusaDe(limite, limite + 1n));
  });

  it('L5: o limite vale para a soma das baixas da parcela', async () => {
    const cena = await cenaDePagamento();
    const comEntrada = async (daCena: CenaDePagamento): Promise<TituloDaCena> => {
      const titulo = await novoTitulo(daCena);
      return depoisDe(titulo, await pagarOk(daCena, titulo, corpoDe('2026-12-11', 40_000n, 1733n)));
    };
    const resto = (encargos: bigint): object => corpoDe('2026-12-21', 60_000n, encargos);
    await pagarOk(cena, await comEntrada(cena), resto(2799n));
    await pagarOk(cena, await comEntrada(cena), resto(2800n));
    const alvo = { titulo: await comEntrada(cena), corpo: resto(2801n) };
    expect(await recusada(cena, alvo)).toEqual(recusaDe(4533n, 4534n));
  });

  it('L6: o desconto não compensa encargo', async () => {
    const cena = await cenaDePagamento();
    const corpo = { valorPago: '1000.00', juros: '30.00', desconto: '30.00' };
    expect(await recusada(cena, { titulo: await novoTitulo(cena), corpo })).toEqual(recusaDe(2000n, 3000n));
  });

  it('D75: na empresa sem regra de aprovação, o título que nasceu aberto não tem limite', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena, { aprovado: false });
    const { titulo: depois } = await pagarOk(cena, titulo, corpoDe('2026-12-01', 100_000n, 50_000n));
    expect(depois.status).toBe('liquidado');
  });
});
