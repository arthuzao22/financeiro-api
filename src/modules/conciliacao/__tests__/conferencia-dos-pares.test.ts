// S7.7c · o que as rotas não conseguem produzir: linha e movimentação não mudam de valor, então a soma diferente
// entre a avaliação e a gravação só viria de um defeito nosso.
import { expect, it } from 'vitest';
import type { ItemAConciliar } from '../../../domain/conciliacao/lado-da-conciliacao.js';
import { centavos } from '../../../domain/titulos/__tests__/apoio.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { ConferenciaDosPares } from '../services/conferencia-dos-pares.js';

const item = (id: string, valor: number): ItemAConciliar => ({
  id,
  valor: centavos(valor),
  conciliado: false,
});
const PARES = [
  { linhaId: 'l1', movimentacaoId: 'm1' },
  { linhaId: 'l2', movimentacaoId: 'm2' },
  { linhaId: 'l3', movimentacaoId: 'm3' },
];

function conferenciaCom(valores: readonly number[], estornadas: string[] = []): ConferenciaDosPares {
  return new ConferenciaDosPares({
    conferencia: {
      exigirLivres: async () =>
        Promise.resolve({
          linhas: [item('l3', -300), item('l1', -100), item('l2', -200)].map((linha) => ({
            ...linha,
            anulada: false,
          })),
          movimentacoes: valores.map((valor, i) => item(`m${String(i + 1)}`, valor)),
        }),
    },
    livro: { estornadas: async () => Promise.resolve(estornadas) },
  });
}
const conferir = async (conferencia: ConferenciaDosPares): Promise<unknown> =>
  conferencia.conferir(txInerte(), 'empresa', { contaId: 'conta', pares: PARES });

it('cada par com os próprios valores, na ordem do pedido', async () => {
  const conferidos = await conferenciaCom([-100, -200, -300]).conferir(txInerte(), 'empresa', {
    contaId: 'conta',
    pares: PARES,
  });
  expect(conferidos.map(({ par }) => par)).toEqual(PARES);
  expect(conferidos.map(({ lados }) => lados.livro.total.paraDecimal())).toEqual(['-1.00', '-2.00', '-3.00']);
  expect(conferidos.map(({ lados }) => lados.extrato.total.paraDecimal())).toEqual([
    '-1.00',
    '-2.00',
    '-3.00',
  ]);
});

it('RN-20: a soma do lote é igual, mas dois pares não fecham', async () => {
  await expect(conferir(conferenciaCom([-200, -100, -300]))).rejects.toMatchObject({
    status: 422,
    codigo: 'conciliacao_soma_diferente',
    detalhes: { pares: PARES.slice(0, 2) },
  });
});

it('estornadas depois da avaliação: todas em detalhes, na ordem do pedido', async () => {
  await expect(conferir(conferenciaCom([-100, -200, -300], ['m3', 'm1']))).rejects.toMatchObject({
    status: 422,
    codigo: 'sugestao_mudou',
    detalhes: { pares: [PARES[0], PARES[2]] },
  });
});
