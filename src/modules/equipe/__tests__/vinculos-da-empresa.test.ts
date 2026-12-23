import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import {
  VinculosDaEmpresaRepository,
  type VinculoDaEmpresa,
} from '../repositories/vinculos-da-empresa.repository.js';
import { pessoaDaEmpresa, VinculosDaEmpresaService } from '../services/vinculos-da-empresa.service.js';

const comModulos = (...modulos: string[]): Ator =>
  Ator.doVinculo(
    { usuarioId: 'admin', organizacaoId: 'org', papel: 'admin_empresa' },
    ModulosAtivos.daAssinatura(modulos),
  );
const ator = comModulos('aprovacoes');

const vinculo = (dados: Partial<VinculoDaEmpresa> = {}): VinculoDaEmpresa => ({
  usuarioId: 'ana',
  nome: 'Ana',
  papel: 'aprovador',
  ativo: true,
  suspenso: false,
  permissoesExtra: [],
  permissoesNegadas: [],
  ...dados,
});

describe('pessoaDaEmpresa: permissão efetiva como a do Ator', () => {
  it.each<[string, Partial<VinculoDaEmpresa>, boolean]>([
    ['aprovador', {}, true],
    ['admin_empresa', { papel: 'admin_empresa' }, true],
    ['operador', { papel: 'operador' }, false],
    ['operador com a extra', { papel: 'operador', permissoesExtra: ['titulos.aprovar'] }, true],
    ['aprovador com a negada', { permissoesNegadas: ['titulos.aprovar'] }, false],
    [
      'negada vence a extra',
      { permissoesExtra: ['titulos.aprovar'], permissoesNegadas: ['titulos.aprovar'] },
      false,
    ],
    ['vínculo ou conta inativa', { ativo: false }, false],
  ])('%s', (_caso, dados, pode) => {
    expect(pessoaDaEmpresa(vinculo(dados), ator, 'titulos.aprovar').pode).toBe(pode);
  });

  it('sem o módulo aprovacoes ninguém pode; só sai id, nome e papel', () => {
    expect(pessoaDaEmpresa(vinculo(), comModulos(), 'titulos.aprovar')).toEqual({
      usuarioId: 'ana',
      nome: 'Ana',
      papel: 'aprovador',
      pode: false,
    });
  });
});

describe('VinculosDaEmpresaService.travarProprio', () => {
  function montar(lido: VinculoDaEmpresa | null): { service: VinculosDaEmpresaService; passos: string[] } {
    const passos: string[] = [];
    const repositorio = new VinculosDaEmpresaRepository();
    repositorio.travar = async (_tx, { organizacaoId, usuarioId }) => {
      passos.push(`trava ${organizacaoId} ${usuarioId}`);
      return Promise.resolve();
    };
    repositorio.obter = async (_tx, { organizacaoId, usuarioId }) => {
      passos.push(`lê ${organizacaoId} ${usuarioId}`);
      return Promise.resolve(lido);
    };
    return { service: new VinculosDaEmpresaService(repositorio), passos };
  }

  it('trava o vínculo do próprio ator e só então lê o papel e a permissão de agora', async () => {
    const { service, passos } = montar(vinculo({ usuarioId: 'admin', papel: 'operador' }));
    expect(await service.travarProprio(txInerte(), ator, 'titulos.aprovar')).toMatchObject({
      papel: 'operador',
      pode: false,
    });
    expect(passos).toEqual(['trava org admin', 'lê org admin']);
  });

  it('sem vínculo: null', async () => {
    expect(await montar(null).service.travarProprio(txInerte(), ator, 'titulos.aprovar')).toBeNull();
  });
});

describe('VinculosDaEmpresaService.administradoresComSuspensos', () => {
  it('só o papel admin_empresa, ativo ou suspenso, na empresa dada', async () => {
    const empresas: string[] = [];
    const repositorio = new VinculosDaEmpresaRepository();
    repositorio.listar = async (_tx, organizacaoId) => {
      empresas.push(organizacaoId);
      return Promise.resolve([
        vinculo({ usuarioId: 'admin', papel: 'admin_empresa' }),
        vinculo({ usuarioId: 'suspenso', papel: 'admin_empresa', ativo: false, suspenso: true }),
        vinculo({ usuarioId: 'convidado', papel: 'admin_empresa', ativo: false }),
        vinculo({ usuarioId: 'extra', papel: 'financeiro', permissoesExtra: ['aprovacoes.configurar'] }),
      ]);
    };
    const service = new VinculosDaEmpresaService(repositorio);
    expect(await service.administradoresComSuspensos(txInerte(), 'org')).toEqual(['admin', 'suspenso']);
    expect(empresas).toEqual(['org']);
  });
});
