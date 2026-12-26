// S6.7 (QA) · baixas e estornos sorteados, com semente fixa, contra uma conta feita à parte em memória; e o tempo do
// estorno de 50 títulos (D83 b, D82 d).
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { baixarOk } from './apoio-da-baixa-multipla.js';
import { tituloAReceber } from './apoio-de-recebimento.js';
import { resultado } from './apoio-do-comprovante.js';
import { centavosEm, estornarOk, incoerenciasNa, noBanco, pedirEstorno } from './apoio-do-estorno.js';
import { pagando, parcelaDe } from './apoio-do-lote.js';
import { reais } from './apoio-do-teto.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  movimentacoesNa,
  novaConta,
  novoTitulo,
  pagarOk,
  PARCELA_T,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';
import { type Sorteio, sorteioDe } from './conta-do-limite.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const CEM = 100_000n;

/** O título como a conta à parte diz que está. */
interface NaConta {
  readonly tipo: 'pagar' | 'receber';
  readonly gravado: TituloDaCena;
  versao: number;
  /** Baixado de cada parcela de R$ 1.000,00. */
  readonly baixado: bigint[];
}

interface Item {
  readonly titulo: NaConta;
  readonly parcela: number;
  readonly principal: bigint;
}

interface Lancada {
  readonly id: string;
  readonly contaId: string;
  /** Quanto a conta andou. */
  readonly valor: bigint;
  readonly itens: readonly Item[];
  estornada: boolean;
}

interface Mundo {
  readonly cena: CenaDePagamento;
  readonly sorteio: Sorteio;
  readonly titulos: readonly NaConta[];
  readonly saldos: Map<string, bigint>;
  readonly lancadas: Lancada[];
  /** Quantas vezes cada operação correu. */
  readonly feitas: Record<'simples' | 'multipla' | 'estorno' | 'repetido', number>;
}

async function novoMundo(semente: number): Promise<Mundo> {
  const cena = await cenaDePagamento({}, app);
  const naConta = (tipo: NaConta['tipo'], gravado: TituloDaCena): NaConta => {
    return { tipo, gravado, versao: gravado.versao, baixado: gravado.parcelas.map(() => 0n) };
  };
  const duas = { total: '2000.00', parcelas: [PARCELA_T, PARCELA_T] };
  const titulos = [
    naConta('pagar', await novoTitulo(cena, duas)),
    naConta('pagar', await novoTitulo(cena)),
    naConta('pagar', await novoTitulo(cena, { ...duas, aprovado: false })),
    naConta('receber', await tituloAReceber(cena, {}, {})),
    naConta('receber', await tituloAReceber(cena)),
  ];
  // A segunda conta nasce zerada: o estorno do recebimento já gasto a deixa negativa.
  const saldos = new Map([
    [cena.contaId, 1_000_000n],
    [await novaConta(cena.empresa, '0.00'), 0n],
  ]);
  const feitas = { simples: 0, multipla: 0, estorno: 0, repetido: 0 };
  return { cena, sorteio: sorteioDe(semente), titulos, saldos, lancadas: [], feitas };
}

/** Uma parcela com saldo de cada título do tipo, quitada em metade das vezes. */
function sortearItens({ sorteio, titulos }: Mundo, tipo: NaConta['tipo']): Item[] {
  const comSaldo = titulos.flatMap((titulo) => {
    const parcelas = [...titulo.baixado.keys()].filter((i) => (titulo.baixado[i] ?? CEM) < CEM);
    const parcela = sorteio.embaralhar(parcelas)[0];
    return titulo.tipo === tipo && parcela !== undefined ? [{ titulo, parcela }] : [];
  });
  return sorteio.embaralhar(comSaldo).map(({ titulo, parcela }) => {
    const falta = CEM - (titulo.baixado[parcela] ?? 0n);
    const parte = BigInt(sorteio.entre(1, Number(falta)));
    return { titulo, parcela, principal: sorteio.chance(50) ? falta : parte };
  });
}

/** A conta à parte anda com a movimentação, ou volta com o estorno dela: cada título sobe uma versão. */
function andar({ saldos }: Mundo, { contaId, valor, itens }: Lancada, sinal: 1n | -1n): void {
  saldos.set(contaId, (saldos.get(contaId) ?? 0n) + valor * sinal);
  for (const { titulo, parcela, principal } of itens) {
    titulo.baixado[parcela] = (titulo.baixado[parcela] ?? 0n) + principal * sinal;
    titulo.versao += 1;
  }
}

const comoLido = ({ gravado, versao }: NaConta): TituloDaCena => ({ ...gravado, versao });

/** Só o recebimento leva juros; o que se paga sai da conta. */
const jurosDe = (sorteio: Sorteio, tipo: NaConta['tipo']): bigint =>
  tipo === 'receber' ? BigInt(sorteio.entre(0, 500)) : 0n;
const naContaDe = (tipo: NaConta['tipo'], pago: bigint): bigint => (tipo === 'receber' ? pago : -pago);

async function baixar(mundo: Mundo): Promise<void> {
  const { cena: base, sorteio, saldos, feitas } = mundo;
  const tipo = sorteio.chance(60) ? 'pagar' : 'receber';
  const todos = sortearItens(mundo, tipo);
  const itens = sorteio.chance(50) ? todos : todos.slice(0, 1);
  const [primeiro] = itens;
  if (primeiro === undefined) return;
  const contaId = sorteio.embaralhar([...saldos.keys()])[0] ?? '';
  const cena = { ...base, contaId };
  const juros = jurosDe(sorteio, tipo);
  const pago = itens.reduce((soma, { principal }) => soma + principal, juros);
  const valor = naContaDe(tipo, pago);
  const dataEfetiva = '2026-12-14';
  const umaSo = itens.length === 1;
  feitas[umaSo ? 'simples' : 'multipla'] += 1;
  const daSimples = {
    parcelaId: parcelaDe(primeiro.titulo.gravado, primeiro.parcela),
    valorPago: reais(pago),
    juros: reais(juros),
    dataEfetiva,
  };
  const doLote = itens.map(({ titulo, parcela, principal }, i) =>
    pagando(comoLido(titulo), parcela, [principal, { juros: i === 0 ? juros : 0n }]),
  );
  const { baixa } = umaSo
    ? await pagarOk(cena, comoLido(primeiro.titulo), daSimples)
    : await baixarOk(cena, doLote, { dataEfetiva });
  const lancada = { id: baixa.id, contaId, valor, itens, estornada: false };
  mundo.lancadas.push(lancada);
  andar(mundo, lancada, 1n);
}

/** Qualquer uma: a já estornada é recusada, e a conta à parte não anda. */
async function estornarUma(mundo: Mundo): Promise<void> {
  const [sorteada] = mundo.sorteio.embaralhar(mundo.lancadas);
  if (sorteada === undefined) return;
  if (sorteada.estornada) {
    mundo.feitas.repetido += 1;
    expect(resultado(await pedirEstorno(mundo.cena, sorteada))).toBe('409 estorno_existente');
    return;
  }
  mundo.feitas.estorno += 1;
  await estornarOk(mundo.cena, sorteada.id);
  sorteada.estornada = true;
  andar(mundo, sorteada, -1n);
}

const situacaoDe = (baixado: bigint): string => {
  if (baixado === 0n) return 'aberta 0';
  return baixado === CEM ? `liquidada ${String(CEM)}` : `parcial ${String(baixado)}`;
};

async function conferir({ cena, titulos, saldos, feitas }: Mundo): Promise<void> {
  for (const [contaId, saldo] of saldos) expect(await centavosEm(contaId)).toBe(saldo);
  for (const { gravado, versao, baixado } of titulos) {
    const status = baixado.every((valor) => valor === CEM) ? 'liquidado' : 'aberto';
    const esperado = { status, versao, parcelas: baixado.map(situacaoDe) };
    expect(await noBanco(gravado.tituloId)).toMatchObject(esperado);
  }
  expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  expect(await movimentacoesNa(cena.empresa)).toBe(feitas.simples + feitas.multipla + feitas.estorno);
}

describe('RN-01, RN-04, RN-13: baixas e estornos em ordem sorteada', () => {
  const vistas: Mundo['feitas'][] = [];

  // Até 26 escritas por empresa: o limite é 30 por minuto.
  it.each([71, 72, 73, 74])('semente %i: o banco e a conta à parte terminam iguais', async (semente) => {
    const mundo = await novoMundo(semente);
    for (let n = 0; n < 26; n += 1) {
      const estorna = mundo.sorteio.chance(45);
      await (estorna ? estornarUma(mundo) : baixar(mundo));
    }
    await conferir(mundo);
    vistas.push(mundo.feitas);
  });

  it('o sorteio passou por tudo', () => {
    const total = (qual: keyof Mundo['feitas']): number => vistas.reduce((soma, v) => soma + v[qual], 0);
    expect(total('simples')).toBeGreaterThan(10);
    expect(total('multipla')).toBeGreaterThan(10);
    expect(total('estorno')).toBeGreaterThan(20);
    expect(total('repetido')).toBeGreaterThan(2);
  });
});

describe('50 títulos numa movimentação', () => {
  const RODADAS = 10;
  const CORTE_MS = 3_000;

  /** Paga e estorna dez vezes; devolve o tempo de cada estorno, do menor para o maior. */
  async function medir(principal: bigint, jaPago: bigint): Promise<number[]> {
    const cena = await cenaDePagamento({}, app);
    const contaId = await novaConta(cena.empresa, '100000.00');
    const daConta = { ...cena, contaId };
    const titulos: TituloDaCena[] = [];
    for (let n = 0; n < 50; n += 1) titulos.push(await novoTitulo(cena, { aprovado: false }));
    const lote = async (versoesAcima: number, valor: bigint): Promise<string> => {
      const lidos = titulos.map((t) => ({ ...t, versao: t.versao + versoesAcima }));
      return (
        await baixarOk(
          daConta,
          lidos.map((t) => pagando(t, 0, [valor])),
        )
      ).baixa.id;
    };
    if (jaPago > 0n) await lote(0, jaPago);
    const base = jaPago > 0n ? 1 : 0;
    const tempos: number[] = [];
    for (let rodada = 0; rodada < RODADAS; rodada += 1) {
      const id = await lote(base + rodada * 2, principal);
      const inicio = performance.now();
      const resposta: Response = await pedirEstorno(daConta, { id });
      tempos.push(Math.round(performance.now() - inicio));
      expect(resultado(resposta)).toBe('201');
    }
    expect(await centavosEm(contaId)).toBe(10_000_000n - 50n * jaPago);
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
    return tempos.sort((a, b) => a - b);
  }

  it.each([
    ['quitados, que reabrem', 100_000n, 0n],
    ['com outra baixa, uma parcela por vez', 20_000n, 1_000n],
  ])(
    '%s: a pior de dez rodadas fica abaixo do corte',
    async (_caso, principal, jaPago) => {
      const tempos = await medir(principal, jaPago);
      expect(tempos).toHaveLength(RODADAS);
      expect(tempos.at(-1), `ms: ${tempos.join(' ')}`).toBeLessThan(CORTE_MS);
    },
    180_000,
  );
});
