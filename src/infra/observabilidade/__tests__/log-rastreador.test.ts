import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { criarLogger } from '../../logger.js';
import { LogRastreador } from '../log-rastreador.js';

/** Guarda cada linha de log (JSON do pino), para conferir o que sairia na saída padrão. */
class SaidaEmMemoria extends Writable {
  readonly linhas: Record<string, unknown>[] = [];

  override _write(pedaco: Buffer, _codificacao: string, pronto: () => void): void {
    this.linhas.push(z.record(z.string(), z.unknown()).parse(JSON.parse(pedaco.toString())));
    pronto();
  }
}

function montar(): { rastreador: LogRastreador; saida: SaidaEmMemoria } {
  const saida = new SaidaEmMemoria();
  return { rastreador: new LogRastreador(criarLogger('info', saida)), saida };
}

describe('LogRastreador (sem SENTRY_DSN)', () => {
  it('capturar registra log de erro com alerta: true, o contexto e o erro', () => {
    const { rastreador, saida } = montar();

    rastreador.capturar(new Error('falhou'), { requestId: 'req-1', metodo: 'POST', caminho: '/x' });

    expect(saida.linhas).toHaveLength(1);
    expect(saida.linhas[0]).toMatchObject({
      level: 50,
      alerta: true,
      requestId: 'req-1',
      metodo: 'POST',
      caminho: '/x',
      msg: 'erro inesperado',
      err: { message: 'falhou' },
    });
  });

  it('alertar registra log de erro com alerta: true, a mensagem e o contexto', () => {
    const { rastreador, saida } = montar();

    rastreador.alertar('evento do outbox desistido', { eventoId: '7', tipo: 'teste.criado' });

    expect(saida.linhas).toEqual([
      expect.objectContaining({
        level: 50,
        alerta: true,
        eventoId: '7',
        tipo: 'teste.criado',
        msg: 'evento do outbox desistido',
      }),
    ]);
  });

  it('o contexto não sobrescreve a marca alerta: true', () => {
    const { rastreador, saida } = montar();

    rastreador.alertar('x', { alerta: false });

    expect(saida.linhas[0]).toMatchObject({ alerta: true });
  });

  it('encerrar resolve sem erro', async () => {
    await expect(montar().rastreador.encerrar()).resolves.toBeUndefined();
  });
});
