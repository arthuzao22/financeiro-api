import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AppError,
  ErroConflito,
  ErroNaoAutenticado,
  ErroNaoEncontrado,
  ErroPermissao,
  ErroRegra,
  ErroTransicao,
  ErroValidacao,
} from '../index.js';

const DetalhesDeValidacao = z.object({
  campos: z.array(z.object({ caminho: z.string(), mensagem: z.string().min(1) }).strict()),
});

const caminhos = (erro: ErroValidacao): string[] =>
  DetalhesDeValidacao.parse(erro.detalhes).campos.map((campo) => campo.caminho);

describe('ErroValidacao', () => {
  it('responde 400 com o código e os campos informados', () => {
    const erro = new ErroValidacao('validacao', [{ caminho: 'valor', mensagem: 'Obrigatório' }]);
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.status).toBe(400);
    expect(erro.codigo).toBe('validacao');
    expect(erro.message).toBe('Os dados enviados são inválidos.');
    expect(erro.detalhes).toEqual({ campos: [{ caminho: 'valor', mensagem: 'Obrigatório' }] });
    expect(erro.name).toBe('ErroValidacao');
  });

  it('sem campos, detalhes.campos é lista vazia', () => {
    expect(new ErroValidacao('cursor_invalido').detalhes).toEqual({ campos: [] });
  });

  it('deZod usa o código validacao e une o caminho aninhado com ponto', () => {
    const schema = z.object({ itens: z.array(z.object({ valor: z.string() })), nome: z.string() });
    const resultado = schema.safeParse({ itens: [{ valor: 1 }], nome: 'ok' });
    expect(resultado.success).toBe(false);
    if (resultado.success) return;

    const erro = ErroValidacao.deZod(resultado.error);
    expect(erro.status).toBe(400);
    expect(erro.codigo).toBe('validacao');
    expect(caminhos(erro)).toEqual(['itens.0.valor']);
  });

  it('deZod com erro na raiz gera caminho vazio', () => {
    const resultado = z.string().safeParse(1);
    if (resultado.success) throw new Error('deveria falhar');
    expect(caminhos(ErroValidacao.deZod(resultado.error))).toEqual(['']);
  });
});

describe('ErroNaoAutenticado', () => {
  it('responde 401 nao_autenticado por padrão', () => {
    const erro = new ErroNaoAutenticado();
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.status).toBe(401);
    expect(erro.codigo).toBe('nao_autenticado');
    expect(erro.message).toBe('Autenticação necessária.');
    expect(erro.detalhes).toEqual({});
  });

  it('aceita código específico (ex.: token_expirado)', () => {
    expect(new ErroNaoAutenticado('token_expirado').codigo).toBe('token_expirado');
  });
});

describe('ErroPermissao', () => {
  it('responde 403 sem_permissao por padrão', () => {
    const erro = new ErroPermissao();
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.status).toBe(403);
    expect(erro.codigo).toBe('sem_permissao');
    expect(erro.detalhes).toEqual({});
  });

  it('aceita código e detalhes (ex.: modulo_inativo)', () => {
    const erro = new ErroPermissao('modulo_inativo', { modulo: 'titulos' });
    expect(erro.codigo).toBe('modulo_inativo');
    expect(erro.detalhes).toEqual({ modulo: 'titulos' });
  });
});

describe('ErroNaoEncontrado', () => {
  it('responde 404 nao_encontrado com o recurso nos detalhes e na mensagem', () => {
    const erro = new ErroNaoEncontrado('Título');
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.status).toBe(404);
    expect(erro.codigo).toBe('nao_encontrado');
    expect(erro.detalhes).toEqual({ recurso: 'Título' });
    expect(erro.message).toBe('Título não encontrado(a).');
  });

  it('aceita código específico', () => {
    expect(new ErroNaoEncontrado('Conta', 'conta_nao_encontrada').codigo).toBe('conta_nao_encontrada');
  });
});

describe('ErroConflito', () => {
  it('responde 409 com o código e os detalhes informados', () => {
    const erro = new ErroConflito('versao_desatualizada', { versaoAtual: 3 });
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.status).toBe(409);
    expect(erro.codigo).toBe('versao_desatualizada');
    expect(erro.detalhes).toEqual({ versaoAtual: 3 });
  });
});

describe('ErroRegra', () => {
  it('responde 422 com o código e os detalhes informados', () => {
    const erro = new ErroRegra('baixa_acima_do_saldo', { saldo: '100.00' });
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.status).toBe(422);
    expect(erro.codigo).toBe('baixa_acima_do_saldo');
    expect(erro.detalhes).toEqual({ saldo: '100.00' });
  });
});

describe('ErroTransicao', () => {
  it('responde 409 transicao_invalida com máquina, ação e estado de origem', () => {
    const erro = new ErroTransicao('titulo', 'baixar', 'cancelado');
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.status).toBe(409);
    expect(erro.codigo).toBe('transicao_invalida');
    expect(erro.detalhes).toEqual({ maquina: 'titulo', acao: 'baixar', de: 'cancelado' });
    expect(erro.message).toBe("A ação 'baixar' não é permitida no estado 'cancelado'.");
  });
});
