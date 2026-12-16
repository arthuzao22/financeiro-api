import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { AlterarContaValidator } from '../validators/alterar-conta.validator.js';
import { CriarContaValidator } from '../validators/criar-conta.validator.js';
import { ListarContasValidator } from '../validators/listar-contas.validator.js';

const criar = new CriarContaValidator();
const alterar = new AlterarContaValidator();
const listar = new ListarContasValidator();

const CAIXA = { tipo: 'caixa', nome: 'Caixa da loja', saldoInicial: '0.00', dataSaldoInicial: '2026-12-01' };
const TRIO = { bancoCodigo: '341', agencia: '1234-x', conta: '98765-x' };
const BANCO = { ...CAIXA, tipo: 'banco', nome: 'Itaú', ...TRIO };

const DetalhesDaValidacao = z.object({ campos: z.array(z.object({ caminho: z.string() })) });

function caminhos(acao: () => unknown): string[] {
  try {
    acao();
  } catch (erro) {
    if (erro instanceof ErroValidacao) {
      return DetalhesDaValidacao.parse(erro.detalhes).campos.map((campo) => campo.caminho);
    }
    throw erro;
  }
  return [];
}

describe('CriarContaValidator · saldo inicial (RN-06, D22)', () => {
  it.each([
    ['15000.00', 1500000n],
    ['-1500.00', -150000n],
    ['0', 0n],
    ['0.00', 0n],
    ['-0.00', 0n],
    ['10', 1000n],
    ['10.5', 1050n],
    ['9999999999999.99', 999999999999999n],
    ['-9999999999999.99', -999999999999999n],
  ])('RN-06: "%s" → %s centavos', (texto, centavos) => {
    expect(criar.validar({ ...CAIXA, saldoInicial: texto }).saldoInicial.centavos).toBe(centavos);
  });

  it('RN-06: "-0.00" sai "0.00" (nunca "-0.00")', () => {
    expect(criar.validar({ ...CAIXA, saldoInicial: '-0.00' }).saldoInicial.paraDecimal()).toBe('0.00');
  });

  it.each([
    '10000000000000.00',
    '-10000000000000.00',
    '1.234',
    '-0.001',
    '+10.00',
    '1,50',
    '01.00',
    ' 10.00',
    '',
    10,
    null,
  ])('RN-06: %j → 400 sem arredondar', (saldoInicial) => {
    expect(caminhos(() => criar.validar({ ...CAIXA, saldoInicial }))).toEqual(['saldoInicial']);
  });

  it('saldoInicial e dataSaldoInicial obrigatórios; saldoAtual e ativo recusados (.strict)', () => {
    const semSaldo = { tipo: CAIXA.tipo, nome: CAIXA.nome };
    expect(caminhos(() => criar.validar(semSaldo)).sort()).toEqual(['dataSaldoInicial', 'saldoInicial']);
    expect(caminhos(() => criar.validar({ ...CAIXA, saldoAtual: '0.00' }))).toEqual(['']);
    expect(caminhos(() => criar.validar({ ...CAIXA, ativo: true }))).toEqual(['']);
  });

  it('data inexistente → 400', () => {
    expect(caminhos(() => criar.validar({ ...CAIXA, dataSaldoInicial: '2026-02-30' }))).toEqual([
      'dataSaldoInicial',
    ]);
  });
});

describe('CriarContaValidator · trio bancário (D48 f)', () => {
  it('banco com o trio: agência e conta com X maiúsculo', () => {
    expect(criar.validar(BANCO)).toMatchObject({ bancoCodigo: '341', agencia: '1234-X', conta: '98765-X' });
  });

  it('caixa sem trio: ausentes viram null', () => {
    expect(criar.validar(CAIXA)).toMatchObject({ bancoCodigo: null, agencia: null, conta: null });
  });

  it('banco sem trio → 400; caixa com trio → 400', () => {
    expect(caminhos(() => criar.validar({ ...CAIXA, tipo: 'banco' }))).toEqual(['bancoCodigo']);
    expect(caminhos(() => criar.validar({ ...CAIXA, ...TRIO }))).toEqual(['bancoCodigo']);
  });

  it('gateway e aplicação com ou sem trio', () => {
    expect(criar.validar({ ...CAIXA, tipo: 'gateway' }).bancoCodigo).toBeNull();
    expect(criar.validar({ ...BANCO, tipo: 'aplicacao' }).bancoCodigo).toBe('341');
  });

  it('trio incompleto → 400', () => {
    expect(caminhos(() => criar.validar({ ...CAIXA, tipo: 'gateway', bancoCodigo: '341' }))).toEqual([
      'bancoCodigo',
    ]);
  });

  it('formatos: COMPE de 3 dígitos, agência até 5, conta até 20', () => {
    expect(caminhos(() => criar.validar({ ...BANCO, bancoCodigo: '34' }))).toEqual(['bancoCodigo']);
    expect(caminhos(() => criar.validar({ ...BANCO, agencia: '123456' }))).toEqual(['agencia']);
    expect(caminhos(() => criar.validar({ ...BANCO, conta: '1'.repeat(21) }))).toEqual(['conta']);
  });

  it('chave `banco` é desconhecida (o código é bancoCodigo)', () => {
    expect(caminhos(() => criar.validar({ ...CAIXA, banco: '341' }))).toEqual(['']);
  });
});

describe('AlterarContaValidator', () => {
  it('só a versão → 400', () => {
    expect(caminhos(() => alterar.validar({ versao: 1 }))).toEqual(['']);
  });

  it('nome, saldo e data sozinhos', () => {
    const entrada = alterar.validar({ versao: 2, saldoInicial: '250.00', dataSaldoInicial: '2026-11-01' });
    expect(entrada.saldoInicial?.centavos).toBe(25000n);
    expect(entrada).toMatchObject({ versao: 2, dataSaldoInicial: '2026-11-01' });
    expect(alterar.validar({ versao: 1, nome: 'Outro' }).nome).toBe('Outro');
  });

  it('tipo sem o trio → 400; tipo com trio null → ok', () => {
    expect(caminhos(() => alterar.validar({ versao: 1, tipo: 'caixa' }))).toEqual(['bancoCodigo']);
    const semTrio = { versao: 1, tipo: 'caixa', bancoCodigo: null, agencia: null, conta: null };
    expect(alterar.validar(semTrio)).toMatchObject({ tipo: 'caixa', bancoCodigo: null });
  });

  it('trio sem o tipo → 400', () => {
    expect(caminhos(() => alterar.validar({ versao: 1, ...TRIO }))).toEqual(['tipo']);
  });

  it('tipo banco com trio null → 400; tipo banco com trio → ok', () => {
    const banco = { versao: 1, tipo: 'banco', bancoCodigo: null, agencia: null, conta: null };
    expect(caminhos(() => alterar.validar(banco))).toEqual(['bancoCodigo']);
    expect(alterar.validar({ versao: 1, tipo: 'banco', ...TRIO }).agencia).toBe('1234-X');
  });

  it('ativo e saldoAtual → 400', () => {
    expect(caminhos(() => alterar.validar({ versao: 1, ativo: false }))).toContain('');
    expect(caminhos(() => alterar.validar({ versao: 1, saldoAtual: '0.00' }))).toContain('');
  });
});

describe('ListarContasValidator', () => {
  it('filtros opcionais de situação e tipo', () => {
    expect(listar.validar({})).toEqual({});
    expect(listar.validar({ ativo: 'false', tipo: 'caixa' })).toEqual({ ativo: false, tipo: 'caixa' });
  });

  it('tipo fora da lista e campo desconhecido → 400', () => {
    expect(caminhos(() => listar.validar({ tipo: 'poupanca' }))).toEqual(['tipo']);
    expect(caminhos(() => listar.validar({ limite: '10' }))).toEqual(['']);
  });
});
