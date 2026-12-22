import { describe, expect, it, vi } from 'vitest';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import { Banco } from '../../../infra/db/banco.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { GrupoMapper } from '../mappers/grupo.mapper.js';
import { PlanoMapper } from '../mappers/plano.mapper.js';
import { GruposRepository } from '../repositories/grupos.repository.js';
import { PlanosRepository } from '../repositories/planos.repository.js';
import { GruposDaPlataformaService } from '../services/grupos-da-plataforma.service.js';
import { PlanosService } from '../services/planos.service.js';
import type { EntradaEditarPlano } from '../validators/editar-plano.validator.js';

/** A proteção foi chamada: nada depois dela roda. */
const PROTEGIDO = new Error('protegido');
const PEDIDO = {
  id: 'alvo',
  admin: { usuarioId: 'admin' },
  origem: { ip: null, userAgent: null, requestId: 'req' },
};

function bancoFalso(): Banco {
  const banco = new Banco('postgresql://inerte:1/nenhum');
  vi.spyOn(banco, 'comAdmin').mockImplementation(async (_admin, operacao) => operacao(txInerte()));
  return banco;
}

const protegendo = vi.fn(async (): Promise<never> => Promise.reject(PROTEGIDO));

describe('PATCH do plano: só a edição que pode tirar `aprovacoes` pega a trava do módulo', () => {
  async function editar(entrada: Partial<EntradaEditarPlano>): Promise<unknown> {
    const planos = new PlanosRepository();
    vi.spyOn(planos, 'obter').mockResolvedValue(null);
    const service = new PlanosService({
      banco: bancoFalso(),
      planos,
      retirada: { protegendo },
      mapper: new PlanoMapper(),
      auditor: new Auditor(),
    });
    return service.editar({ ...PEDIDO, entrada: { versao: 1, ...entrada } });
  }

  it('módulos sem `aprovacoes`: protegida, no escopo do plano', async () => {
    protegendo.mockClear();
    await expect(editar({ modulos: ['cobranca'], confirmarImpacto: true })).rejects.toBe(PROTEGIDO);
    expect(protegendo).toHaveBeenCalledWith(
      expect.anything(),
      { tipo: 'plano', id: 'alvo' },
      expect.any(Function),
    );
  });

  it.each<[string, Partial<EntradaEditarPlano>]>([
    ['sem mexer nos módulos', { nome: 'Outro', mensalidade: Dinheiro.zero(), ativo: false }],
    ['mantendo `aprovacoes`', { modulos: ['aprovacoes'] }],
  ])('%s: segue sem a trava', async (_caso, entrada) => {
    await expect(editar(entrada)).rejects.toMatchObject({ codigo: 'nao_encontrado' });
  });
});

describe('Grupo: incluir e retirar empresa pegam a trava antes de tudo', () => {
  it.each(['incluirEmpresa', 'retirarEmpresa'] as const)('%s', async (acao) => {
    protegendo.mockClear();
    const service = new GruposDaPlataformaService({
      banco: bancoFalso(),
      grupos: new GruposRepository(),
      mapper: new GrupoMapper(),
      auditor: new Auditor(),
      assinaturas: { encerrarPorEntradaNoGrupo: async () => Promise.resolve() },
      retirada: { protegendo },
    });
    await expect(service[acao]({ ...PEDIDO, entrada: { organizacaoId: 'empresa' } })).rejects.toBe(PROTEGIDO);
    expect(protegendo).toHaveBeenCalledWith(
      expect.anything(),
      { tipo: 'empresa', id: 'empresa' },
      expect.any(Function),
    );
  });
});
