import { describe, expect, it } from 'vitest';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { AppError } from '../../../shared/errors/index.js';
import { CondicoesDaRejeitadaRepository } from '../repositories/condicoes-da-rejeitada.repository.js';

const ID = '01980000-0000-7000-8000-000000000001';
const NIVEL = { ordem: 1, aprovacoesMinimas: 1, usuarioIds: [ID], papel: null };
const RETRATO = {
  id: ID,
  nome: 'Alçada',
  valorMinimo: '5000.00',
  valorMaximo: null,
  categoriaIds: [],
  centroDeCustoIds: [],
  niveis: [NIVEL],
};

async function ler(...linhas: readonly object[]): Promise<unknown> {
  const tx = txInerte();
  Object.assign(tx, { $queryRaw: async () => Promise.resolve(linhas) });
  return new CondicoesDaRejeitadaRepository().daUltima(tx, { organizacaoId: ID, tituloId: ID });
}

describe('S5.7 · condições da última rejeitada (D67 d)', () => {
  it('devolve a regra como era, pronta para o motor', async () => {
    expect(await ler({ status: 'rejeitada', regra_snapshot: RETRATO })).toMatchObject({
      id: ID,
      ativo: true,
      tipoTitulo: 'pagar',
      valorMaximo: null,
    });
  });

  it.each([
    ['sem solicitação', []],
    ['última não rejeitada', [{ status: 'aprovada', regra_snapshot: RETRATO }]],
    ['sem retrato', [{ status: 'rejeitada', regra_snapshot: null }]],
    ['retrato que não monta', [{ status: 'rejeitada', regra_snapshot: { ...RETRATO, niveis: [] } }]],
  ])('falha fechada, como defeito nosso e não recusa: %s', async (...[, linhas]) => {
    const erro: unknown = await ler(...linhas).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(Error);
    expect(erro).not.toBeInstanceOf(AppError);
  });
});
