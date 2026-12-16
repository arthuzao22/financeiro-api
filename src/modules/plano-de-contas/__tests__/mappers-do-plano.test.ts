import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { CategoriaMapper } from '../mappers/categoria.mapper.js';
import { LinhaDreMapper } from '../mappers/linha-dre.mapper.js';
import { CategoriaSchema, LinhaDreSchema } from '../openapi/plano-de-contas.respostas.js';
import type { DadosDaCategoria } from '../repositories/categorias.repository.js';
import type { DadosDaLinhaDre } from '../repositories/linhas-dre.repository.js';

const ORG = '019b0000-0000-7000-8000-0000000000aa';

function atorCom(papel: Papel): Ator {
  return Ator.doVinculo(
    { usuarioId: '019b0000-0000-7000-8000-00000000000a', organizacaoId: ORG, papel },
    ModulosAtivos.semAssinatura(),
  );
}

function categoria(extra: Partial<DadosDaCategoria> = {}): DadosDaCategoria {
  return {
    id: '019b0000-0000-7000-8000-000000000001',
    codigo: '4.02.01',
    nome: 'Aluguel',
    paiId: '019b0000-0000-7000-8000-000000000002',
    natureza: 'despesa',
    analitica: true,
    linhaDreId: '019b0000-0000-7000-8000-000000000003',
    funcao: null,
    ativo: true,
    versao: 3,
    ...extra,
  };
}

function linha(ativo: boolean): DadosDaLinhaDre {
  return {
    id: '019b0000-0000-7000-8000-000000000003',
    codigo: 'despesas_administrativas',
    nome: '(−) Despesas administrativas',
    ordem: 70,
    tipo: 'soma',
    sinal: 'negativo',
    ativo,
    versao: 1,
  };
}

describe('CategoriaMapper', () => {
  const mapper = new CategoriaMapper();

  it('campo a campo, com o nível dado, no formato do contrato', () => {
    const dto = mapper.paraDto(categoria(), 3, atorCom('admin_empresa'));
    expect(CategoriaSchema.strict().parse(dto)).toEqual(dto);
    expect(dto).toMatchObject({ nivel: 3, versao: 3, paiId: '019b0000-0000-7000-8000-000000000002' });
  });

  it.each([
    ['analítica ativa', categoria(), ['alterar', 'mover', 'desativar', 'atribuir_funcao']],
    ['sintética ativa', categoria({ analitica: false, linhaDreId: null }), ['alterar', 'mover', 'desativar']],
    ['inativa', categoria({ ativo: false }), ['alterar', 'mover', 'ativar']],
    ['ativa com função (D47 b)', categoria({ funcao: 'juros_pagos' }), ['alterar', 'mover']],
  ])('acoesPermitidas da %s com cadastros.gerenciar', (_caso, dados, acoes) => {
    expect(mapper.paraDto(dados, 1, atorCom('financeiro')).acoesPermitidas).toEqual(acoes);
  });

  it('sem cadastros.gerenciar: nenhuma ação', () => {
    expect(mapper.paraDto(categoria(), 1, atorCom('leitura')).acoesPermitidas).toEqual([]);
  });
});

describe('LinhaDreMapper', () => {
  const mapper = new LinhaDreMapper();

  it('campo a campo, no formato do contrato, com as ações pela situação', () => {
    const dto = mapper.paraDto(linha(true), atorCom('admin_empresa'));
    expect(LinhaDreSchema.strict().parse(dto)).toEqual(dto);
    expect(dto.acoesPermitidas).toEqual(['alterar', 'desativar']);
    expect(mapper.paraDto(linha(false), atorCom('admin_empresa')).acoesPermitidas).toEqual([
      'alterar',
      'ativar',
    ]);
    expect(mapper.paraDto(linha(true), atorCom('operador')).acoesPermitidas).toEqual([]);
  });
});
