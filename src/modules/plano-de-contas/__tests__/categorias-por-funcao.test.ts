import { describe, expect, it, vi } from 'vitest';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import type { CategoriaDaFuncao } from '../repositories/categorias-por-funcao.repository.js';
import { CategoriasPorFuncaoService } from '../services/categorias-por-funcao.service.js';

const juros: CategoriaDaFuncao = {
  id: 'c-juros',
  funcao: 'juros_pagos',
  natureza: 'financeira',
  analitica: true,
  ativo: true,
};

function servico(lidas: readonly CategoriaDaFuncao[]): {
  readonly service: CategoriasPorFuncaoService;
  readonly travar: ReturnType<typeof vi.fn>;
} {
  const travar = vi.fn(async () => Promise.resolve([...lidas]));
  return { service: new CategoriasPorFuncaoService({ travar }), travar };
}

describe('CategoriasPorFuncaoService', () => {
  it('devolve o id por função', async () => {
    const { service } = servico([juros]);
    const ids = await service.travar(txInerte(), { organizacaoId: 'e1', funcoes: ['juros_pagos'] });
    expect([...ids]).toEqual([['juros_pagos', 'c-juros']]);
  });

  it('sem encargos não consulta', async () => {
    const { service, travar } = servico([]);
    expect((await service.travar(txInerte(), { organizacaoId: 'e1', funcoes: [] })).size).toBe(0);
    expect(travar).not.toHaveBeenCalled();
  });

  const defeitos: [string, CategoriaDaFuncao[]][] = [
    ['ausente', []],
    ['inativa', [{ ...juros, ativo: false }]],
    ['sintética', [{ ...juros, analitica: false }]],
    ['de outra natureza', [{ ...juros, natureza: 'receita' }]],
  ];
  it.each(defeitos)('%s → erro interno com a empresa e a função', async (_caso, lidas) => {
    const { service } = servico(lidas);
    const erro = service.travar(txInerte(), { organizacaoId: 'e1', funcoes: ['juros_pagos'] });
    await expect(erro).rejects.toThrow('Empresa e1 sem categoria válida para: juros_pagos.');
    await expect(erro).rejects.not.toHaveProperty('status');
  });
});
