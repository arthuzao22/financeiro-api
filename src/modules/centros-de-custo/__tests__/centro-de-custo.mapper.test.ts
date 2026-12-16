import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { CentroDeCustoMapper } from '../mappers/centro-de-custo.mapper.js';
import { CentroCustoSchema } from '../openapi/centros-de-custo.respostas.js';
import type { DadosDoCentroDeCusto } from '../repositories/centros-de-custo.repository.js';

const ORG = '019b0000-0000-7000-8000-0000000000aa';

function atorCom(papel: Papel): Ator {
  return Ator.doVinculo(
    { usuarioId: '019b0000-0000-7000-8000-00000000000a', organizacaoId: ORG, papel },
    ModulosAtivos.semAssinatura(),
  );
}

function centro(extra: Partial<DadosDoCentroDeCusto> = {}): DadosDoCentroDeCusto {
  return {
    id: '019b0000-0000-7000-8000-000000000001',
    codigo: 'ADM.RH',
    nome: 'Recursos humanos',
    paiId: '019b0000-0000-7000-8000-000000000002',
    ativo: true,
    versao: 4,
    ...extra,
  };
}

describe('CentroDeCustoMapper', () => {
  const mapper = new CentroDeCustoMapper();

  it('campo a campo, com o nível dado, no formato do contrato', () => {
    const dto = mapper.paraDto(centro(), 2, atorCom('admin_empresa'));
    expect(CentroCustoSchema.strict().parse(dto)).toEqual(dto);
    expect(dto).toEqual({
      id: '019b0000-0000-7000-8000-000000000001',
      codigo: 'ADM.RH',
      nome: 'Recursos humanos',
      paiId: '019b0000-0000-7000-8000-000000000002',
      nivel: 2,
      ativo: true,
      versao: 4,
      acoesPermitidas: ['alterar', 'mover', 'desativar'],
    });
  });

  it.each([
    ['ativo', centro(), ['alterar', 'mover', 'desativar']],
    ['inativo', centro({ ativo: false }), ['alterar', 'mover', 'ativar']],
    ['raiz ativa', centro({ paiId: null }), ['alterar', 'mover', 'desativar']],
  ])('acoesPermitidas do centro %s com cadastros.gerenciar', (_caso, dados, acoes) => {
    expect(mapper.paraDto(dados, 1, atorCom('financeiro')).acoesPermitidas).toEqual(acoes);
  });

  it.each<Papel>(['operador', 'leitura', 'aprovador'])(
    'sem cadastros.gerenciar (%s): nenhuma ação',
    (papel) => {
      expect(mapper.paraDto(centro(), 1, atorCom(papel)).acoesPermitidas).toEqual([]);
      expect(mapper.paraDto(centro({ ativo: false }), 1, atorCom(papel)).acoesPermitidas).toEqual([]);
    },
  );
});
