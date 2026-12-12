import { expect } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';

/** Executa a ação e devolve o `ErroValidacao` lançado; falha se não lançar ou se lançar outro erro. */
export function capturarErro(acao: () => unknown): ErroValidacao {
  try {
    acao();
  } catch (erro) {
    if (erro instanceof ErroValidacao) return erro;
    throw erro;
  }
  throw new Error('deveria ter lançado ErroValidacao');
}

/**
 * Confere o código estável, o status 400 e que o erro não carrega a entrada: os detalhes ficam
 * vazios e nem a mensagem nem a serialização repetem o valor (documento é dado pessoal).
 */
export function esperarErro(acao: () => unknown, codigo: string, entrada?: string): void {
  const erro = capturarErro(acao);
  expect(erro.codigo).toBe(codigo);
  expect(erro.status).toBe(400);
  expect(erro.detalhes).toEqual({ campos: [] });
  if (entrada === undefined || entrada.trim() === '') return;
  const serializado = JSON.stringify({ mensagem: erro.message, detalhes: erro.detalhes, erro });
  expect(serializado).not.toContain(entrada);
}
