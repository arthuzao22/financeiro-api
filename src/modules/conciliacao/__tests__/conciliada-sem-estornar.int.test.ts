// S7.9a (QA) · a movimentação em conciliação ativa deixa de oferecer `estornar` no livro e no título (D83 k), e
// o que a leitura oferece é o que o POST aceita. Tudo pela rota; dinheiro em centavos, com sinal.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { transferirOk } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { baixarOk, tituloLido } from '../../baixas/__tests__/apoio-da-baixa-multipla.js';
import { estornarOk, estornoRecusado, incoerenciasNa } from '../../baixas/__tests__/apoio-do-estorno.js';
import { pagando } from '../../baixas/__tests__/apoio-do-lote.js';
import { novoTitulo, pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import {
  type Linha,
  linhaDe,
  linhasDe,
  paginaDe,
} from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import { avulsa, conciliarOk, desfazerOk, linhas, recusada } from './apoio-da-conciliacao.js';
import {
  type Cena,
  decimal,
  emDezembro,
  noExtrato,
  novaCenaDeConciliacao,
  novaParcela,
} from './apoio-das-sugestoes.js';

const app = novaApp();
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

interface NoLivro {
  readonly conciliacaoId: string | null;
  readonly acoes: readonly string[];
}

const LIVRE: NoLivro = { conciliacaoId: null, acoes: ['estornar'] };
/** Livre, mas com a outra perna conciliada. */
const PRESA: NoLivro = { conciliacaoId: null, acoes: [] };
const em = (conciliacaoId: string): NoLivro => ({ conciliacaoId, acoes: [] });

const resumida = ({ conciliacaoId, acoesPermitidas }: Linha): NoLivro => ({
  conciliacaoId,
  acoes: acoesPermitidas,
});
const noLivro = async (id: string, de: Cena = cena): Promise<NoLivro> => resumida(await linhaDe(de, id));

interface NoTitulo {
  readonly id: string;
  readonly estornada: boolean;
  readonly conciliada: boolean;
  readonly acoes: readonly string[];
}

const noTitulo = async (tituloId: string, de: Cena = cena): Promise<NoTitulo[]> =>
  (await tituloLido(de, tituloId)).baixas.map(({ id, estornada, conciliada, acoesPermitidas }) => ({
    id,
    estornada,
    conciliada,
    acoes: acoesPermitidas,
  }));

const baixaLivre = (id: string): NoTitulo => ({
  id,
  estornada: false,
  conciliada: false,
  acoes: ['anexar_comprovante', 'estornar'],
});
const baixaConciliada = (id: string): NoTitulo => ({
  id,
  estornada: false,
  conciliada: true,
  acoes: ['anexar_comprovante'],
});

interface Baixada {
  readonly id: string;
  readonly tituloId: string;
}

/** Um título e a baixa dele inteiro, no dia 10, pela conta da cena. */
async function baixada(tipo: 'pagar' | 'receber', centavos: bigint, de: Cena = cena): Promise<Baixada> {
  const titulo = await novaParcela(de, { tipo, centavos, dia: 10 });
  const pago = { contaId: de.contaId, valorPago: decimal(centavos), dataEfetiva: emDezembro(10) };
  const { baixa } = await pagarOk(de, titulo, pago);
  return { id: baixa.id, tituloId: titulo.tituloId };
}

/** 422 `movimentacao_conciliada`, sem gravar; diz qual movimentação e em qual conciliação. */
async function estornoPreso(id: string, movimentacaoId: string, conciliacaoId: string): Promise<void> {
  expect(await estornoRecusado(cena, { id })).toMatchObject({
    status: 422,
    codigo: 'movimentacao_conciliada',
    detalhes: { movimentacaoId, conciliacaoId },
  });
}

describe('D83 k: a baixa conciliada', () => {
  it('some `estornar` no livro e no título; desfazer devolve nos dois, e o POST concorda', async () => {
    const { id, tituloId } = await baixada('pagar', 100_001n);
    expect(await noLivro(id)).toEqual(LIVRE);
    expect(await noTitulo(tituloId)).toEqual([baixaLivre(id)]);

    const { id: conciliacaoId } = await conciliarOk(cena, {
      linhas: await linhas(cena, -100_001n),
      movs: [id],
    });
    expect(await noLivro(id)).toEqual(em(conciliacaoId));
    expect(await noTitulo(tituloId)).toEqual([baixaConciliada(id)]);
    await estornoPreso(id, id, conciliacaoId);

    await desfazerOk(cena, conciliacaoId);
    expect(await noLivro(id)).toEqual(LIVRE);
    expect(await noTitulo(tituloId)).toEqual([baixaLivre(id)]);
    await estornarOk(cena, id);
    expect(await noLivro(id)).toEqual(PRESA);
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });

  it('só a conciliada muda: a outra baixa do mesmo título segue estornável', async () => {
    const parcela = { valor: '500.00', vencimento: emDezembro(10) };
    const titulo = await novoTitulo(cena, { parcelas: [parcela, parcela] });
    const pagar = async (indice: number, versao: number): Promise<{ id: string; versao: number }> => {
      const parcelaId = titulo.parcelas[indice];
      const corpo = { versao, parcelaId, valorPago: '500.00', dataEfetiva: emDezembro(10) };
      const { baixa, titulo: depois } = await pagarOk(cena, titulo, corpo);
      return { id: baixa.id, versao: depois.versao };
    };
    const uma = await pagar(0, titulo.versao);
    const outra = await pagar(1, uma.versao);
    const { id } = await conciliarOk(cena, { linhas: await linhas(cena, -50_000n), movs: [uma.id] });

    const lidas = await noTitulo(titulo.tituloId);
    expect(lidas).toHaveLength(2);
    expect(lidas).toEqual(expect.arrayContaining([baixaConciliada(uma.id), baixaLivre(outra.id)]));
    expect([await noLivro(uma.id), await noLivro(outra.id)]).toEqual([em(id), LIVRE]);
    await estornarOk(cena, outra.id);
  });

  it('D82: a que pagou dois títulos aparece conciliada nos dois', async () => {
    const titulos = [await novoTitulo(cena), await novoTitulo(cena)];
    const { baixa } = await baixarOk(
      cena,
      titulos.map((titulo) => pagando(titulo, 0, [30_000n])),
    );
    const lidos = async (): Promise<NoTitulo[][]> =>
      Promise.all(titulos.map(async ({ tituloId }) => noTitulo(tituloId)));
    expect(await lidos()).toEqual([[baixaLivre(baixa.id)], [baixaLivre(baixa.id)]]);

    const { id } = await conciliarOk(cena, { linhas: await linhas(cena, -60_000n), movs: [baixa.id] });
    expect(await lidos()).toEqual([[baixaConciliada(baixa.id)], [baixaConciliada(baixa.id)]]);
    expect(await noLivro(baixa.id)).toEqual(em(id));
    await estornoPreso(baixa.id, baixa.id, id);
  });
});

describe('D84 b: a transferência com uma perna conciliada', () => {
  interface Meia {
    readonly presa: { readonly id: string; readonly contaId: string };
    readonly livre: { readonly id: string; readonly contaId: string };
    readonly conciliacaoId: string;
  }

  async function conciliarSo(perna: 'saida' | 'entrada'): Promise<Meia> {
    const { saida, entrada } = await transferirOk(cena);
    const daSaida = { id: saida.id, contaId: cena.contaId };
    const daEntrada = { id: entrada.id, contaId: cena.outraContaId };
    const [presa, livre] = perna === 'saida' ? [daSaida, daEntrada] : [daEntrada, daSaida];
    const centavos = perna === 'saida' ? -150_000n : 150_000n;
    const doExtrato = await noExtrato(cena, [{ centavos, dia: 20 }], presa.contaId);
    const lados = { linhas: doExtrato, movs: [presa.id], contaId: presa.contaId };
    return { presa, livre, conciliacaoId: (await conciliarOk(cena, lados)).id };
  }

  const daConta = async (contaId: string): Promise<object[]> =>
    (await linhasDe(cena, { contaId })).map((linha) => ({ id: linha.id, ...resumida(linha) }));

  it.each(['saida', 'entrada'] as const)('só a %s: nenhuma das duas oferece `estornar`', async (perna) => {
    const { presa, livre, conciliacaoId } = await conciliarSo(perna);
    expect(await noLivro(presa.id)).toEqual(em(conciliacaoId));
    expect(await noLivro(livre.id)).toEqual(PRESA);
    expect(await daConta(livre.contaId)).toEqual([{ id: livre.id, ...PRESA }]);
    expect(await daConta(presa.contaId)).toEqual([{ id: presa.id, ...em(conciliacaoId) }]);
    await estornoPreso(livre.id, presa.id, conciliacaoId);
    await estornoPreso(presa.id, presa.id, conciliacaoId);

    await desfazerOk(cena, conciliacaoId);
    expect([await noLivro(presa.id), await noLivro(livre.id)]).toEqual([LIVRE, LIVRE]);
    await estornarOk(cena, livre.id);
  });

  it('com cada perna numa página, a livre continua sem `estornar`', async () => {
    const { presa, livre, conciliacaoId } = await conciliarSo('entrada');
    const primeira = await paginaDe(cena, { limite: 1 });
    const segunda = await paginaDe(cena, { limite: 1, cursor: primeira.meta.proximoCursor });
    expect([primeira.dados.length, segunda.dados.length]).toEqual([1, 1]);
    expect(segunda.meta.proximoCursor).toBeNull();
    const lidas = [...primeira.dados, ...segunda.dados].map((linha) => [linha.id, resumida(linha)]);
    expect(Object.fromEntries(lidas)).toEqual({ [presa.id]: em(conciliacaoId), [livre.id]: PRESA });
  });
});

describe('RN-19: o id da conciliação ativa', () => {
  it('N:N: +97,10 com 100,00 recebidos e 2,90 de tarifa, as duas com o mesmo id', async () => {
    const { id: recebimento, tituloId } = await baixada('receber', 10_000n);
    const tarifa = await avulsa(cena, -290n);
    const movs = [recebimento, tarifa];
    const { id, total } = await conciliarOk(cena, { linhas: await linhas(cena, 9_710n), movs });
    expect(total).toBe('97.10');
    expect([await noLivro(recebimento), await noLivro(tarifa)]).toEqual([em(id), em(id)]);
    expect(await noTitulo(tituloId)).toEqual([baixaConciliada(recebimento)]);
    for (const mov of movs) await estornoPreso(mov, mov, id);
  });

  it('estornada e depois conciliada: a original e o estorno, cada um com a sua, sem ação', async () => {
    const { id, tituloId } = await baixada('pagar', 6_000n);
    const { estorno } = await estornarOk(cena, id);
    const daOriginal = await conciliarOk(cena, { linhas: await linhas(cena, -6_000n), movs: [id] });
    const soAOriginal = [await linhaDe(cena, id), await linhaDe(cena, estorno.id)];
    expect(soAOriginal.map(resumida)).toEqual([em(daOriginal.id), PRESA]);
    const doEstorno = await conciliarOk(cena, { linhas: await linhas(cena, 6_000n), movs: [estorno.id] });

    expect(await linhaDe(cena, id)).toMatchObject({
      estornada: true,
      estornoId: estorno.id,
      conciliacaoId: daOriginal.id,
      acoesPermitidas: [],
    });
    expect(await linhaDe(cena, estorno.id)).toMatchObject({
      estornada: false,
      estornoDeId: id,
      conciliacaoId: doEstorno.id,
      acoesPermitidas: [],
    });
    expect(await noTitulo(tituloId)).toEqual([{ ...baixaConciliada(id), estornada: true }]);

    // Desfazer a conciliação não ressuscita a estornada.
    await desfazerOk(cena, daOriginal.id);
    expect(await noLivro(id)).toEqual(PRESA);
  });

  it('desfeita e conciliada de novo: vale o id da nova, e uma linha só', async () => {
    const { id, tituloId } = await baixada('pagar', 1_290n);
    const doExtrato = await linhas(cena, -1_290n);
    const primeira = await conciliarOk(cena, { linhas: doExtrato, movs: [id] });
    await desfazerOk(cena, primeira.id);
    const segunda = await conciliarOk(cena, { linhas: doExtrato, movs: [id] });
    expect(segunda.id).not.toBe(primeira.id);
    expect((await linhasDe(cena)).map(resumida)).toEqual([em(segunda.id)]);
    expect(await noTitulo(tituloId)).toEqual([baixaConciliada(id)]);
    await estornoPreso(id, id, segunda.id);
  });
});

it('outra empresa: a conciliação de uma não muda a leitura nem o estorno da outra', async () => {
  const vizinha = await novaCenaDeConciliacao(app);
  const daqui = await baixada('pagar', 7_750n);
  const dela = await baixada('pagar', 7_750n, vizinha);
  const { id } = await conciliarOk(cena, { linhas: await linhas(cena, -7_750n), movs: [daqui.id] });

  expect((await linhasDe(vizinha)).map((linha) => [linha.id, resumida(linha)])).toEqual([[dela.id, LIVRE]]);
  expect(await noTitulo(dela.tituloId, vizinha)).toEqual([baixaLivre(dela.id)]);
  expect((await linhasDe(cena)).map((linha) => [linha.id, resumida(linha)])).toEqual([[daqui.id, em(id)]]);

  // Nem pelo id: a movimentação da vizinha não entra numa conciliação daqui.
  const doExtrato = await linhas(cena, -7_750n);
  expect(await recusada(cena, { linhas: doExtrato, movs: [dela.id] })).toMatchObject({
    status: 422,
    codigo: 'movimentacao_inexistente',
  });
  expect(await noLivro(dela.id, vizinha)).toEqual(LIVRE);
  await estornarOk(vizinha, dela.id);
  expect(await noLivro(daqui.id)).toEqual(em(id));
});
