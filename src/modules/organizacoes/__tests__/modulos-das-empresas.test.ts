import { describe, expect, it } from 'vitest';
import { ResolvedorDeAssinatura } from '../../../domain/assinaturas/resolvedor-de-assinatura.js';
import { Vigencia } from '../../../domain/assinaturas/vigencia.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import type { CandidataDaEmpresa } from '../repositories/coberturas-das-empresas.repository.js';
import { ModulosDasEmpresasService } from '../services/modulos-das-empresas.service.js';

/** Assinatura com `aprovacoes`, válida só em 10/01/2027, no fuso de São Paulo. */
function candidata(dados: Partial<CandidataDaEmpresa> & { organizacaoId: string }): CandidataDaEmpresa {
  return {
    fuso: 'America/Sao_Paulo',
    titular: 'empresa',
    vigencia: Vigencia.deTextos('2027-01-10', '2027-01-10'),
    modulos: ['aprovacoes'],
    ...dados,
  };
}

async function comAprovacoes(candidatas: CandidataDaEmpresa[], agora: string): Promise<string[]> {
  const service = new ModulosDasEmpresasService({
    coberturas: { ler: async () => Promise.resolve(candidatas) },
    resolvedor: new ResolvedorDeAssinatura(),
    agora: () => new Date(agora),
  });
  const consulta = { modulo: 'aprovacoes', organizacaoIds: ['a', 'b'] } as const;
  return [...(await service.comModulo(txInerte(), consulta))];
}

describe('ModulosDasEmpresasService.comModulo', () => {
  it('cada empresa no hoje do seu fuso; sem candidata, sem o módulo', async () => {
    const emManaus = candidata({ organizacaoId: 'b', fuso: 'America/Manaus' });
    const lidas = [candidata({ organizacaoId: 'a' }), emManaus];
    expect(await comAprovacoes(lidas, '2027-01-10T12:00:00.000Z')).toEqual(['a', 'b']);
    expect(await comAprovacoes(lidas, '2027-01-11T03:30:00.000Z')).toEqual(['b']);
    expect(await comAprovacoes([emManaus], '2027-01-10T12:00:00.000Z')).toEqual(['b']);
  });

  it('a assinatura do grupo prevalece sobre a própria (RN-23)', async () => {
    const lidas = [
      candidata({ organizacaoId: 'a' }),
      candidata({ organizacaoId: 'a', titular: 'grupo', modulos: ['cobranca'] }),
      candidata({ organizacaoId: 'b', modulos: [] }),
      candidata({ organizacaoId: 'b', titular: 'grupo' }),
    ];
    expect(await comAprovacoes(lidas, '2027-01-10T12:00:00.000Z')).toEqual(['b']);
  });
});
