import { describe, expect, it } from 'vitest';
import { montarNiveis } from '../montar-niveis.js';
import { nivelBloqueado, type SituacaoDosNiveis } from '../nivel-bloqueado.js';
import type { DadosDoNivel } from '../nivel.js';
import { aprovou, nivelDe, nivelDoPapel } from './apoio.js';

/** Elegíveis = as pessoas nomeadas, salvo quando informados por nível. */
const situacao = (
  dados: readonly DadosDoNivel[],
  outros: Partial<SituacaoDosNiveis> = {},
  elegiveis: readonly (readonly string[])[] = [],
): SituacaoDosNiveis => ({
  niveis: montarNiveis(dados).map((nivel, indice) => ({
    nivel,
    elegiveis: elegiveis[indice] ?? nivel.usuarioIds,
  })),
  criadorId: 'caio',
  editoresSensiveisIds: [],
  solicitantesIds: [],
  decisoes: [],
  ...outros,
});

const AB = ['ana', 'bia'];

describe('nivelBloqueado (RN-08, D60 d)', () => {
  it.each<[string, SituacaoDosNiveis, number | null]>([
    ['C27: a única aprovadora criou o título', situacao([nivelDe(1, ['ana'])], { criadorId: 'ana' }), 1],
    ['C28: Bia editou, mas Ana basta', situacao([nivelDe(1, AB)], { editoresSensiveisIds: ['bia'] }), null],
    ['C29: mínimo 2 e Bia editou', situacao([nivelDe(1, AB, 2)], { editoresSensiveisIds: ['bia'] }), 1],
    [
      'D64 n: Ana e Bia editaram e resta Davi',
      situacao([nivelDe(1, [...AB, 'davi'])], { editoresSensiveisIds: AB }),
      null,
    ],
    [
      'D64 n: Ana e Bia editaram e não resta ninguém',
      situacao([nivelDe(1, AB)], { editoresSensiveisIds: AB }),
      1,
    ],
    [
      'D74 d: Ana e Bia pediram o excesso e resta Davi',
      situacao([nivelDe(1, [...AB, 'davi'])], { solicitantesIds: AB }),
      null,
    ],
    ['D74 d: todos os aprovadores pediram', situacao([nivelDe(1, AB)], { solicitantesIds: AB }), 1],
    [
      'D73: quem pediu só faz falta no 2º nível',
      situacao([nivelDe(1, AB), nivelDe(2, ['davi'])], { solicitantesIds: ['davi'] }),
      2,
    ],
    [
      'D73: impedidos se somam: Ana criou, Bia editou e Davi pediu',
      situacao([nivelDe(1, [...AB, 'davi'])], {
        criadorId: 'ana',
        editoresSensiveisIds: ['bia'],
        solicitantesIds: ['davi'],
      }),
      1,
    ],
    ['C30: Ana sozinha nos dois níveis', situacao([nivelDe(1, ['ana']), nivelDe(2, ['ana'])]), 2],
    ['C31: Ana e Bia nos dois níveis', situacao([nivelDe(1, AB), nivelDe(2, AB)]), null],
    [
      'C32: C31 com o N1 aprovado por Ana: resta Bia',
      situacao([nivelDe(1, AB), nivelDe(2, AB)], { decisoes: [aprovou('ana')] }),
      null,
    ],
    ['C33: N1 {Ana, Bia}, N2 {Ana}: Bia fica no N1', situacao([nivelDe(1, AB), nivelDe(2, ['ana'])]), null],
    [
      'C34: C33 com o N1 aprovado por Ana',
      situacao([nivelDe(1, AB), nivelDe(2, ['ana'])], { decisoes: [aprovou('ana')] }),
      2,
    ],
    [
      'C35: cada nível se cumpre sozinho, mas juntos pedem 4 pessoas e há 3',
      situacao([nivelDe(1, AB, 2), nivelDe(2, [...AB, 'davi'], 2)]),
      2,
    ],
    ['C36: papel sem ninguém ativo', situacao([nivelDoPapel(1)]), 1],
    ['C36: papel com uma pessoa ativa', situacao([nivelDoPapel(1)], {}, [['ana']]), null],
    [
      'C39: Ana aprovou o N1 e foi desativada: o N1 está cumprido',
      situacao([nivelDe(1, ['ana']), nivelDe(2, ['bia'])], { decisoes: [aprovou('ana')] }, [[], ['bia']]),
      null,
    ],
    [
      'C41: mínimo 2, Ana já aprovou: falta só uma vaga',
      situacao([nivelDe(1, AB, 2)], { decisoes: [aprovou('ana')] }),
      null,
    ],
    [
      'N1 pela metade: falta uma vaga e Bia ou Davi cobre o N2',
      situacao([nivelDe(1, [...AB, 'davi'], 2), nivelDe(2, AB)], { decisoes: [aprovou('ana')] }),
      null,
    ],
    [
      'N1 pela metade e N2 pedindo 2, com Ana já fora',
      situacao([nivelDe(1, [...AB, 'davi'], 2), nivelDe(2, AB, 2)], { decisoes: [aprovou('ana')] }),
      2,
    ],
    [
      'N1 pela metade e Davi editor: só Bia para duas vagas',
      situacao([nivelDe(1, [...AB, 'davi'], 2), nivelDe(2, ['bia', 'davi'])], {
        decisoes: [aprovou('ana')],
        editoresSensiveisIds: ['davi'],
      }),
      2,
    ],
    [
      'remaneja em cadeia: N3 {Ana} empurra Ana para Bia e Bia para Davi',
      situacao([nivelDe(1, AB), nivelDe(2, ['bia', 'davi']), nivelDe(3, ['ana'])]),
      null,
    ],
    [
      'devolve o menor nível, mesmo com outro bloqueado depois',
      situacao([nivelDe(1, ['bia']), nivelDe(2, ['caio']), nivelDe(3, ['caio'])]),
      2,
    ],
  ])('%s', (_caso, dados, esperado) => {
    expect(nivelBloqueado(dados)).toBe(esperado);
  });
});

/** Uma vaga de cada vez, tenta toda pessoa livre: lento e obviamente certo. */
function cabem(vagas: readonly (readonly string[])[], usadas: readonly string[] = []): boolean {
  const [vaga, ...resto] = vagas;
  if (vaga === undefined) return true;
  return vaga.some((pessoa) => !usadas.includes(pessoa) && cabem(resto, [...usadas, pessoa]));
}

interface Caso {
  readonly minimo: number;
  readonly elegiveis: readonly string[];
}

function porForcaBruta(casos: readonly Caso[]): number | null {
  const vagas = casos.map(({ minimo, elegiveis }) => Array.from({ length: minimo }, () => elegiveis));
  const indice = casos.findIndex((_, ate) => !cabem(vagas.slice(0, ate + 1).flat()));
  return indice === -1 ? null : indice + 1;
}

const subconjuntos = (pessoas: readonly string[]): string[][] =>
  Array.from({ length: 2 ** pessoas.length }, (_, mascara) =>
    pessoas.filter((_pessoa, bit) => Math.floor(mascara / 2 ** bit) % 2 === 1),
  );

const casosDe = (pessoas: readonly string[], minimos: readonly number[]): Caso[] =>
  minimos.flatMap((minimo) => subconjuntos(pessoas).map((elegiveis) => ({ minimo, elegiveis })));

/** Todas as sequências de `quantidade` níveis. */
function sequencias(casos: readonly Caso[], quantidade: number): Caso[][] {
  if (quantidade === 0) return [[]];
  const menores = sequencias(casos, quantidade - 1);
  return casos.flatMap((caso) => menores.map((resto) => [caso, ...resto]));
}

function diverge(casos: readonly Caso[]): boolean {
  const dados = casos.map(({ minimo }, indice) => nivelDoPapel(indice + 1, minimo));
  const elegiveis = casos.map((caso) => caso.elegiveis);
  return nivelBloqueado(situacao(dados, {}, elegiveis)) !== porForcaBruta(casos);
}

describe('nivelBloqueado × busca exaustiva', () => {
  it.each([
    ['3 níveis, 3 pessoas, mínimos 1 e 2', ['a', 'b', 'c'], [1, 2], 3, 4096],
    ['2 níveis, 4 pessoas, mínimos 1 a 3', ['a', 'b', 'c', 'd'], [1, 2, 3], 2, 2304],
  ])('%s', (...caso) => {
    const [, pessoas, minimos, quantidade, total] = caso;
    const todas = sequencias(casosDe(pessoas, minimos), quantidade);
    expect(todas).toHaveLength(total);
    expect(todas.filter(diverge)).toEqual([]);
  });
});
