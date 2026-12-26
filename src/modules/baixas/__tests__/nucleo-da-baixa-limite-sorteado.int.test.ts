// S6.6b (QA) · D82 f no Postgres real, com duas regras de aprovação: três lotes sorteados em sequência sobre os
// mesmos títulos. Cada um é aceito se e só se a conta refeita em `conta-do-limite.ts` o aceita, contando o que os
// anteriores gravaram, e o recusado é recusado também na ordem inversa.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inserirRegra, porPessoas } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { loteNaCena, pagando } from './apoio-do-lote.js';
import { type Pagamento, recusadosEm, recusaDe } from './apoio-do-nucleo.js';
import { comTeto, novaSala, reais, type Sala } from './apoio-do-teto.js';
import { gravadoNa, novoTitulo, type TituloDaCena } from './cenario-da-rota-de-baixas.js';
import {
  encargosPertoDaBorda,
  type ItemNaConta,
  type ParcelaNaConta,
  recusadasNaConta,
  type Sorteio,
  sorteioDe,
  type TituloNaConta,
} from './conta-do-limite.js';

const app = novaApp();
const REGRAS = [500_000n, 800_000n];
const SEMENTES = [11, 12, 13, 14, 15, 16, 17, 18];
const LOTES = 3;
let sala: Sala;

beforeAll(async () => {
  sala = await novaSala(app);
  const niveis = [porPessoas(1, 1, [sala.aprovadora.usuarioId])];
  await inserirRegra({ organizacaoId: sala.empresa, valorMinimo: '8000.00', niveis });
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** O título gravado e a conta dele, que anda junto. */
interface Par {
  readonly titulo: TituloDaCena;
  readonly conta: TituloNaConta;
}

const somaDe = (valores: readonly bigint[]): bigint => valores.reduce((soma, valor) => soma + valor, 0n);

async function sortearPar(sorteio: Sorteio): Promise<Par> {
  const total = sorteio.um([500_000n, 800_000n, 800_000n]) - BigInt(sorteio.entre(-3, 9_000));
  const [aprovado, terco] = [sorteio.chance(35), total / 3n];
  const vencidas = [sorteio.chance(50), sorteio.chance(50), sorteio.chance(50)];
  const valores = [total - terco * 2n, terco, terco];
  const titulo = await novoTitulo(sala, {
    total: reais(total),
    aprovado,
    parcelas: valores.map((valor, i) => ({
      valor: reais(valor),
      vencimento: vencidas[i] === true ? '2026-12-01' : '2026-12-10',
      multaPct: '2',
    })),
  });
  const teto = sorteio.chance(50) ? BigInt(sorteio.entre(5_000, 20_000)) : 0n;
  if (teto > 0n) await comTeto(sala, titulo, { teto });
  const parcelas = valores.map((valor, i): ParcelaNaConta => {
    const vencida = vencidas[i] === true;
    return { id: titulo.parcelas[i] ?? '', valor, vencida, teto: i === 0 ? teto : 0n, pagas: [] };
  });
  return { titulo, conta: { id: titulo.tituloId, aprovado, parcelas } };
}

const folgaDe = ({ parcelas }: TituloNaConta): bigint => {
  const ocupado = somaDe(parcelas.flatMap(({ valor, pagas }) => [valor, ...pagas.map((p) => p.encargos)]));
  return (REGRAS.find((minimo) => minimo > ocupado) ?? ocupado) - ocupado;
};

/** Sempre parte do saldo: nenhuma parcela é liquidada, e o título segue aberto para o próximo lote. */
function sortearItens(sorteio: Sorteio, conta: TituloNaConta): ItemNaConta[] {
  const escolhidas = sorteio.embaralhar(conta.parcelas).slice(0, sorteio.entre(1, 3));
  return escolhidas.map((parcela) => {
    const principal = BigInt(sorteio.entre(1_000, 40_000));
    const encargos = encargosPertoDaBorda(sorteio, { parcela, principal, folga: folgaDe(conta) });
    return { titulo: conta.id, parcela: parcela.id, principal, encargos };
  });
}

function paraPagar(
  pares: readonly Par[],
  { titulo: id, parcela, principal, encargos }: ItemNaConta,
): Pagamento {
  const titulo = pares.find((par) => par.conta.id === id)?.titulo;
  if (titulo === undefined) throw new Error('item sem o título');
  const partes = { multa: encargos / 2n, juros: encargos - encargos / 2n };
  return pagando(titulo, titulo.parcelas.indexOf(parcela), [principal, partes]);
}

const recusadas = async (itens: readonly Pagamento[]): Promise<string[]> => {
  const erro = await recusaDe(loteNaCena(sala, itens));
  const ids = recusadosEm(erro).map(({ parcelaId }) => String(parcelaId));
  if (erro !== null && ids.length === 0) throw erro;
  return ids.sort();
};

/** O par depois do lote aceito: a versão sobe uma vez, e a conta ganha as baixas. */
function comBaixas({ titulo, conta }: Par, itens: readonly ItemNaConta[]): Par {
  const parcelas = conta.parcelas.map((parcela) => {
    const pagas = itens.filter((item) => item.parcela === parcela.id);
    return { ...parcela, pagas: [...parcela.pagas, ...pagas] };
  });
  return { titulo: { ...titulo, versao: titulo.versao + 1 }, conta: { ...conta, parcelas } };
}

/** Sorteia e envia um lote; devolve os títulos como ficaram. */
async function umLote(sorteio: Sorteio, pares: readonly Par[]): Promise<readonly Par[]> {
  const contas = pares.map(({ conta }) => conta);
  const itens = contas.flatMap((conta) => sortearItens(sorteio, conta));
  const pedidos = sorteio.embaralhar(itens).map((item) => paraPagar(pares, item));
  const esperadas = recusadasNaConta(contas, itens, REGRAS);
  vistos.push(esperadas.length > 0 ? 'recusado' : 'aceito');
  if (esperadas.length === 0) {
    expect(await recusadas(pedidos)).toEqual([]);
    return pares.map((par) => comBaixas(par, itens));
  }
  const antes = await gravadoNa(sala);
  expect(await recusadas(pedidos)).toEqual(esperadas);
  expect(await recusadas(pedidos.toReversed())).toEqual(esperadas);
  expect(await gravadoNa(sala)).toEqual(antes);
  return pares;
}

const vistos: string[] = [];

describe('sorteio no banco: o lote e a conta do estado final decidem igual', () => {
  it.each(SEMENTES)('semente %i', async (semente) => {
    const sorteio = sorteioDe(semente);
    for (let rodada = 0; rodada < 3; rodada += 1) {
      let pares: readonly Par[] = [await sortearPar(sorteio), await sortearPar(sorteio)];
      for (let lote = 0; lote < LOTES; lote += 1) pares = await umLote(sorteio, pares);
    }
  });

  it('o sorteio passou pelos dois lados', () => {
    const quantos = (qual: string): number => vistos.filter((visto) => visto === qual).length;
    expect(quantos('aceito')).toBeGreaterThan(10);
    expect(quantos('recusado')).toBeGreaterThan(10);
  });
});
