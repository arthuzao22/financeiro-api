import { describe, expect, it, type MockInstance, vi } from 'vitest';
import { ResolvedorDeAssinatura } from '../../../domain/assinaturas/resolvedor-de-assinatura.js';
import { Vigencia } from '../../../domain/assinaturas/vigencia.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Banco } from '../../../infra/db/banco.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { AprovacoesPendentesRepository } from '../repositories/aprovacoes-pendentes.repository.js';
import { AssinaturasDaEmpresaRepository } from '../repositories/assinaturas-da-empresa.repository.js';
import { ModulosDaEmpresaService } from '../services/modulos-da-empresa.service.js';

const ATOR = { usuarioId: 'usuario', organizacaoId: 'empresa' };

interface Cena {
  readonly service: (agora: string) => ModulosDaEmpresaService;
  readonly existem: MockInstance<AprovacoesPendentesRepository['existem']>;
}

/** Assinatura com estes módulos até 10/01/2027 e a empresa com ou sem título aguardando. */
function montar(modulos: readonly string[], aguardando: boolean): Cena {
  const banco = new Banco('postgresql://inerte:1/nenhum');
  vi.spyOn(banco, 'comTenant').mockImplementation(async (_ator, operacao) => operacao(txInerte()));
  const assinaturas = new AssinaturasDaEmpresaRepository();
  const assinatura = {
    titular: 'empresa' as const,
    vigencia: Vigencia.deTextos('2027-01-01', '2027-01-10'),
    modulos,
    plano: { id: 'plano', codigo: 'pro', nome: 'Pro' },
    mensalidade: Dinheiro.zero(),
    diaVencimento: 5,
  };
  vi.spyOn(assinaturas, 'lerCobertura').mockResolvedValue({
    fuso: 'America/Sao_Paulo',
    candidatas: [assinatura],
  });
  const pendentes = new AprovacoesPendentesRepository();
  const existem = vi.spyOn(pendentes, 'existem').mockResolvedValue(aguardando);
  const service = (agora: string): ModulosDaEmpresaService =>
    new ModulosDaEmpresaService({
      banco,
      assinaturas,
      pendentes,
      resolvedor: new ResolvedorDeAssinatura(),
      agora: () => new Date(agora),
    });
  return { service, existem };
}

const VIGENTE = '2027-01-10T12:00:00.000Z';
const VENCIDA = '2027-01-11T12:00:00.000Z';

describe('ModulosDaEmpresaService.ativosDa (efetivo, D64 e)', () => {
  it('módulo contratado: vale sem consultar os títulos', async () => {
    const { service, existem } = montar(['aprovacoes'], false);
    expect((await service(VIGENTE).ativosDa(ATOR)).tem('aprovacoes')).toBe(true);
    expect(existem).not.toHaveBeenCalled();
  });

  it.each([
    [true, true],
    [false, false],
  ])('assinatura vencida com título aguardando = %s: aprovacoes vale = %s', async (aguardando, vale) => {
    const { service } = montar(['aprovacoes', 'cobranca'], aguardando);
    const ativos = await service(VENCIDA).ativosDa(ATOR);
    expect(ativos.tem('aprovacoes')).toBe(vale);
    expect(ativos.permite('titulos.aprovar')).toBe(vale);
    expect(ativos.tem('cobranca')).toBe(false);
  });

  it('o contratado, que decide a alçada do título novo, não conta os títulos', async () => {
    const { service } = montar(['aprovacoes'], true);
    expect((await service(VENCIDA).contratadosNa(txInerte(), 'empresa')).tem('aprovacoes')).toBe(false);
  });
});
