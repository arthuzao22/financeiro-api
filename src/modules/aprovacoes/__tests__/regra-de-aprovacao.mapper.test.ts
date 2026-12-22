import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { RegraDeAprovacaoMapper, type ReferenciasDasRegras } from '../mappers/regra-de-aprovacao.mapper.js';
import { RegraDeAprovacaoSchema } from '../openapi/regras-de-aprovacao.respostas.js';
import type { RegraGravada } from '../repositories/regras-de-aprovacao.repository.js';

const id = (final: number): string => `019b0000-0000-7000-8000-${String(final).padStart(12, '0')}`;
const [REGRA, CATEGORIA, CENTRO, ANA, BIA] = [id(1), id(2), id(3), id(4), id(5)];

const ator = (papel: Papel): Ator =>
  Ator.doVinculo(
    { usuarioId: id(9), organizacaoId: id(8), papel },
    ModulosAtivos.daAssinatura(['aprovacoes']),
  );

const dados = (campos: Partial<RegraGravada> = {}): RegraGravada => ({
  id: REGRA,
  nome: 'Marketing',
  prioridade: 10,
  ativo: true,
  tipoTitulo: 'pagar',
  valorMinimo: Dinheiro.deTexto('5000'),
  valorMaximo: null,
  categoriaIds: [CATEGORIA],
  centroDeCustoIds: [CENTRO],
  niveis: [
    { ordem: 1, aprovacoesMinimas: 1, usuarioIds: [ANA, BIA], papel: null },
    { ordem: 2, aprovacoesMinimas: 1, usuarioIds: [], papel: 'admin_empresa' },
  ],
  versao: 3,
  ...campos,
});

const referencias: ReferenciasDasRegras = {
  categorias: new Map([[CATEGORIA, 'Ads']]),
  centros: new Map([[CENTRO, 'Loja']]),
  pessoas: new Map([
    [ANA, 'Ana'],
    [BIA, null],
  ]),
  aptos: [{ usuarioId: ANA, papel: 'aprovador' }],
};

const mapper = new RegraDeAprovacaoMapper();

describe('RegraDeAprovacaoMapper', () => {
  it('nomes, dinheiro com 2 casas, ordem dos níveis e aviso; bate com o contrato', () => {
    const dto = mapper.paraDto(dados(), referencias, ator('admin_empresa'));
    expect(dto).toEqual({
      id: REGRA,
      nome: 'Marketing',
      prioridade: 10,
      ativo: true,
      tipoTitulo: 'pagar',
      valorMinimo: '5000.00',
      valorMaximo: null,
      categorias: [{ id: CATEGORIA, nome: 'Ads' }],
      centrosDeCusto: [{ id: CENTRO, nome: 'Loja' }],
      niveis: [
        {
          ordem: 1,
          aprovacoesMinimas: 1,
          papel: null,
          usuarios: [
            { id: ANA, nome: 'Ana' },
            { id: BIA, nome: null },
          ],
        },
        { ordem: 2, aprovacoesMinimas: 1, papel: 'admin_empresa', usuarios: [] },
      ],
      avisos: [{ codigo: 'nivel_sem_aprovadores_suficientes', nivel: 2 }],
      versao: 3,
      acoesPermitidas: ['alterar', 'desativar'],
    });
    expect(RegraDeAprovacaoSchema.strict().parse(dto)).toEqual(dto);
  });

  it('acoesPermitidas: inativa pode ativar; sem aprovacoes.configurar, vazia', () => {
    const inativa = dados({ ativo: false });
    expect(mapper.paraDto(inativa, referencias, ator('admin_empresa')).acoesPermitidas).toEqual([
      'alterar',
      'ativar',
    ]);
    expect(mapper.paraDto(inativa, referencias, ator('financeiro')).acoesPermitidas).toEqual([]);
  });

  it('id de categoria sem nome é dado corrompido: lança', () => {
    const corrompida = dados({ categoriaIds: [id(7)] });
    expect(() => mapper.paraDto(corrompida, referencias, ator('admin_empresa'))).toThrow(/inexistente/);
  });
});
