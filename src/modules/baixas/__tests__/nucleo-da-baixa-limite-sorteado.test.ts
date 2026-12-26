// S6.6b (QA) · D82 f: o lote é aceito se e só se a conta do estado final, refeita em `conta-do-limite.ts`, o aceita,
// e a decisão não depende da ordem dos itens. Sorteio repetível: a semente está no nome do teste, e a rodada, na
// mensagem da falha.
import { describe, expect, it } from 'vitest';
import {
  montarNucleo,
  ordensDe,
  type Pagamento,
  type ParcelaDaCena,
  recusadosEm,
  recusaDe,
  type TituloDaCena,
} from './apoio-do-nucleo.js';
import {
  doisPorCento,
  encargosPertoDaBorda,
  type ItemNaConta,
  type ParcelaNaConta,
  recusadasNaConta,
  type Sorteio,
  sorteioDe,
  type TituloNaConta,
} from './conta-do-limite.js';

const REGRA = 500_000n;
const RODADAS = 300;
/** Quantas ordens dos itens por rodada: montar o núcleo custa alguns milissegundos. */
const ORDENS = 4;
const SEMENTES = [1, 20_261_209];

interface Rodada {
  readonly titulos: readonly TituloNaConta[];
  readonly itens: readonly ItemNaConta[];
}

/** De duas a quatro parcelas; o título fica logo abaixo da regra, longe dela ou já dentro da faixa. */
function sortearTitulo(sorteio: Sorteio, indice: number): TituloNaConta {
  const quantas = sorteio.entre(2, 4);
  const total = sorteio.chance(60)
    ? REGRA - BigInt(sorteio.entre(1, 15_000))
    : sorteio.um([480_000n, REGRA, 612_345n]);
  const base = total / BigInt(quantas);
  const id = `t${String(indice)}`;
  const parcelas = Array.from({ length: quantas }, (_, i): ParcelaNaConta => {
    const valor = i === 0 ? total - base * BigInt(quantas - 1) : base;
    const paga = { principal: BigInt(sorteio.entre(1, 40_000)), encargos: BigInt(sorteio.entre(0, 5_000)) };
    return {
      id: `${id}p${String(i)}`,
      valor,
      vencida: sorteio.chance(30),
      teto: sorteio.chance(30) ? BigInt(sorteio.entre(1, 12_000)) : 0n,
      pagas: sorteio.chance(35) ? [paga] : [],
    };
  });
  return { id, aprovado: sorteio.chance(35), parcelas };
}

function sortearItens(sorteio: Sorteio, titulo: TituloNaConta): ItemNaConta[] {
  const total = titulo.parcelas.reduce((soma, { valor }) => soma + valor, 0n);
  const escolhidas = sorteio.embaralhar(titulo.parcelas).slice(0, sorteio.entre(1, 2));
  return escolhidas.map((parcela) => {
    const pago = parcela.pagas.reduce((soma, paga) => soma + paga.principal, 0n);
    const saldo = parcela.valor - pago;
    const principal = sorteio.chance(50) ? saldo : BigInt(sorteio.entre(1, Number(saldo)));
    const encargos = encargosPertoDaBorda(sorteio, { parcela, principal, folga: REGRA - total });
    return { titulo: titulo.id, parcela: parcela.id, principal, encargos };
  });
}

function sortearRodada(sorteio: Sorteio): Rodada {
  const titulos = Array.from({ length: sorteio.entre(1, 2) }, (_, i) => sortearTitulo(sorteio, i + 1));
  return { titulos, itens: titulos.flatMap((titulo) => sortearItens(sorteio, titulo)) };
}

const naCena = ({ id, aprovado, parcelas }: TituloNaConta): TituloDaCena => ({
  id,
  aprovado,
  parcelas: parcelas.map(({ id: parcela, valor, vencida, teto, pagas: [paga] }): ParcelaDaCena => ({
    id: parcela,
    valor,
    vencida,
    teto,
    ...(paga !== undefined && { baixado: paga.principal, multaPaga: paga.encargos }),
  })),
});

const paraPagar = ({ titulo, parcela, principal, encargos }: ItemNaConta): Pagamento => ({
  titulo,
  parcela,
  principal,
  multa: encargos / 2n,
  juros: encargos - encargos / 2n,
});

/** As recusadas pelo núcleo, em ordem de id; nenhuma = o lote foi lançado. */
async function recusadasNoNucleo(titulos: readonly TituloNaConta[], itens: ItemNaConta[]): Promise<string[]> {
  const { baixar, lancamentos } = montarNucleo({ titulos: titulos.map(naCena), regra: REGRA });
  const erro = await recusaDe(baixar(itens.map(paraPagar)));
  const ids = recusadosEm(erro).map(({ parcelaId }) => String(parcelaId));
  expect([erro?.codigo ?? null, lancamentos.length]).toEqual(
    ids.length > 0 ? ['lote_recusado', 0] : [null, 1],
  );
  return ids.sort();
}

/** Tipo de caso → quantas rodadas: sem as bordas difíceis, o sorteio não provaria nada. */
type Contagem = Map<string, number>;

const semNada = (): Contagem => new Map();
const contar = (contagem: Contagem, caso: string): void =>
  void contagem.set(caso, (contagem.get(caso) ?? 0) + 1);

function classificar(contagem: Contagem, { titulos, itens }: Rodada, recusadas: readonly string[]): void {
  contar(contagem, recusadas.length > 0 ? 'recusado' : 'aceito');
  const sozinhas = itens.filter((item) => recusadasNaConta(titulos, [item], [REGRA]).length > 0);
  if (recusadas.length > sozinhas.length) contar(contagem, 'só recusado em conjunto');
  const comEncargos = new Set(itens.filter(({ encargos }) => encargos > 0n).map(({ titulo }) => titulo));
  const estados = titulos.filter(({ id }) => comEncargos.has(id)).map(({ aprovado }) => aprovado);
  if (new Set(estados).size === 2) contar(contagem, 'aprovado com não aprovado');
  const semTeto = titulos.map((t) => ({ ...t, parcelas: t.parcelas.map((p) => ({ ...p, teto: 0n })) }));
  if (recusadasNaConta(semTeto, itens, [REGRA]).length > recusadas.length) {
    contar(contagem, 'salvo pelo teto');
  }
  const semLivro = titulos.map((t) => ({ ...t, parcelas: t.parcelas.map((p) => ({ ...p, pagas: [] })) }));
  if (recusadas.length > recusadasNaConta(semLivro, itens, [REGRA]).length) {
    contar(contagem, 'recusado pelo que já estava no livro');
  }
}

describe('sorteio: o núcleo e a conta do estado final decidem igual, em qualquer ordem', () => {
  it.each(SEMENTES)(
    'semente %i',
    async (semente) => {
      const sorteio = sorteioDe(semente);
      const contagem = semNada();
      for (let n = 1; n <= RODADAS; n += 1) {
        const rodada = sortearRodada(sorteio);
        const esperadas = recusadasNaConta(rodada.titulos, rodada.itens, [REGRA]);
        classificar(contagem, rodada, esperadas);
        for (const ordem of sorteio.embaralhar(ordensDe(rodada.itens)).slice(0, ORDENS)) {
          expect(await recusadasNoNucleo(rodada.titulos, ordem), `rodada ${String(n)}`).toEqual(esperadas);
        }
      }
      const casos = ['aceito', 'recusado', 'só recusado em conjunto', 'aprovado com não aprovado'];
      for (const caso of [...casos, 'salvo pelo teto', 'recusado pelo que já estava no livro']) {
        expect(contagem.get(caso) ?? 0, caso).toBeGreaterThan(5);
      }
    },
    60_000,
  );

  it('a conta do teste confere com o parecer: 10, 11, 14, 15 e 16 (centavos)', () => {
    const dez = (teto = 0n): TituloNaConta => ({
      id: 't1',
      aprovado: false,
      parcelas: Array.from({ length: 10 }, (_, i) => ({
        id: `p${String(i + 1)}`,
        valor: 49_000n,
        vencida: false,
        teto: i === 0 ? teto : 0n,
        pagas: [],
      })),
    });
    const com = (p1: bigint, p2: bigint): ItemNaConta[] => [
      { titulo: 't1', parcela: 'p1', principal: 49_000n, encargos: p1 },
      { titulo: 't1', parcela: 'p2', principal: 49_000n, encargos: p2 },
    ];
    const recusadas = (titulo: TituloNaConta, itens: ItemNaConta[]): string[] =>
      recusadasNaConta([titulo], itens, [REGRA]);
    expect(recusadas(dez(), com(6_000n, 6_000n))).toEqual(['p1', 'p2']);
    expect(recusadas(dez(), com(6_000n, 3_999n))).toEqual([]);
    expect(recusadas(dez(), com(6_000n, 4_000n))).toEqual(['p1', 'p2']);
    expect(recusadas(dez(20_000n), com(20_000n, 9_999n))).toEqual([]);
    expect(recusadas(dez(20_000n), com(20_001n, 1_000n))).toEqual(['p1', 'p2']);
    const aprovado = { ...dez(), aprovado: true };
    expect(recusadas(aprovado, com(980n, 980n))).toEqual([]);
    expect(recusadas(aprovado, com(981n, 0n))).toEqual(['p1']);
    expect([25n, 75n, 26n, 125n].map(doisPorCento)).toEqual([0n, 2n, 1n, 2n]);
  });
});
