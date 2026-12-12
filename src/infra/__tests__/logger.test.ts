import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { criarLogger } from '../logger.js';

/** Guarda cada linha de log escrita, para conferir o que sairia na saída padrão. */
class SaidaEmMemoria extends Writable {
  readonly linhas: string[] = [];

  override _write(pedaco: Buffer, _codificacao: string, pronto: () => void): void {
    this.linhas.push(pedaco.toString());
    pronto();
  }
}

function registrar(objeto: object): string {
  const saida = new SaidaEmMemoria();
  criarLogger('info', saida).info(objeto, 'teste');
  return saida.linhas.join('');
}

describe('logger: redação', () => {
  it('redige credenciais, documentos e dados bancários na raiz e em até dois níveis', () => {
    const linha = registrar({
      senha: 'senha-secreta',
      pessoa: { documento: '12345678909', chavePix: 'pix-secreto' },
      corpo: { favorecido: { agencia: '0001', conta: '99999-9', cnpj: '11222333000181' } },
      req: { headers: { cookie: 'sid=abc', 'x-csrf-token': 'csrf-secreto', authorization: 'Bearer x' } },
    });
    for (const segredo of [
      'senha-secreta',
      '12345678909',
      'pix-secreto',
      '0001',
      '99999-9',
      '11222333000181',
      'sid=abc',
      'csrf-secreto',
      'Bearer x',
    ]) {
      expect(linha, segredo).not.toContain(segredo);
    }
    expect(linha).toContain('[redigido]');
  });

  it('mantém o que não é sensível (ids, códigos de erro, requestId)', () => {
    const linha = registrar({ requestId: 'req-1', contaId: 'c-1', codigo: 'validacao' });
    expect(linha).toContain('req-1');
    expect(linha).toContain('c-1');
    expect(linha).toContain('validacao');
  });
});
