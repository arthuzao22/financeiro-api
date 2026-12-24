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

describe('VinculosDaEmpresaService.exigirDoProprio', () => {
  const PERMISSOES = ['baixas.registrar', 'titulos.ver'] as const;

  async function exigir(lido: VinculoDaEmpresa | null, empresaAtiva = true): Promise<string[]> {
    const passos: string[] = [];
    const repositorio = new VinculosDaEmpresaRepository();
    repositorio.travar = async () => Promise.resolve(void passos.push('trava'));
    repositorio.obter = async () => {
      passos.push('lê');
      return Promise.resolve(lido);
    };
    repositorio.empresaAtiva = async () => Promise.resolve(empresaAtiva);
    await new VinculosDaEmpresaService(repositorio).exigirDoProprio(txInerte(), ator, PERMISSOES);
    return passos;
  }

  it('todas as permissões: trava uma vez e lê depois', async () => {
    expect(await exigir(vinculo({ papel: 'financeiro' }))).toEqual(['trava', 'lê']);
  });

  it.each<[string, VinculoDaEmpresa | null, object]>([
    ['sem vínculo', null, {}],
    ['vínculo suspenso', vinculo({ papel: 'financeiro', ativo: false }), { permissao: PERMISSOES[0] }],
    ['falta a primeira', vinculo({ papel: 'leitura' }), { permissao: PERMISSOES[0] }],
    [
      'falta a segunda',
      vinculo({ papel: 'financeiro', permissoesNegadas: ['titulos.ver'] }),
      { permissao: PERMISSOES[1] },
    ],
  ])('%s → 403 sem_permissao', async (_caso, lido, detalhes) => {
    await expect(exigir(lido)).rejects.toMatchObject({ codigo: 'sem_permissao', detalhes });
  });

  it('empresa suspensa → 403 sem_permissao', async () => {
    const lido = vinculo({ papel: 'financeiro' });
    await expect(exigir(lido, false)).rejects.toMatchObject({ codigo: 'sem_permissao' });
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

describe('VinculosDaEmpresaService.naEmpresa (sem Ator)', () => {
  const pessoas = [
    vinculo({ usuarioId: 'ana' }),
    vinculo({ usuarioId: 'extra', papel: 'operador', permissoesExtra: ['titulos.aprovar'] }),
    vinculo({ usuarioId: 'negada', permissoesNegadas: ['titulos.aprovar'] }),
    vinculo({ usuarioId: 'suspensa', ativo: false, suspenso: true }),
    vinculo({ usuarioId: 'suspensa e negada', ativo: false, suspenso: true, papel: 'operador' }),
    vinculo({ usuarioId: 'convidada', ativo: false }),
  ];
  const repositorio = new VinculosDaEmpresaRepository();
  repositorio.listar = async () => Promise.resolve(pessoas);
  const service = new VinculosDaEmpresaService(repositorio);
  const quem = (lista: readonly { readonly usuarioId: string }[]): string[] => lista.map((p) => p.usuarioId);

  it('o mesmo `pode` de quem pergunta com Ator; o suspenso só poderia se voltasse', async () => {
    const modulos = ModulosAtivos.semAssinatura().com('aprovacoes');
    const daEmpresa = await service.naEmpresa(txInerte(), { organizacaoId: 'org', modulos });
    const comAtor = await service.comPermissao(txInerte(), ator, 'titulos.aprovar');
    expect(daEmpresa.map((p) => [p.usuarioId, p.pode('titulos.aprovar')])).toEqual(
      comAtor.map(({ usuarioId, pode }) => [usuarioId, pode]),
    );
    expect(quem(daEmpresa.filter((p) => p.pode('titulos.aprovar')))).toEqual(['ana', 'extra']);
    expect(quem(daEmpresa.filter((p) => p.poderiaSeReativado('titulos.aprovar')))).toEqual([
      'ana',
      'extra',
      'suspensa',
    ]);
  });

  it('sem o módulo, ninguém', async () => {
    const escopo = { organizacaoId: 'org', modulos: ModulosAtivos.semAssinatura() };
    const lidas = await service.naEmpresa(txInerte(), escopo);
    expect(lidas.some((p) => p.poderiaSeReativado('titulos.aprovar'))).toBe(false);
  });

  it('administrador é o papel, e não a permissão', async () => {
    const outro = new VinculosDaEmpresaRepository();
    outro.listar = async () =>
      Promise.resolve([
        vinculo({ usuarioId: 'admin', papel: 'admin_empresa' }),
        vinculo({ usuarioId: 'extra', papel: 'financeiro', permissoesExtra: ['aprovacoes.configurar'] }),
      ]);
    const escopo = { organizacaoId: 'org', modulos: ModulosAtivos.semAssinatura() };
    const lidas = await new VinculosDaEmpresaService(outro).naEmpresa(txInerte(), escopo);
    expect(quem(lidas.filter((p) => p.administrador))).toEqual(['admin']);
  });
});
