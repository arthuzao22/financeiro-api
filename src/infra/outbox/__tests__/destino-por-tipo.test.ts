import { describe, expect, it } from 'vitest';
import { DestinoPorTipo } from '../destino-por-tipo.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../evento-do-outbox.js';

/** Guarda o que recebeu; com `falhar`, lança (como um destino quebrado). */
class DestinoQueGuarda implements DestinoDeEventos {
  readonly entregues: EventoDoOutbox[] = [];

  constructor(private readonly falhar = false) {}

  async entregar(evento: EventoDoOutbox): Promise<void> {
    await Promise.resolve();
    if (this.falhar) throw new Error('falhou');
    this.entregues.push(evento);
  }
}

function evento(tipo: string): EventoDoOutbox {
  return {
    id: 1n,
    organizacaoId: null,
    tipo,
    agregadoTipo: 'usuario',
    agregadoId: '019b0000-0000-7000-8000-000000000001',
    payload: {},
  };
}

describe('DestinoPorTipo (S1.4: cada tipo de evento no seu destino)', () => {
  it('entrega ao destino registrado para o tipo, e só a ele', async () => {
    const redefinicao = new DestinoQueGuarda();
    const bloqueio = new DestinoQueGuarda();
    const padrao = new DestinoQueGuarda();
    const destino = new DestinoPorTipo(
      new Map([
        ['auth.redefinicao_solicitada', redefinicao],
        ['auth.conta_bloqueada', bloqueio],
      ]),
      padrao,
    );

    await destino.entregar(evento('auth.redefinicao_solicitada'));

    expect(redefinicao.entregues.map((e) => e.tipo)).toEqual(['auth.redefinicao_solicitada']);
    expect(bloqueio.entregues).toEqual([]);
    expect(padrao.entregues).toEqual([]);
  });

  it('tipo sem destino próprio vai ao padrão', async () => {
    const padrao = new DestinoQueGuarda();
    const destino = new DestinoPorTipo(new Map([['auth.conta_bloqueada', new DestinoQueGuarda()]]), padrao);
    await destino.entregar(evento('titulos.criado'));
    expect(padrao.entregues.map((e) => e.tipo)).toEqual(['titulos.criado']);
  });

  it('o erro do destino sobe (o despachante do outbox conta a tentativa)', async () => {
    const destino = new DestinoPorTipo(new Map([['x', new DestinoQueGuarda(true)]]), new DestinoQueGuarda());
    await expect(destino.entregar(evento('x'))).rejects.toThrow('falhou');
  });
});
