// S7.7c (QA) · o aceite contra o GET: em extratos sorteados com semente fixa, com muito empate, todo par
// `alta` da tela é aceito, e nenhum outro. A resposta do GET já é comparada com uma conta ingênua em
// `sugestoes-sorteadas.int.test.ts`.
import { randomUUID } from 'node:crypto';
import { afterAll, expect, it } from 'vitest';
import type { ParSugerido } from '../../../domain/conciliacao/pares-da-sugestao.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Sorteio, sorteioDe } from '../../baixas/__tests__/conta-do-limite.js';
import { ativasNa } from './apoio-da-conciliacao.js';
import { type Cena, emDezembro, type Item, novaCenaDeConciliacao, tudo } from './apoio-das-sugestoes.js';
import { aceitar, aceitasDe, aceiteRecusado, altasDe } from './apoio-do-aceite.js';
import {
  apagarTitulosDiretos,
  type Carga,
  carregar,
  type LinhaCrua,
  novaLinha,
  novaMovimentacao,
  novaParcelaCrua,
  vezes,
} from './carga-direta.js';

const app = novaApp();
const MAXIMO = 100;

afterAll(async () => {
  await apagarTitulosDiretos();
  await encerrarTudo();
  await encerrarPools();
}, 60_000);

/** Poucos valores em dez dias, e quase todas as linhas saem de um lançamento ou parcela: há de tudo. */
function sortear({ entre, um, chance }: Sorteio, pessoaId: string): Carga {
  const valores = vezes(150, (i) => 1_000 + i * 37);
  const centavos = (): number => (chance(65) ? -1 : 1) * (valores[entre(0, 149)] ?? 1_000);
  const data = (): string => emDezembro(entre(5, 15));
  const textos = ['PIX', 'PIX PADARIA AZUL', 'Pix enviado - Padaria do Bairro Azul'] as const;
  const movimentacoes = vezes(80, () => {
    const valor = centavos();
    const deBaixa = chance(40);
    const tipo = valor < 0 ? 'pagamento' : 'recebimento';
    const conciliada = chance(10);
    const base = novaMovimentacao({ centavos: valor, data: data(), conciliada });
    return deBaixa ? { ...base, tipo, pessoaId } : base;
  });
  const estornos = movimentacoes
    .filter(() => chance(10))
    .map((m) =>
      novaMovimentacao({ ...m, id: randomUUID(), centavos: -m.centavos, tipo: 'estorno', estornoDe: m.id }),
    );
  const parcelas = vezes(25, () => {
    const valor = centavos();
    const tipo = valor < 0 ? 'pagar' : 'receber';
    return novaParcelaCrua({ pessoaId, tipo, valor: Math.abs(valor), vencimento: data() });
  });
  const modelos = [
    ...movimentacoes,
    ...parcelas.map(({ tipo, valor, vencimento }) => ({
      centavos: tipo === 'pagar' ? -valor : valor,
      data: vencimento,
    })),
  ];
  const extrato = vezes(90, () => {
    const situacao = um<LinhaCrua['situacao']>([
      'pendente',
      'pendente',
      'pendente',
      'pendente',
      'conciliada',
      'anulada',
    ]);
    const modelo = chance(75) ? modelos[entre(0, modelos.length - 1)] : undefined;
    const [valor, dia] = [modelo?.centavos ?? centavos(), modelo?.data ?? data()];
    return novaLinha({ centavos: valor, data: dia, descricao: um(textos), situacao });
  });
  return { movimentacoes: [...movimentacoes, ...estornos], parcelas, linhas: extrato };
}

const chaveDo = ({ linhaId, movimentacaoId }: ParSugerido): string => `${linhaId} ${movimentacaoId}`;

/** Um lote não repete linha nem movimentação: cada par vai no primeiro em que cabe. */
function emLotes(pares: readonly ParSugerido[]): ParSugerido[][] {
  const lotes: ParSugerido[][] = [];
  for (const par of pares) {
    const cabe = (lote: readonly ParSugerido[]): boolean =>
      lote.length < MAXIMO &&
      lote.every((p) => p.linhaId !== par.linhaId && p.movimentacaoId !== par.movimentacaoId);
    const lote = lotes.find(cabe);
    if (lote === undefined) lotes.push([par]);
    else lote.push(par);
  }
  return lotes;
}

/** Tudo que não é `alta`: as `media`, as parcelas e, para cada linha gravada, uma movimentação qualquer. */
function outrosPares(s: Sorteio, { linhas, movimentacoes }: Carga, itens: readonly Item[]): ParSugerido[] {
  const altas = new Set(altasDe(itens).map(chaveDo));
  const daTela = itens.flatMap(({ linha, sugestoes }) =>
    sugestoes.map(({ id }) => ({ linhaId: linha.id, movimentacaoId: id })),
  );
  const soltos = linhas.map(({ id: linhaId, centavos }) => {
    const mesmoValor = movimentacoes.filter((m) => m.centavos === centavos);
    const de = mesmoValor.length > 0 ? mesmoValor : movimentacoes;
    return { linhaId, movimentacaoId: de[s.entre(0, de.length - 1)]?.id ?? '' };
  });
  const unicos = new Map([...daTela, ...soltos].map((par) => [chaveDo(par), par]));
  return [...unicos.values()].filter((par) => !altas.has(chaveDo(par)));
}

interface Separados {
  readonly altas: readonly ParSugerido[];
  readonly outros: readonly ParSugerido[];
}

/** Cada lote de recusáveis vai com as altas que couberem no meio: voltam só os recusáveis, em ordem. */
async function recusarTodos(cena: Cena, s: Sorteio, pares: Separados): Promise<number> {
  const naoAlta = new Set(pares.outros.map(chaveDo));
  const lotes = emLotes(pares.outros);
  for (const lote of lotes) {
    const livres = pares.altas.filter(
      (alta) => !lote.some((p) => p.linhaId === alta.linhaId || p.movimentacaoId === alta.movimentacaoId),
    );
    const corpo = s.embaralhar([...lote, ...livres.slice(0, MAXIMO - lote.length)]);
    const esperados = corpo.filter((par) => naoAlta.has(chaveDo(par)));
    expect(await aceiteRecusado(cena, corpo)).toEqual({
      status: 422,
      codigo: 'sugestao_mudou',
      detalhes: { pares: esperados },
    });
  }
  return lotes.length;
}

it.each([7, 2_026, 90_210])(
  'RN-19: o aceite concorda com o GET, semente %i',
  async (semente) => {
    const cena = await novaCenaDeConciliacao(app);
    const s = sorteioDe(semente);
    const carga = sortear(s, cena.pessoaId);
    await carregar(cena, carga);
    const { itens } = await tudo(cena, 50);
    const altas = altasDe(itens);
    const outros = outrosPares(s, carga, itens);
    const parcelas = new Set(carga.parcelas.map(({ id }) => id));
    // O sorteio alcançou o que o teste diz provar.
    expect(altas.length).toBeGreaterThan(8);
    expect(
      itens.flatMap(({ sugestoes }) => sugestoes).filter((x) => x.confianca === 'media').length,
    ).toBeGreaterThan(8);
    expect(outros.filter(({ movimentacaoId }) => parcelas.has(movimentacaoId)).length).toBeGreaterThan(4);

    const lotes = await recusarTodos(cena, s, { altas, outros });
    process.stdout.write(
      `altas ${String(altas.length)}, outros ${String(outros.length)}, lotes ${String(lotes)}\n`,
    );
    const antes = await ativasNa(cena.empresa);
    expect(aceitasDe(await aceitar(cena, s.embaralhar(altas)))).toHaveLength(altas.length);
    expect(await ativasNa(cena.empresa)).toBe(antes + altas.length);
  },
  120_000,
);
