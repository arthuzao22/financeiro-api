import { describe, expect, it } from 'vitest';
import { ErroRegra } from '../../errors/index.js';
import { ConjuntoDeRegras } from '../conjunto-de-regras.js';
import type { Regra } from '../regra.js';

interface Contexto {
  readonly valor: number;
}

function regra(nome: string, chamadas: string[], falha?: ErroRegra): Regra<Contexto> {
  return {
    verificar: async (): Promise<void> => {
      await Promise.resolve();
      chamadas.push(nome);
      if (falha) throw falha;
    },
  };
}

describe('ConjuntoDeRegras', () => {
  it('chama todas as regras, em ordem, quando nenhuma falha', async () => {
    const chamadas: string[] = [];
    const conjunto = new ConjuntoDeRegras([regra('a', chamadas), regra('b', chamadas), regra('c', chamadas)]);

    await expect(conjunto.verificar({ valor: 1 })).resolves.toBeUndefined();
    expect(chamadas).toEqual(['a', 'b', 'c']);
  });

  it('para na primeira que falha e propaga o erro dela', async () => {
    const chamadas: string[] = [];
    const primeira = new ErroRegra('primeira_falha');
    const conjunto = new ConjuntoDeRegras([
      regra('a', chamadas),
      regra('b', chamadas, primeira),
      regra('c', chamadas, new ErroRegra('segunda_falha')),
    ]);

    await expect(conjunto.verificar({ valor: 1 })).rejects.toBe(primeira);
    expect(chamadas).toEqual(['a', 'b']);
  });

  it('repassa o contexto a cada regra', async () => {
    const vistos: number[] = [];
    const registrar: Regra<Contexto> = {
      verificar: (contexto) => {
        vistos.push(contexto.valor);
        return Promise.resolve();
      },
    };

    await new ConjuntoDeRegras([registrar, registrar]).verificar({ valor: 7 });
    expect(vistos).toEqual([7, 7]);
  });

  it('conjunto vazio passa', async () => {
    await expect(new ConjuntoDeRegras<Contexto>([]).verificar({ valor: 1 })).resolves.toBeUndefined();
  });
});
