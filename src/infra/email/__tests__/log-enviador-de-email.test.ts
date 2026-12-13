import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { criarLogger } from '../../logger.js';
import { LogEnviadorDeEmail } from '../log-enviador-de-email.js';

/** Guarda cada linha de log (JSON do pino). */
class SaidaEmMemoria extends Writable {
  readonly linhas: Record<string, unknown>[] = [];

  override _write(pedaco: Buffer, _codificacao: string, pronto: () => void): void {
    this.linhas.push(z.record(z.string(), z.unknown()).parse(JSON.parse(pedaco.toString())));
    pronto();
  }
}

describe('LogEnviadorDeEmail (sem SMTP_URL: o e-mail vai ao log)', () => {
  it('registra para, assunto e o corpo inteiro (com o link), sem redigir', async () => {
    const saida = new SaidaEmMemoria();
    const enviador = new LogEnviadorDeEmail(criarLogger('info', saida));
    const texto = 'Use o link: http://localhost:5173/redefinir-senha?token=abc';

    await enviador.enviar({ para: 'p@teste.local', assunto: 'A', texto });

    expect(saida.linhas).toHaveLength(1);
    expect(saida.linhas[0]).toMatchObject({
      level: 30,
      msg: 'e-mail (desenvolvimento, não enviado)',
      email: { para: 'p@teste.local', assunto: 'A', corpo: texto },
    });
  });
});
