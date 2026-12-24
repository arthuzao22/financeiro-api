import { describe, expect, it } from 'vitest';
import type { EmpresaComPendentes } from '../repositories/titulos-aguardando.repository.js';
import { RetiradaDoModuloService } from '../services/retirada-do-modulo.service.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';

const ESCOPO = { tipo: 'plano', id: 'plano' } as const;

interface Cena {
  readonly pendentes: readonly EmpresaComPendentes[];
  /** Quem tem o módulo antes e depois da escrita. */
  readonly antes: readonly string[];
  readonly depois: readonly string[];
}

/** O service com vizinhos falsos e a ordem em que cada passo rodou. */
function montar(cena: Cena): { readonly service: RetiradaDoModuloService; readonly passos: string[] } {
  const passos: string[] = [];
  const passo = async <T>(nome: string, valor: T): Promise<T> => {
    passos.push(nome);
    return Promise.resolve(valor);
  };
  const service = new RetiradaDoModuloService({
    trava: {
      comExclusiva: async (_tx, acao) => {
        await passo('trava', undefined);
        return acao();
      },
    },
    aguardando: { contar: async () => passo('contar', [...cena.pendentes]) },
    modulos: {
      comModulo: async (_tx, { organizacaoIds }) => {
        const agora = passos.includes('escrita') ? cena.depois : cena.antes;
        const comModulo = new Set(organizacaoIds.filter((id) => agora.includes(id)));
        return passo(`modulos:${organizacaoIds.join(',')}`, comModulo);
      },
    },
  });
  return { service, passos };
}

async function rodar(cena: Cena): Promise<{ readonly resultado: string; readonly passos: string[] }> {
  const { service, passos } = montar(cena);
  const resultado = await service.protegendo(txInerte(), ESCOPO, async () => {
    passos.push('escrita');
    return Promise.resolve('feito');
  });
  return { resultado, passos };
}

const empresa = (organizacaoId: string, titulos = 1, excessos = 0): EmpresaComPendentes => ({
  organizacaoId,
  titulos,
  excessos,
});

describe('RetiradaDoModuloService.protegendo', () => {
  it('trava, lê quem tem pendente e módulo, escreve e só então compara', async () => {
    const { resultado, passos } = await rodar({ pendentes: [empresa('a')], antes: ['a'], depois: ['a'] });
    expect(resultado).toBe('feito');
    expect(passos).toEqual(['trava', 'contar', 'modulos:a', 'escrita', 'modulos:a']);
  });

  it('sem título aguardando, não lê módulos', async () => {
    const { passos } = await rodar({ pendentes: [], antes: ['a'], depois: [] });
    expect(passos).toEqual(['trava', 'contar', 'escrita']);
  });

  it('quem já estava sem o módulo não impede a mudança', async () => {
    const { resultado, passos } = await rodar({ pendentes: [empresa('a', 3)], antes: [], depois: [] });
    expect(resultado).toBe('feito');
    expect(passos).toEqual(['trava', 'contar', 'modulos:a', 'escrita']);
  });

  it('recusa com os títulos e os excessos só das empresas que perderam o módulo', async () => {
    const pendentes = [empresa('a', 5, 9), empresa('b', 3, 4), empresa('c', 2), empresa('d', 1, 1)];
    const cena = { pendentes, antes: ['a', 'b', 'c'], depois: ['a'] };
    await expect(rodar(cena)).rejects.toMatchObject({
      status: 409,
      codigo: 'titulos_aguardando_aprovacao',
      detalhes: {
        titulos: 5,
        excessos: 4,
        quantidadeDeEmpresas: 2,
        empresas: [empresa('b', 3, 4), empresa('c', 2)],
        haMais: false,
      },
    });
  });

  it.each([
    [20, false],
    [21, true],
  ])('com %i empresas, lista até 20 e haMais é %s', async (quantas, haMais) => {
    const pendentes = Array.from({ length: quantas }, (_, indice) => empresa(`empresa-${String(indice)}`, 2));
    const cena = { pendentes, antes: pendentes.map((uma) => uma.organizacaoId), depois: [] };
    await expect(rodar(cena)).rejects.toMatchObject({
      detalhes: {
        titulos: quantas * 2,
        excessos: 0,
        quantidadeDeEmpresas: quantas,
        empresas: pendentes.slice(0, 20),
        haMais,
      },
    });
  });

  it('o erro da escrita passa como veio', async () => {
    const { service } = montar({ pendentes: [empresa('a')], antes: ['a'], depois: [] });
    const falha = new Error('da escrita');
    const escrita = async (): Promise<never> => Promise.reject(falha);
    await expect(service.protegendo(txInerte(), ESCOPO, escrita)).rejects.toBe(falha);
  });
});
