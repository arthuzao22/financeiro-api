// S6.4e2 (QA) · a baixa com o teto de multa e juros aprovado, pela rota e no centavo: casos A1 a A14 e N1 a N6 do
// parecer e a parcela que passou do teto (D70 e, D72 a, D75, D77 h). A recusa prova que nada foi gravado.
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { inserirRegra } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { quedaDoTeto } from '../../../infra/db/__tests__/cena-de-excesso.js';
import { dono, encerrarPools, inserirAnalitica } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { baixarParcela, levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { alterar } from '../../aprovacoes/__tests__/apoio-de-regras.js';
import { historiaDo } from '../../aprovacoes/__tests__/apoio-de-encerramento.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { editar, manual, parcela, porValor } from '../../titulos/__tests__/apoio-de-edicao.js';
import { type Titulo, tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  novoTitulo,
  pagarOk,
  PARCELA_T,
  type RecusaDaBaixa,
  recusada,
  ROTA,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';
import {
  comTeto,
  corpoDe,
  DIA_11,
  DIA_21,
  naVersaoAtual,
  noCentavo,
  novaSala,
  pagarNa,
  pedirTeto,
  recusaDe,
  rejeitarTeto,
  type Sala,
  semAprovacao,
  t2,
} from './apoio-do-teto.js';

/** Um app no arquivo todo; uma empresa por teste, pelas 30 escritas por minuto de cada pessoa. */
const app = novaApp();
let sala: Sala;

beforeEach(async () => {
  sala = await novaSala(app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const TETO = 6_000n;
const NO_DIA_11 = { dataEfetiva: DIA_11 };
const NO_DIA_21 = { dataEfetiva: DIA_21 };

const recusar = async (titulo: TituloDaCena, corpo: object): Promise<RecusaDaBaixa> =>
  recusada(sala, { titulo, corpo });
/** T1 do parecer: R$ 1.000,00 aprovado; em 11/12, previsto de 2333 e limite de 4333. */
const quitar = (encargos: bigint): object => corpoDe(100_000n, encargos, NO_DIA_11);
const QUITANDO = { principal: 100_000n, extra: NO_DIA_11 };

async function editada(titulo: TituloDaCena, mudancas: object): Promise<TituloDaCena> {
  const corpo = { versao: titulo.versao, justificativa: 'Fornecedor reviu a cobrança', ...mudancas };
  statusDe(await editar(app, sala.sessao, { id: titulo.tituloId, corpo }), 200);
  return naVersaoAtual(titulo);
}

/** O título como a rota o mostra. */
async function lido({ tituloId }: TituloDaCena): Promise<Titulo> {
  const resposta = await request(app).get(`${ROTA}/${tituloId}`).set('Cookie', `sid=${sala.sessao.sid}`);
  return tituloDe(statusDe(resposta, 200));
}

const tetoMostrado = async (titulo: TituloDaCena): Promise<string | null | undefined> =>
  (await lido(titulo)).parcelas[0]?.excesso.tetoAprovado;

describe('Título aprovado: o teto', () => {
  it('A1 e A2: abaixo e no teto passa; acima, o limite é o teto', async () => {
    const [abaixo, noTeto] = [await novoTitulo(sala), await novoTitulo(sala)];
    for (const titulo of [abaixo, noTeto]) await comTeto(sala, titulo, { teto: TETO });

    await pagarNa(sala, abaixo, quitar(5_999n));
    expect(await recusar(noTeto, quitar(7_000n))).toEqual(recusaDe({ limite: TETO, informado: 7_000n }));
    await noCentavo(sala, noTeto, { ...QUITANDO, passa: TETO, limite: TETO });
    expect((await lido(noTeto)).status).toBe('liquidado');
  });

  it('A3: pedido rejeitado não libera; vale o limite da D69', async () => {
    const titulo = await novoTitulo(sala);
    await rejeitarTeto(sala, await pedirTeto(sala, titulo, { teto: TETO }));

    expect(await recusar(titulo, quitar(TETO))).toEqual(recusaDe({ limite: 4_333n, informado: TETO }));
    await noCentavo(sala, titulo, { ...QUITANDO, passa: 4_333n, limite: 4_333n });
  });

  it('o teto da outra parcela não vale nesta', async () => {
    const titulo = await novoTitulo(sala, { total: '2000.00', parcelas: [PARCELA_T, PARCELA_T] });
    await comTeto(sala, titulo, { teto: TETO, parcela: 1 });

    expect(await recusar(titulo, quitar(TETO))).toEqual(recusaDe({ limite: 4_333n, informado: TETO }));
    const depois = await noCentavo(sala, titulo, { ...QUITANDO, passa: 4_333n, limite: 4_333n });

    const daOutra = { ...NO_DIA_11, parcelaId: titulo.parcelas[1] };
    await noCentavo(sala, depois, { ...QUITANDO, passa: TETO, limite: TETO, extra: daOutra });
  });

  it('A4: o que se pagou antes do pedido entra no teto', async () => {
    const parcial = await pagarNa(sala, await novoTitulo(sala), corpoDe(40_000n, 1_700n, NO_DIA_11));
    await comTeto(sala, parcial, { teto: TETO });

    const resto = { principal: 60_000n, passa: 4_300n, limite: TETO, jaPago: 1_700n, extra: NO_DIA_11 };
    await noCentavo(sala, parcial, resto);
  });

  it('A5: o que se paga depois consome o teto', async () => {
    const titulo = await novoTitulo(sala);
    await comTeto(sala, titulo, { teto: TETO });
    const parcial = await pagarNa(sala, titulo, corpoDe(40_000n, 4_000n, NO_DIA_11));

    const resto = { principal: 60_000n, passa: 2_000n, limite: TETO, jaPago: 4_000n, extra: NO_DIA_21 };
    await noCentavo(sala, parcial, resto);
  });

  it('A6: teto todo usado, ainda passa o previsto da própria baixa (D70 e)', async () => {
    const titulo = await novoTitulo(sala);
    await comTeto(sala, titulo, { teto: TETO });
    const parcial = await pagarNa(sala, titulo, corpoDe(40_000n, TETO, NO_DIA_11));

    const resto = { principal: 60_000n, passa: 1_600n, limite: TETO, jaPago: TETO, extra: NO_DIA_21 };
    await noCentavo(sala, parcial, resto);
  });

  it('A7: teto menor que o limite da D69: vale o limite, não a soma', async () => {
    // 30 dias de atraso: previsto de 3000 e limite de 5000.
    const titulo = await novoTitulo(sala, { parcelas: [{ ...PARCELA_T, vencimento: '2026-11-21' }] });
    await comTeto(sala, titulo, { teto: 4_400n });

    await noCentavo(sala, titulo, { principal: 100_000n, passa: 5_000n, limite: 5_000n, extra: NO_DIA_21 });
  });

  it('A8: vencimento mudado e título reaprovado: o teto antigo não volta', async () => {
    const titulo = await novoTitulo(sala);
    const teto = await comTeto(sala, titulo, { teto: TETO });
    const parcelamento = manual(parcela('1000.00', '2026-12-05', titulo.parcelas[0]));
    await editada(titulo, { parcelamento });
    await levarTituloA(titulo.tituloId, 'aberto', '2026-12-06T12:00:00Z');
    const reaprovado = await naVersaoAtual(titulo);
    expect(await quedaDoTeto(teto)).toEqual(expect.any(String));
    expect(await tetoMostrado(reaprovado)).toBeNull();

    expect(await recusar(reaprovado, quitar(TETO))).toEqual(recusaDe({ limite: 4_200n, informado: TETO }));
    await noCentavo(sala, reaprovado, { ...QUITANDO, passa: 4_200n, limite: 4_200n });
  });

  it.each([
    ['pendente', false],
    ['rejeitado', true],
  ])('A9: o segundo pedido, maior e %s, não conta', async (_caso, rejeitar) => {
    const titulo = await novoTitulo(sala);
    const primeiro = await comTeto(sala, titulo, { teto: TETO });
    const segundo = await pedirTeto(sala, titulo, { teto: 7_000n });
    if (rejeitar) await rejeitarTeto(sala, segundo);

    expect(await tetoMostrado(titulo)).toBe('60.00');
    expect(await recusar(titulo, quitar(7_000n))).toEqual(recusaDe({ limite: TETO, informado: 7_000n }));
    await pagarNa(sala, titulo, quitar(TETO));

    // Liquidar encerra só o pendente: o decidido fica como está.
    const fins = [(await historiaDo(primeiro)).status, (await historiaDo(segundo)).status];
    expect(fins).toEqual(['aprovada', rejeitar ? 'rejeitada' : 'cancelada']);
  });

  it.each([
    ['o maior por último', [TETO, 7_000n]],
    ['o maior primeiro', [7_000n, TETO]],
  ])('A10: dois tetos aprovados, %s: vale o maior, sem somar', async (_caso, tetos) => {
    const titulo = await novoTitulo(sala);
    for (const teto of tetos) await comTeto(sala, titulo, { teto });

    expect(await tetoMostrado(titulo)).toBe('70.00');
    await noCentavo(sala, titulo, { ...QUITANDO, passa: 7_000n, limite: 7_000n });
  });

  it('A11: o desconto não compensa a multa', async () => {
    const titulo = await novoTitulo(sala);
    await comTeto(sala, titulo, { teto: TETO });
    const comDesconto = { ...NO_DIA_11, desconto: '10.00' };

    const recusa = await recusar(titulo, { ...comDesconto, valorPago: '1050.01', multa: '60.01' });
    expect(recusa).toEqual(recusaDe({ limite: TETO, informado: 6_001n }));
    const paga = await pagarOk(sala, titulo, { ...comDesconto, valorPago: '1050.00', multa: '60.00' });
    expect([paga.baixa.valorPago, paga.titulo.status]).toEqual(['1050.00', 'liquidado']);
  });

  it('A12: parcela liquidada com teto sobrando: recusada antes do limite', async () => {
    const titulo = await novoTitulo(sala, { total: '2000.00', parcelas: [PARCELA_T, PARCELA_T] });
    await comTeto(sala, titulo, { teto: TETO });
    const pago = await pagarNa(sala, titulo, corpoDe(100_000n, 0n));

    for (const encargos of [1_000n, 7_000n]) {
      const recusa = await recusar(pago, corpoDe(10_000n, encargos, NO_DIA_11));
      expect(recusa).toMatchObject({ status: 422, codigo: 'parcela_liquidada' });
    }
  });

  it('A13: o teto não cria pagamento só de encargo', async () => {
    const titulo = await novoTitulo(sala);
    await comTeto(sala, titulo, { teto: TETO });

    const recusa = await recusar(titulo, corpoDe(0n, 1_000n, NO_DIA_11));
    expect(recusa).toMatchObject({ status: 422, codigo: 'baixa_sem_principal' });
  });

  it('A14: o estorno devolve o teto', async () => {
    const titulo = await novoTitulo(sala);
    await comTeto(sala, titulo, { teto: TETO });
    await pagarNa(sala, titulo, quitar(TETO));

    await baixarParcela(titulo.parcelas[0] ?? '', '0.00');

    expect((await lido(titulo)).status).toBe('aberto');
    await noCentavo(sala, await naVersaoAtual(titulo), { ...QUITANDO, passa: TETO, limite: TETO });
  });
});

const ENORME = 5_000_000n;

describe('Título que não passou por aprovação: o teto', () => {
  it('N1: um teto alto paga sem aprovar o título', async () => {
    const titulo = await t2(sala);
    await comTeto(sala, titulo, { teto: ENORME });

    const primeira = { principal: 10_000n, passa: ENORME, limite: ENORME, total: 5_120_001n };
    await noCentavo(sala, titulo, primeira);

    expect((await lido(titulo)).aprovadoEm).toBeNull();
  });

  it('N2: parte paga dentro do limite e parte pelo teto: a parcela inteira fica coberta', async () => {
    const parcial = await pagarNa(sala, await t2(sala), corpoDe(5_000n, 200_000n));
    await comTeto(sala, parcial, { teto: ENORME });

    const resto = { principal: 5_000n, passa: 4_800_000n, limite: ENORME, jaPago: 200_000n };
    const paga = await noCentavo(sala, parcial, { ...resto, total: 5_120_001n });

    const extra = { parcelaId: paga.parcelas[1] };
    const outra = { principal: 10_000n, passa: 379_999n, limite: 379_999n, total: 5_500_000n, extra };
    await noCentavo(sala, paga, outra);
  });

  it('N3: teto menor que o previsto: o previsto não libera', async () => {
    const titulo = await semAprovacao(sala, [499_000n], { multaPct: '2' });
    await comTeto(sala, titulo, { teto: 5_000n });

    const limiar = { principal: 499_000n, passa: 5_000n, limite: 5_000n, total: 504_001n };
    await noCentavo(sala, titulo, { ...limiar, extra: NO_DIA_11 });
  });

  it('N4: teto menor que o limite da D69: vale contra a próxima faixa', async () => {
    const { empresa: organizacaoId, regra } = sala;
    await inserirRegra({ organizacaoId, nome: 'R2', valorMinimo: '10000.00', niveis: regra.niveis });
    const titulo = await semAprovacao(sala, [999_000n]);
    await comTeto(sala, titulo, { teto: 3_000n });

    const limiar = { principal: 999_000n, passa: 3_000n, limite: 3_000n, total: 1_002_001n };
    await noCentavo(sala, titulo, limiar);
  });

  it('N5: trocar a categoria derruba o teto; a regra que ainda vale barra', async () => {
    const titulo = await semAprovacao(sala, [10_000n]);
    const teto = await comTeto(sala, titulo, { teto: ENORME });
    const outra = await inserirAnalitica({ organizacaoId: sala.empresa });
    const depois = await editada(titulo, { rateio: porValor([outra, '100.00']) });
    expect(await quedaDoTeto(teto)).toEqual(expect.any(String));

    expect(await recusar(depois, corpoDe(10_000n, ENORME))).toEqual(
      recusaDe({ limite: 489_999n, informado: ENORME, total: 5_010_000n }),
    );
  });

  it.each([
    ['pendente', false, 'cancelada'],
    ['rejeitado', true, 'rejeitada'],
  ])('N6: pedido %s e a única regra desativada: passa', async (_caso, rejeitar, fim) => {
    const titulo = await semAprovacao(sala, [10_000n]);
    const id = await pedirTeto(sala, titulo, { teto: ENORME });
    if (rejeitar) await rejeitarTeto(sala, id);
    const corpo = corpoDe(10_000n, ENORME);
    const recusa = recusaDe({ limite: 489_999n, informado: ENORME, total: 5_010_000n });
    expect(await recusar(titulo, corpo)).toEqual(recusa);
    statusDe(await alterar(sala, { id: sala.regra.id, corpo: { versao: 1, ativo: false } }), 200);

    await pagarNa(sala, titulo, corpo);

    expect((await historiaDo(id)).status).toBe(fim);
  });
});

describe('D77 h: a parcela que passou do teto conta inteira', () => {
  /** Multa e juros pagos em cada parcela paga do título, na ordem das parcelas. */
  async function encargosPagos({ tituloId }: TituloDaCena): Promise<string[]> {
    const { rows } = await dono.query<{ pago: string }>(
      `select sum(a.multa + a.juros)::text as pago from movimentacao_alocacoes a
         join parcelas p on p.id = a.parcela_id where p.titulo_id = $1 group by p.numero order by p.numero`,
      [tituloId],
    );
    return rows.map(({ pago }) => pago);
  }

  /** Teto de 300000 na primeira; as duas parcelas somam no máximo 379999. */
  async function comTetoDe300000(): Promise<{ readonly titulo: TituloDaCena; readonly segunda: object }> {
    const titulo = await t2(sala);
    await comTeto(sala, titulo, { teto: 300_000n });
    return { titulo, segunda: { parcelaId: titulo.parcelas[1] } };
  }

  it('a primeira antes: 350000 dentro do limite, e à segunda sobram 29999', async () => {
    const { titulo, segunda } = await comTetoDe300000();
    const depois = await pagarNa(sala, titulo, corpoDe(10_000n, 350_000n));

    const limiar = { principal: 10_000n, passa: 29_999n, limite: 29_999n, total: 500_000n, extra: segunda };
    await noCentavo(sala, depois, limiar);

    expect(await encargosPagos(titulo)).toEqual(['3500.00', '299.99']);
  });

  it('a segunda antes: à primeira cabem os mesmos 350000', async () => {
    const { titulo, segunda } = await comTetoDe300000();
    const depois = await pagarNa(sala, titulo, corpoDe(10_000n, 29_999n, segunda));

    const limiar = { principal: 10_000n, passa: 350_000n, limite: 350_000n, total: 500_000n };
    await noCentavo(sala, depois, limiar);

    expect(await encargosPagos(titulo)).toEqual(['3500.00', '299.99']);
  });
});
