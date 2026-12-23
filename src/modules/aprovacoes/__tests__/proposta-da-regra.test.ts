import { describe, expect, it } from 'vitest';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { ReferenciasDasRegras } from '../mappers/regra-de-aprovacao.mapper.js';
import type { RegraGravada } from '../repositories/regras-de-aprovacao.repository.js';
import {
  acaoNaRegra,
  camposMudados,
  regraAlterada,
  regraNova,
  retratoDaRegra,
} from '../services/proposta-da-regra.js';
import { exigirReferencias } from '../services/referencias-das-regras.service.js';

const ATUAL: RegraGravada = {
  id: 'regra',
  nome: 'Marketing',
  prioridade: 0,
  ativo: true,
  tipoTitulo: 'pagar',
  valorMinimo: Dinheiro.deTexto('5000.00'),
  valorMaximo: null,
  categoriaIds: ['c2', 'c1'],
  centroDeCustoIds: [],
  niveis: [{ ordem: 1, aprovacoesMinimas: 1, usuarioIds: ['bia', 'ana'], papel: null }],
  versao: 3,
};

describe('regraNova', () => {
  it('numera os níveis pela posição, fixa a ordem dos ids e nasce na versão 1', () => {
    const { id, versao, ...entrada } = ATUAL;
    const nova = regraNova(`${id}-${String(versao)}`, {
      ...entrada,
      tipoTitulo: 'pagar',
      niveis: [
        { aprovacoesMinimas: 2, usuarioIds: ['bia', 'ana'], papel: null },
        { aprovacoesMinimas: 1, usuarioIds: [], papel: 'admin_empresa' },
      ],
    });
    expect(nova).toMatchObject({ id: 'regra-3', versao: 1, categoriaIds: ['c1', 'c2'] });
    expect(nova.niveis).toEqual([
      { ordem: 1, aprovacoesMinimas: 2, usuarioIds: ['ana', 'bia'], papel: null },
      { ordem: 2, aprovacoesMinimas: 1, usuarioIds: [], papel: 'admin_empresa' },
    ]);
  });
});

describe('acaoNaRegra: o que avisar', () => {
  it.each([
    ['alterada', { nome: 'Outra' }],
    ['alterada', { nome: 'Outra', ativo: true }],
    ['desativada', { ativo: false }],
    ['desativada', { ativo: false, nome: 'Outra' }],
  ])('%s com %j', (acao, mudancas) => {
    const nova = regraAlterada(ATUAL, mudancas);
    expect(acaoNaRegra(nova, camposMudados(ATUAL, nova))).toBe(acao);
  });

  it('ativada, também com outros campos', () => {
    const inativa = { ...ATUAL, ativo: false };
    const nova = regraAlterada(inativa, { ativo: true, prioridade: 5 });
    expect(acaoNaRegra(nova, camposMudados(inativa, nova))).toBe('ativada');
  });
});

describe('regraAlterada e camposMudados', () => {
  it('sem mudança real: mesmos centavos, mesmas listas em outra ordem', () => {
    const nova = regraAlterada(ATUAL, {
      nome: 'Marketing',
      valorMinimo: Dinheiro.deTexto('5000'),
      categoriaIds: ['c1', 'c2'],
      niveis: [{ aprovacoesMinimas: 1, usuarioIds: ['ana', 'bia'], papel: null }],
    });
    expect(camposMudados(ATUAL, nova)).toEqual([]);
    expect(nova.versao).toBe(3);
  });

  it('null tira o limite; ausente mantém', () => {
    const nova = regraAlterada(ATUAL, { valorMinimo: null });
    expect(nova.valorMinimo).toBeNull();
    expect(camposMudados(ATUAL, nova)).toEqual(['valorMinimo']);
    expect(regraAlterada(ATUAL, { prioridade: 5 }).valorMinimo?.paraDecimal()).toBe('5000.00');
  });

  it('trocar a ordem dos níveis é mudança', () => {
    const niveis = [
      { aprovacoesMinimas: 1, usuarioIds: [], papel: 'aprovador' as const },
      { aprovacoesMinimas: 1, usuarioIds: [], papel: 'admin_empresa' as const },
    ];
    const atual = regraAlterada(ATUAL, { niveis });
    expect(camposMudados(atual, regraAlterada(atual, { niveis: niveis.toReversed() }))).toEqual(['niveis']);
  });
});

describe('retratoDaRegra (auditoria)', () => {
  it('na criação: ids, faixa, prioridade, situação e níveis, pessoas só por id', () => {
    expect(retratoDaRegra(ATUAL)).toEqual({
      nome: 'Marketing',
      prioridade: 0,
      ativo: true,
      valorMinimo: '5000.00',
      valorMaximo: null,
      categoriaIds: ['c2', 'c1'],
      centroDeCustoIds: [],
      niveis: [{ ordem: 1, aprovacoesMinimas: 1, usuarioIds: ['bia', 'ana'], papel: null }],
      versao: 3,
    });
  });

  it('na alteração: só o que mudou e a versao, com o nome mesmo sem mudar', () => {
    expect(retratoDaRegra(ATUAL, ['ativo'])).toEqual({
      nome: 'Marketing',
      ativo: true,
      versao: 3,
    });
  });
});

describe('exigirReferencias', () => {
  const referencias: ReferenciasDasRegras = {
    categorias: new Map([
      ['c1', 'Ads'],
      ['c2', 'Eventos'],
    ]),
    centros: new Map([['cc1', 'Loja']]),
    pessoas: new Map([
      ['ana', 'Ana'],
      ['bia', null],
    ]),
    aptos: [],
  };
  const recusa = (regra: RegraGravada): ErroRegra => {
    try {
      exigirReferencias(regra, referencias);
    } catch (erro) {
      if (erro instanceof ErroRegra) return erro;
      throw erro;
    }
    throw new Error('era esperado ErroRegra');
  };

  it('aceita quem tem vínculo, mesmo convidado (sem nome) ou sem poder aprovar', () => {
    expect(() => {
      exigirReferencias(ATUAL, referencias);
    }).not.toThrow();
  });

  it('categoria, centro e pessoa que não são da empresa: 422 com os ids enviados', () => {
    const niveis = [1, 2].map((ordem) => ({
      ordem,
      aprovacoesMinimas: 1,
      usuarioIds: ['ana', 'davi'],
      papel: null,
    }));
    expect(recusa({ ...ATUAL, categoriaIds: ['c1', 'x'] })).toMatchObject({
      codigo: 'categoria_inexistente',
      detalhes: { categoriaIds: ['x'] },
    });
    expect(recusa({ ...ATUAL, centroDeCustoIds: ['x'] })).toMatchObject({
      codigo: 'centro_custo_inexistente',
      detalhes: { centroDeCustoIds: ['x'] },
    });
    expect(recusa({ ...ATUAL, niveis })).toMatchObject({
      codigo: 'aprovador_inexistente',
      detalhes: { usuarioIds: ['davi'] },
    });
  });
});
