import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import type { VinculoDaEmpresa } from '../repositories/vinculos-da-empresa.repository.js';
import { pessoaDaEmpresa } from '../services/vinculos-da-empresa.service.js';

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
