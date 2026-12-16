import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { PessoaMapper } from '../mappers/pessoa.mapper.js';
import { PessoaDetalhadaSchema, PessoaSchema } from '../openapi/pessoas.respostas.js';
import type { DadosDaPessoa } from '../repositories/pessoas.repository.js';

const mapper = new PessoaMapper();
const ORG = '019b0000-0000-7000-8000-0000000000aa';

function atorCom(papel: Papel): Ator {
  return Ator.doVinculo(
    { usuarioId: '019b0000-0000-7000-8000-00000000000a', organizacaoId: ORG, papel },
    ModulosAtivos.semAssinatura(),
  );
}

function dados(ativo: boolean, cifrado: string | null = 'v1:a:b:c'): DadosDaPessoa {
  return {
    id: '019b0000-0000-7000-8000-000000000001',
    campos: {
      tipoPessoa: 'pj',
      documento: '11222333000181',
      nome: 'Fornecedor Ltda',
      nomeFantasia: 'Fornecedor',
      ehCliente: false,
      ehFornecedor: true,
      email: 'contato@fornecedor.com.br',
      telefone: '(11) 3333-4444',
      cep: '01310100',
      logradouro: 'Av. Paulista',
      numero: '1000',
      complemento: null,
      bairro: 'Bela Vista',
      cidade: 'São Paulo',
      uf: 'SP',
      observacoes: null,
    },
    dadosBancariosCifrados: cifrado,
    ativo,
    versao: 3,
    criadoEm: new Date('2026-12-16T10:00:00.123Z'),
  };
}

describe('PessoaMapper', () => {
  it('todos os campos do contrato, documento em claro, nunca o cifrado; ações da ativa', () => {
    const dto = mapper.paraDto(dados(true), atorCom('admin_empresa'));
    expect(PessoaSchema.strict().parse(dto)).toEqual(dto);
    expect(dto).toMatchObject({
      documento: '11222333000181',
      temDadosBancarios: true,
      versao: 3,
      criadoEm: '2026-12-16T10:00:00.123Z',
      acoesPermitidas: ['alterar', 'desativar'],
    });
    expect(JSON.stringify(dto)).not.toContain('v1:');
  });

  it('inativa: alterar e ativar; sem dados bancários: temDadosBancarios false', () => {
    const dto = mapper.paraDto(dados(false, null), atorCom('financeiro'));
    expect(dto).toMatchObject({ temDadosBancarios: false, acoesPermitidas: ['alterar', 'ativar'] });
  });

  it('sem cadastros.gerenciar (operador): nenhuma ação', () => {
    expect(mapper.paraDto(dados(true), atorCom('operador')).acoesPermitidas).toEqual([]);
  });

  it('detalhado: os dados bancários entregues pelo service', () => {
    const bancarios = {
      banco: '341',
      agencia: '1234',
      conta: '98765-4',
      tipoConta: 'corrente',
      tipoChavePix: null,
      chavePix: null,
    } as const;
    const dto = mapper.paraDetalhado(dados(true), atorCom('admin_empresa'), bancarios);
    expect(PessoaDetalhadaSchema.strict().parse(dto)).toEqual(dto);
    expect(dto.dadosBancarios).toEqual(bancarios);
    expect(mapper.paraDetalhado(dados(true), atorCom('leitura'), null).dadosBancarios).toBeNull();
  });
});
