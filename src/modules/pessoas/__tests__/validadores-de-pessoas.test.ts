import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { AlterarPessoaValidator } from '../validators/alterar-pessoa.validator.js';
import { CriarPessoaValidator } from '../validators/criar-pessoa.validator.js';
import { ListarPessoasValidator } from '../validators/listar-pessoas.validator.js';

const criar = new CriarPessoaValidator();
const alterar = new AlterarPessoaValidator();
const listar = new ListarPessoasValidator();

const PF = {
  tipoPessoa: 'pf',
  documento: '529.982.247-25',
  nome: 'Maria',
  ehCliente: true,
  ehFornecedor: false,
};
const CONTA = { banco: '341', agencia: '1234-x', conta: '98765-x', tipoConta: 'corrente' };
const PIX = { tipoChavePix: 'telefone', chavePix: '+55 (11) 98765-4321' };

const DetalhesDaValidacao = z.object({ campos: z.array(z.object({ caminho: z.string() })) });

function caminhos(acao: () => unknown): string[] {
  try {
    acao();
  } catch (erro) {
    if (erro instanceof ErroValidacao) {
      const { campos } = DetalhesDaValidacao.parse(erro.detalhes);
      return campos.map((campo) => campo.caminho);
    }
    throw erro;
  }
  return [];
}

describe('CriarPessoaValidator', () => {
  it('PF com CPF: documento normalizado, opcionais ausentes viram null', () => {
    const entrada = criar.validar(PF);
    expect(entrada.documento?.valor).toBe('52998224725');
    expect(entrada).toMatchObject({ nomeFantasia: null, email: null, uf: null, dadosBancarios: null });
  });

  it('PJ com CNPJ alfanumérico, sem documento, cliente e fornecedor juntos', () => {
    const pj = criar.validar({
      ...PF,
      tipoPessoa: 'pj',
      documento: '12.abc.345/01de-35',
      ehFornecedor: true,
    });
    expect(pj.documento?.valor).toBe('12ABC34501DE35');
    expect(criar.validar({ ...PF, documento: null }).documento).toBeNull();
  });

  it('recusa DV inválido, PF com CNPJ, PJ com CPF e nenhum papel', () => {
    expect(caminhos(() => criar.validar({ ...PF, documento: '529.982.247-24' }))).toEqual(['documento']);
    expect(caminhos(() => criar.validar({ ...PF, documento: '11222333000181' }))).toEqual(['documento']);
    expect(caminhos(() => criar.validar({ ...PF, tipoPessoa: 'pj' }))).toEqual(['documento']);
    expect(caminhos(() => criar.validar({ ...PF, ehCliente: false }))).toEqual(['ehCliente']);
  });

  it('recusa campo desconhecido, texto acima do teto e controle; observações aceitam quebra de linha', () => {
    expect(caminhos(() => criar.validar({ ...PF, ativo: false }))).toEqual(['']);
    expect(caminhos(() => criar.validar({ ...PF, nome: 'x'.repeat(151) }))).toEqual(['nome']);
    expect(caminhos(() => criar.validar({ ...PF, observacoes: 'x'.repeat(2001) }))).toEqual(['observacoes']);
    expect(caminhos(() => criar.validar({ ...PF, observacoes: 'a\tb' }))).toEqual(['observacoes']);
    expect(criar.validar({ ...PF, observacoes: 'linha 1\nlinha 2' }).observacoes).toBe('linha 1\nlinha 2');
  });

  it('dados bancários: conta e Pix normalizados (X maiúsculo, telefone +55)', () => {
    const entrada = criar.validar({ ...PF, dadosBancarios: { ...CONTA, ...PIX } });
    expect(entrada.dadosBancarios).toEqual({
      banco: '341',
      agencia: '1234-X',
      conta: '98765-X',
      tipoConta: 'corrente',
      tipoChavePix: 'telefone',
      chavePix: '+5511987654321',
    });
    expect(criar.validar({ ...PF, dadosBancarios: PIX }).dadosBancarios).toMatchObject({
      banco: null,
      conta: null,
    });
  });

  it('dados bancários: conta incompleta, Pix sem tipo, objeto vazio, campo a mais e chave inválida', () => {
    const semTipo = { banco: CONTA.banco, agencia: CONTA.agencia, conta: CONTA.conta };
    expect(caminhos(() => criar.validar({ ...PF, dadosBancarios: semTipo }))).toEqual([
      'dadosBancarios.conta',
    ]);
    expect(caminhos(() => criar.validar({ ...PF, dadosBancarios: { chavePix: 'a@b.com' } }))).toEqual([
      'dadosBancarios.chavePix',
    ]);
    expect(caminhos(() => criar.validar({ ...PF, dadosBancarios: {} }))).toEqual(['dadosBancarios']);
    expect(caminhos(() => criar.validar({ ...PF, dadosBancarios: { ...PIX, titular: 'x' } }))).toEqual([
      'dadosBancarios',
    ]);
    const tipoDesconhecido = { tipoChavePix: 'boleto', chavePix: 'x' };
    expect(caminhos(() => criar.validar({ ...PF, dadosBancarios: tipoDesconhecido }))).toEqual([
      'dadosBancarios.tipoChavePix',
    ]);
    const invalidas = [
      ['cpf', '529.982.247-24'],
      ['cnpj', '52998224725'],
      ['email', 'sem-arroba'],
      ['telefone', '11987654321'],
      ['aleatoria', 'nao-e-uuid'],
    ];
    for (const [tipoChavePix, chavePix] of invalidas) {
      const dadosBancarios = { tipoChavePix, chavePix };
      expect(
        caminhos(() => criar.validar({ ...PF, dadosBancarios })),
        tipoChavePix,
      ).toEqual(['dadosBancarios.chavePix']);
    }
  });
});

describe('AlterarPessoaValidator', () => {
  it('versao obrigatória e ao menos um campo', () => {
    expect(caminhos(() => alterar.validar({ nome: 'X' }))).toEqual(['versao']);
    expect(caminhos(() => alterar.validar({ versao: 1 }))).toEqual(['']);
    expect(alterar.validar({ versao: 1, nome: 'Novo' })).toEqual({ versao: 1, nome: 'Novo' });
  });

  it('tipoPessoa e documento juntos (documento null vale); ehCliente e ehFornecedor juntos', () => {
    expect(caminhos(() => alterar.validar({ versao: 1, tipoPessoa: 'pf' }))).toEqual(['documento']);
    expect(caminhos(() => alterar.validar({ versao: 1, documento: null }))).toEqual(['tipoPessoa']);
    expect(alterar.validar({ versao: 1, tipoPessoa: 'pj', documento: null }).documento).toBeNull();
    expect(caminhos(() => alterar.validar({ versao: 1, ehCliente: true }))).toEqual(['ehFornecedor']);
    expect(caminhos(() => alterar.validar({ versao: 1, ehCliente: false, ehFornecedor: false }))).toEqual([
      'ehCliente',
    ]);
  });

  it('recusa ativo (só pelas ações) e aceita dadosBancarios null (limpa)', () => {
    expect(caminhos(() => alterar.validar({ versao: 1, ativo: false }))).toContain('');
    expect(alterar.validar({ versao: 1, dadosBancarios: null }).dadosBancarios).toBeNull();
  });
});

describe('ListarPessoasValidator', () => {
  it('limite padrão, busca aparada, papel e ativo como booleano', () => {
    expect(listar.validar({})).toEqual({ limite: 50, ativo: undefined });
    expect(listar.validar({ busca: '  Maria ', papel: 'fornecedor', ativo: 'false' })).toMatchObject({
      busca: 'Maria',
      papel: 'fornecedor',
      ativo: false,
    });
  });

  it('recusa papel e ativo fora da lista, busca vazia ou longa', () => {
    expect(caminhos(() => listar.validar({ papel: 'socio' }))).toEqual(['papel']);
    expect(caminhos(() => listar.validar({ ativo: 'sim' }))).toEqual(['ativo']);
    expect(caminhos(() => listar.validar({ busca: '   ' }))).toEqual(['busca']);
    expect(caminhos(() => listar.validar({ busca: 'x'.repeat(101) }))).toEqual(['busca']);
  });
});
