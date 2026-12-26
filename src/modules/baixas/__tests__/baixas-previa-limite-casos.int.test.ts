// S6.5b2 (QA) · o `limite` da prévia pela rota nos casos que dependem do banco: destino da regra, parcela
// cancelada, tetos das outras parcelas, outra empresa e pagamento parcial (RN-09, D61 a, D69, D75, D77 h).
import { afterAll, describe, expect, it } from 'vitest';
import type { NovaRegra } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import {
  encerrarPools,
  inserirAnalitica,
  inserirCategoria,
  inserirCentro,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { inserirTituloCompleto, type LinhaDoTitulo } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { alterar } from '../../aprovacoes/__tests__/apoio-de-regras.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { baixarComo, preverOk } from './apoio-da-previa.js';
import { comEncargos, noMaximo } from './apoio-do-maximo.js';
import { desativarRegra, regraPara } from './apoio-do-pedido-de-excesso.js';
import {
  comTeto,
  corpoDe,
  DIA_11,
  DIA_21,
  EM_DIA,
  novaSala,
  pagarNa,
  recusaDe,
  type Sala,
  semAprovacao,
  t2,
} from './apoio-do-teto.js';
import {
  comParcelaCancelada,
  novoTitulo,
  PARCELA_T,
  recusada,
  registradaDe,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP): cada app abre o próprio pool no Postgres. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const ENORME = 5_000_000n;
const NO_DIA_11 = { dataEfetiva: DIA_11 };

type Linha = Omit<LinhaDoTitulo, 'valor'>;

/** Título de R$ 100,00 numa linha só do rateio. */
async function comDestino(sala: Sala, destino: Linha): Promise<TituloDaCena> {
  const { id, parcelas } = await inserirTituloCompleto({
    organizacaoId: sala.empresa,
    pessoaId: sala.pessoaId,
    criadoPor: sala.usuarioId,
    categoriaId: sala.categoriaId,
    valorTotal: '100.00',
    parcelas: [{ valor: '100.00', vencimento: EM_DIA }],
    rateio: [{ ...destino, valor: '100.00' }],
  });
  return { tituloId: id, parcelas, versao: 1 };
}

interface Destino {
  /** O que a regra pede: o avô do que está no título. */
  readonly daRegra: Pick<NovaRegra, 'categoriaIds' | 'centroCustoIds'>;
  readonly doTitulo: Linha;
}

async function porCategoria({ empresa: organizacaoId }: Sala): Promise<Destino> {
  const avo = await inserirCategoria({ organizacaoId });
  const pai = await inserirCategoria({ organizacaoId, paiId: avo });
  const categoriaId = await inserirAnalitica({ organizacaoId, paiId: pai });
  return { daRegra: { categoriaIds: [avo] }, doTitulo: { categoriaId } };
}

async function porCentro({ empresa: organizacaoId }: Sala): Promise<Destino> {
  const avo = await inserirCentro({ organizacaoId });
  const pai = await inserirCentro({ organizacaoId, paiId: avo });
  const centroCustoId = await inserirCentro({ organizacaoId, paiId: pai });
  return { daRegra: { centroCustoIds: [avo] }, doTitulo: { centroCustoId } };
}

describe('regra por destino (D61 a)', () => {
  it.each([
    ['categoria', porCategoria],
    ['centro de custo', porCentro],
  ])('%s: a do avô limita o neto; fora dela, limite null', async (_nome, montar) => {
    const sala = await novaSala(app);
    await desativarRegra(sala.regra);
    const { daRegra, doTitulo } = await montar(sala);
    await regraPara(sala, [sala.aprovadora], { valorMinimo: '5000.00', ...daRegra });

    const consulta = { dataEfetiva: EM_DIA };
    const coberto = await comDestino(sala, doTitulo);
    await noMaximo(sala, coberto, { consulta, maximo: 489_999n, limite: 489_999n, total: 500_000n });
    const fora = await preverOk(sala, await comDestino(sala, {}), consulta);
    expect(fora.limite).toBeNull();
  });
});

describe('as outras parcelas do título', () => {
  it('a cancelada não entra no valor do título', async () => {
    const sala = await novaSala(app);
    const titulo = await comParcelaCancelada(sala);
    const consulta = { parcelaId: titulo.parcelas[1], dataEfetiva: EM_DIA };
    await noMaximo(sala, titulo, { consulta, maximo: 399_999n, limite: 399_999n, total: 500_000n });
  });

  it('D77 h: a coberta pelo teto não ocupa a faixa; a que passou do dela conta inteira', async () => {
    const sala = await novaSala(app);
    const titulo = await t2(sala);
    const [, segunda, terceira] = titulo.parcelas;
    const consulta = { parcelaId: terceira, dataEfetiva: EM_DIA };
    await comTeto(sala, titulo, { teto: ENORME });
    const comCoberta = await pagarNa(sala, titulo, corpoDe(10_000n, ENORME));
    expect((await preverOk(sala, comCoberta, consulta)).limite).toEqual({ maximo: '3799.99', acima: null });

    await comTeto(sala, comCoberta, { teto: 5_000n, parcela: 1 });
    const daSegunda = corpoDe(10_000n, 200_000n, { parcelaId: segunda });
    const comAsDuas = await pagarNa(sala, comCoberta, daSegunda);
    await noMaximo(sala, comAsDuas, { consulta, maximo: 179_999n, limite: 179_999n, total: 5_500_000n });
  });

  // A mesma parcela já pagou encargo: sem isso, o teto zero aceitaria o zero e a troca não apareceria.
  it('D75 (c): já passou da faixa e o sugerido é zero: acima null, e a baixa em dia passa', async () => {
    const sala = await novaSala(app);
    const titulo = await pagarNa(sala, await t2(sala), corpoDe(5_000n, 379_999n));
    statusDe(await alterar(sala, { id: sala.regra.id, corpo: { versao: 1, valorMinimo: '3000.00' } }), 200);
    const previa = await preverOk(sala, titulo, { dataEfetiva: EM_DIA });
    expect(previa).toMatchObject({ multa: '0.00', juros: '0.00', limite: { maximo: '0.00', acima: null } });
    const recusa = await recusada(sala, { titulo, corpo: comEncargos(previa, 1n) });
    expect(recusa).toEqual(recusaDe({ limite: 179_999n, informado: 380_000n, total: 500_000n }));
    registradaDe(await baixarComo(sala, titulo, previa));
  });
});

it('regra e teto de outra empresa não influenciam', async () => {
  const [sala, outra] = [await novaSala(app), await novaSala(app)];
  const titulo = await semAprovacao(sala, [499_000n]);
  const daOutra = await semAprovacao(outra, [499_000n]);
  const antes = await preverOk(sala, titulo, NO_DIA_11);
  expect(antes.limite).toEqual({ maximo: '9.99', acima: null });

  await regraPara(outra, [outra.aprovadora], { valorMinimo: '4995.00' });
  expect((await preverOk(outra, daOutra, NO_DIA_11)).limite?.maximo).toBe('4.99');
  await comTeto(outra, daOutra, { teto: ENORME });
  expect((await preverOk(outra, daOutra, NO_DIA_11)).limite?.maximo).toBe('50000.00');
  expect(await preverOk(sala, titulo, NO_DIA_11)).toEqual(antes);

  await desativarRegra(sala.regra);
  expect((await preverOk(sala, titulo, NO_DIA_11)).limite).toBeNull();
});

describe('principal parcial e outra data: a baixa aceita o maximo da prévia, e nem um centavo a mais', () => {
  const MIL = { ...NO_DIA_11, principal: '1000.00' };

  it('aprovado, depois de outra parcial (D69)', async () => {
    const sala = await novaSala(app);
    const titulo = await pagarNa(sala, await novoTitulo(sala), corpoDe(40_000n, 1_733n, NO_DIA_11));
    const consulta = { dataEfetiva: DIA_21, principal: '300.00' };
    await noMaximo(sala, titulo, { consulta, maximo: 1_400n, limite: 3_133n, jaPago: 1_733n });
  });

  it('S1b: quem decide é a faixa, e o parcial não muda o maximo', async () => {
    const sala = await novaSala(app);
    const parcelas = [{ ...PARCELA_T, valor: '4990.00' }];
    const titulo = await novoTitulo(sala, { total: '4990.00', parcelas, aprovado: false });
    const esperado = { consulta: MIL, maximo: 999n, limite: 999n, total: 500_000n };
    const { limite } = await noMaximo(sala, titulo, esperado);
    const acima = { limite: '9.99', informado: '23.33', excesso: '13.34', totalComEncargos: '5013.33' };
    expect(limite?.acima).toEqual({ codigo: 'encargos_exigem_aprovacao', ...acima });
  });

  it('F1b: já na faixa, o previsto e a tolerância do parcial', async () => {
    const sala = await novaSala(app);
    const titulo = await semAprovacao(sala, [600_000n], { multaPct: '2' });
    await noMaximo(sala, titulo, { consulta: MIL, maximo: 4_000n, limite: 4_000n, total: 604_001n });
  });

  it('F4: já na faixa e perto da próxima, depois de outra parcial: o menor dos dois', async () => {
    const sala = await novaSala(app);
    await desativarRegra(sala.regra);
    const parcelas = Array.from({ length: 6 }, () => PARCELA_T);
    const inteiro = await novoTitulo(sala, { total: '6000.00', parcelas, aprovado: false });
    const titulo = await pagarNa(sala, inteiro, corpoDe(10_000n, 2_233n, NO_DIA_11));
    await regraPara(sala, [sala.aprovadora], { valorMinimo: '5000.00' });
    await regraPara(sala, [sala.aprovadora], { valorMinimo: '6024.00' });
    const consulta = { ...NO_DIA_11, principal: '100.00' };
    const esperado = { maximo: 166n, limite: 2_399n, jaPago: 2_233n, total: 602_400n };
    await noMaximo(sala, titulo, { consulta, ...esperado });
  });
});
