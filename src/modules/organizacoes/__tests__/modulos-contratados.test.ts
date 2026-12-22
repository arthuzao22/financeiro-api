import { describe, expect, it } from 'vitest';
import { ResolvedorDeAssinatura } from '../../../domain/assinaturas/resolvedor-de-assinatura.js';
import { Vigencia } from '../../../domain/assinaturas/vigencia.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Banco } from '../../../infra/db/banco.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { AprovacoesPendentesRepository } from '../repositories/aprovacoes-pendentes.repository.js';
import {
  AssinaturasDaEmpresaRepository,
  type CoberturaDaEmpresa,
} from '../repositories/assinaturas-da-empresa.repository.js';
import { ModulosDaEmpresaService } from '../services/modulos-da-empresa.service.js';

/** Vence em 10/01/2027, no fuso de São Paulo. */
const COBERTURA: CoberturaDaEmpresa = {
  fuso: 'America/Sao_Paulo',
  candidatas: [
    {
      titular: 'empresa',
      vigencia: Vigencia.deTextos('2027-01-01', '2027-01-10'),
      modulos: ['aprovacoes'],
      plano: { id: 'plano', codigo: 'pro', nome: 'Pro' },
      mensalidade: Dinheiro.zero(),
      diaVencimento: 5,
    },
  ],
};

class AssinaturasFalsas extends AssinaturasDaEmpresaRepository {
  override async lerCobertura(): Promise<CoberturaDaEmpresa | null> {
    return Promise.resolve(COBERTURA);
  }
}

describe('ModulosDaEmpresaService.contratadosNa (na transação de quem chama)', () => {
  it.each([
    ['2027-01-11T02:59:00.000Z', true],
    ['2027-01-11T03:00:00.000Z', false],
  ])('às %s o módulo da assinatura vale: %s (o dia é o da empresa)', async (agora, vale) => {
    const service = new ModulosDaEmpresaService({
      banco: new Banco('postgresql://inerte:1/nenhum'),
      assinaturas: new AssinaturasFalsas(),
      pendentes: new AprovacoesPendentesRepository(),
      resolvedor: new ResolvedorDeAssinatura(),
      agora: () => new Date(agora),
    });
    expect((await service.contratadosNa(txInerte(), 'empresa')).tem('aprovacoes')).toBe(vale);
  });
});
