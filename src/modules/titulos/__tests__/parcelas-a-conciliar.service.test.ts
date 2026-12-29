import { describe, expect, it, vi } from 'vitest';
import { RegraDeEncargos } from '../../../domain/titulos/regra-de-encargos.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { ParcelasAConciliarRepository } from '../repositories/parcelas-a-conciliar.repository.js';
import { ParcelasAConciliarService, type ParcelasDoAlvo } from '../services/parcelas-a-conciliar.service.js';

const data = DataDeNegocio.deTexto('2026-12-10');
const alvos = [1n, 2n, 3n].map((centavos) => ({ data, valor: Dinheiro.deCentavos(centavos) }));

/** Uma condição por item: o alvo e quantas parcelas. */
async function contar(...lidas: readonly (readonly [number, number])[]): Promise<readonly ParcelasDoAlvo[]> {
  const repositorio = new ParcelasAConciliarRepository();
  const linhas = lidas.map(([alvo, quantas], i) => ({
    alvo,
    quantas,
    chave: String(i),
    tipo: 'receber' as const,
    valor: Dinheiro.deCentavos(1n),
    valorBaixado: Dinheiro.zero(),
    vencimento: data,
    encargos: RegraDeEncargos.vazia(),
  }));
  vi.spyOn(repositorio, 'contar').mockResolvedValue(linhas);
  return new ParcelasAConciliarService(repositorio).contar(txInerte(), { organizacaoId: '', alvos }, 3);
}

const resumo = (lidas: readonly ParcelasDoAlvo[]): [string, boolean][] =>
  lidas.map(({ condicoes, cortadas }) => [condicoes.map(({ chave }) => chave).join(), cortadas]);

describe('contar', () => {
  it('uma lista por alvo; com mais parcelas que o máximo, avisa que não olhou todas', async () => {
    expect(resumo(await contar([0, 3], [2, 2], [2, 2]))).toEqual([
      ['0', false],
      ['', false],
      ['1,2', true],
    ]);
  });
});
