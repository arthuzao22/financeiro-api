import { describe, expect, it, vi } from 'vitest';
import { EncerramentoPorGrupo } from '../../../domain/assinaturas/encerramento-por-grupo.js';
import { Encerramento } from '../../../domain/assinaturas/encerramento.js';
import { NovaVigencia } from '../../../domain/assinaturas/nova-vigencia.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import { Banco } from '../../../infra/db/banco.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { AssinaturaDaPlataformaMapper } from '../mappers/assinatura-da-plataforma.mapper.js';
import { AssinaturasDaPlataformaRepository } from '../repositories/assinaturas-da-plataforma.repository.js';
import { AssinaturasDaPlataformaService } from '../services/assinaturas-da-plataforma.service.js';
import type { EntradaNovaAssinatura } from '../validators/nova-assinatura.validator.js';

/** A proteção foi chamada: nada depois dela roda. */
const PROTEGIDO = new Error('protegido');
const protegendo = vi.fn(async (): Promise<never> => Promise.reject(PROTEGIDO));

/** 10/01/2027 12:00 em UTC; em UTC+14 já é dia 11. */
async function criar(tipo: 'empresa' | 'grupo', entrada: Partial<EntradaNovaAssinatura>): Promise<unknown> {
  const banco = new Banco('postgresql://inerte:1/nenhum');
  vi.spyOn(banco, 'comAdmin').mockImplementation(async (_admin, operacao) => operacao(txInerte()));
  const assinaturas = new AssinaturasDaPlataformaRepository();
  vi.spyOn(assinaturas, 'empresa').mockResolvedValue(null);
  vi.spyOn(assinaturas, 'grupo').mockResolvedValue(null);
  const service = new AssinaturasDaPlataformaService({
    banco,
    assinaturas,
    novaVigencia: new NovaVigencia(),
    encerramento: new Encerramento(),
    encerramentoPorGrupo: new EncerramentoPorGrupo(),
    retirada: { protegendo },
    mapper: new AssinaturaDaPlataformaMapper(),
    auditor: new Auditor(),
    agora: () => new Date('2027-01-10T12:00:00.000Z'),
  });
  return service.criar({
    admin: { usuarioId: 'admin' },
    origem: { ip: null, userAgent: null, requestId: 'req' },
    titular: { tipo, id: 'titular' },
    entrada: { planoId: 'plano', modulosExtra: [], observacoes: null, ...entrada },
  });
}

describe('Assinatura nova: só a que pode tirar `aprovacoes` hoje pega a trava do módulo', () => {
  it.each(['empresa', 'grupo'] as const)('%s, sem início (hoje): protegida no escopo dela', async (tipo) => {
    protegendo.mockClear();
    await expect(criar(tipo, {})).rejects.toBe(PROTEGIDO);
    expect(protegendo).toHaveBeenCalledWith(expect.anything(), { tipo, id: 'titular' }, expect.any(Function));
  });

  it.each(['2027-01-10', '2027-01-11'])(
    'início em %s, que já é hoje em algum fuso: protegida',
    async (de) => {
      await expect(criar('empresa', { vigenteDe: de })).rejects.toBe(PROTEGIDO);
    },
  );

  it.each<[string, Partial<EntradaNovaAssinatura>]>([
    ['início futuro em qualquer fuso', { vigenteDe: '2027-01-12' }],
    ['`aprovacoes` nos extras', { modulosExtra: ['aprovacoes'] }],
  ])('%s: segue sem a trava', async (_caso, entrada) => {
    await expect(criar('empresa', entrada)).rejects.toMatchObject({ codigo: 'nao_encontrado' });
  });
});
