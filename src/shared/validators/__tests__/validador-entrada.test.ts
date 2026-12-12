import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ErroValidacao } from '../../errors/index.js';
import { ValidadorDeExemplo } from './validador-de-exemplo.js';

const Detalhes = z.object({
  campos: z.array(z.object({ caminho: z.string(), mensagem: z.string().min(1) })),
});

function erroAoValidar(dados: unknown): ErroValidacao {
  try {
    new ValidadorDeExemplo().validar(dados);
  } catch (erro) {
    if (erro instanceof ErroValidacao) return erro;
    throw erro;
  }
  throw new Error('deveria ter recusado a entrada');
}

const caminhos = (erro: ErroValidacao): string[] =>
  Detalhes.parse(erro.detalhes)
    .campos.map((campo) => campo.caminho)
    .sort();

describe('ValidadorEntrada', () => {
  it('entrada válida devolve o valor tipado', () => {
    const corpo = new ValidadorDeExemplo().validar({ nome: 'Fornecedor', quantidade: 2 });
    expect(corpo).toEqual({ nome: 'Fornecedor', quantidade: 2 });
  });

  it('entrada inválida lança ErroValidacao validacao com um campo por problema', () => {
    const erro = erroAoValidar({ nome: '', quantidade: 1.5 });
    expect(erro.status).toBe(400);
    expect(erro.codigo).toBe('validacao');
    expect(caminhos(erro)).toEqual(['nome', 'quantidade']);
  });

  it('strict recusa campo desconhecido (ex.: empresaId vindo do corpo)', () => {
    const erro = erroAoValidar({ nome: 'x', quantidade: 1, empresaId: 'outra' });
    expect(erro.codigo).toBe('validacao');
    expect(erro.status).toBe(400);
  });

  it('corpo ausente é recusado', () => {
    expect(erroAoValidar(undefined).codigo).toBe('validacao');
  });

  it('paraOpenApi expõe o mesmo schema usado na validação', () => {
    const schema = new ValidadorDeExemplo().paraOpenApi();
    expect(schema.safeParse({ nome: 'x', quantidade: 1 }).success).toBe(true);
    expect(schema.safeParse({ nome: 'x', quantidade: 1, extra: true }).success).toBe(false);
  });
});
