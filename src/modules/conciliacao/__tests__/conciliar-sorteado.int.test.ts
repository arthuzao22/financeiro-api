// S7.7a (QA) · RN-20 contra uma conta de referência: lados sorteados com semente fixa, com sinais misturados, centavos,
// somas zero e diferenças de um centavo. A referência só soma inteiros, sem usar `Dinheiro` nem o SQL da rota.
import { afterAll, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { movimentacaoDe, situacaoDe } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Sorteio, sorteioDe } from '../../baixas/__tests__/conta-do-limite.js';
import {
  auditoriasDaConciliacao,
  conciliadaDe,
  conciliar,
  type Lados,
  linhas,
  recusada,
} from './apoio-da-conciliacao.js';
import { type Cena, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';
import { vezes } from './carga-direta.js';

const app = novaApp();
const CASOS = 14;

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const soma = (valores: readonly bigint[]): bigint => valores.reduce((total, valor) => total + valor, 0n);

/** Centavos em decimal, com sinal, por texto. */
function reais(centavos: bigint): string {
  const digitos = String(centavos < 0n ? -centavos : centavos).padStart(3, '0');
  return `${centavos < 0n ? '-' : ''}${digitos.slice(0, -2)}.${digitos.slice(-2)}`;
}

const lado = (valores: readonly bigint[]): object => ({
  entradas: reais(soma(valores.filter((valor) => valor > 0n))),
  saidas: reais(-soma(valores.filter((valor) => valor < 0n))),
});

/** De um centavo a R$ 900.000,00, com qualquer sinal, nunca zero. */
function valorDe({ um, entre, chance }: Sorteio): bigint {
  const tamanho = um([9, 999, 100_000, 90_000_000]);
  return BigInt(entre(1, tamanho)) * (chance(50) ? 1n : -1n);
}

/** Outros valores, tantos quantos o sorteio der, com esta soma. */
function comASoma(s: Sorteio, total: bigint): bigint[] {
  const valores = vezes(s.entre(0, 4), () => valorDe(s));
  const falta = total - soma(valores);
  if (falta !== 0n) return s.embaralhar([...valores, falta]);
  return valores.length > 0 ? valores : [1n, -1n];
}

interface Sorteado {
  readonly doExtrato: bigint[];
  readonly doLivro: bigint[];
}

const DIFERENCAS = [0n, 0n, 0n, 1n, -1n, 100n] as const;

/** Um a cada três tem o extrato somando zero. */
function sortear(s: Sorteio, caso: number): Sorteado {
  const livre = vezes(s.entre(1, 5), () => valorDe(s));
  const doExtrato = caso % 3 === 0 ? comASoma(s, 0n) : livre;
  return { doExtrato, doLivro: comASoma(s, soma(doExtrato) + s.um(DIFERENCAS)) };
}

async function gravar(cena: Cena, { doExtrato, doLivro }: Sorteado): Promise<Lados> {
  const movs: string[] = [];
  for (const valor of doLivro) movs.push(await movimentacaoDe(cena, reais(valor)));
  return { linhas: await linhas(cena, ...doExtrato), movs };
}

async function conferirIgual(cena: Cena, { doExtrato, doLivro }: Sorteado, lados: Lados): Promise<void> {
  const criada = conciliadaDe(await conciliar(cena, lados));
  const total = reais(soma(doExtrato));
  expect(criada).toMatchObject({ total, linhaIds: lados.linhas, movimentacaoIds: lados.movs });
  const itens = doExtrato.length + doLivro.length;
  expect(await situacaoDe(criada.id)).toEqual({ status: 'ativa', itens, ativos: itens });
  expect((await auditoriasDaConciliacao(cena.empresa)).at(-1)).toMatchObject({
    id: criada.id,
    depois: { total, extrato: lado(doExtrato), livro: lado(doLivro) },
  });
}

async function conferirDiferente(cena: Cena, { doExtrato, doLivro }: Sorteado, lados: Lados): Promise<void> {
  expect(await recusada(cena, lados)).toEqual({
    status: 422,
    codigo: 'conciliacao_soma_diferente',
    detalhes: {
      totalDoExtrato: reais(soma(doExtrato)),
      totalDoLivro: reais(soma(doLivro)),
      diferenca: reais(soma(doExtrato) - soma(doLivro)),
    },
  });
}

it.each([11, 2_026, 77_007])(
  'RN-20: a rota e a referência concordam, semente %i',
  async (semente) => {
    const s = sorteioDe(semente);
    const cena = await novaCenaDeConciliacao(app);
    const vistos = { iguais: 0, diferentes: 0, zero: 0 };
    for (let caso = 0; caso < CASOS; caso += 1) {
      const sorteado = sortear(s, caso);
      const lados = await gravar(cena, sorteado);
      const igual = soma(sorteado.doExtrato) === soma(sorteado.doLivro);
      await (igual ? conferirIgual : conferirDiferente)(cena, sorteado, lados);
      vistos[igual ? 'iguais' : 'diferentes'] += 1;
      if (igual && soma(sorteado.doExtrato) === 0n) vistos.zero += 1;
    }
    // O sorteio passou por tudo que o teste diz provar.
    for (const [quais, quantos] of Object.entries(vistos)) expect(quantos, quais).toBeGreaterThan(0);
  },
  60_000,
);
