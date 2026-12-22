import { describe, expect, it } from 'vitest';
import { EnfileiradorEmMemoria } from '../../../infra/jobs/__tests__/enfileirador-em-memoria.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { EnfileirarEmail } from '../eventos/enfileirar-email.destino.js';

const USUARIO = '019b0000-0000-7000-8000-000000000001';

function evento(payload: unknown, id = 42n): EventoDoOutbox {
  return {
    id,
    organizacaoId: null,
    tipo: 'auth.redefinicao_solicitada',
    agregadoTipo: 'usuario',
    agregadoId: USUARIO,
    payload,
  };
}

describe('EnfileirarEmail (destino do outbox: só enfileira auth.enviar-email)', () => {
  it('enfileira { tipo, usuarioId } na fila auth.enviar-email com a chave outbox:<id>', async () => {
    const fila = new EnfileiradorEmMemoria();
    await new EnfileirarEmail('redefinicao', fila).entregar(evento({ usuarioId: USUARIO }));
    expect(fila.pedidos).toEqual([
      {
        fila: 'auth.enviar-email',
        dados: { tipo: 'redefinicao', usuarioId: USUARIO },
        chaveUnica: 'outbox:42',
      },
    ]);
  });

  it('o tipo vem do destino (aviso_bloqueio) e o id grande do evento vira texto sem perda', async () => {
    const fila = new EnfileiradorEmMemoria();
    const destino = new EnfileirarEmail('aviso_bloqueio', fila);
    await destino.entregar(evento({ usuarioId: USUARIO }, 9007199254740993n));
    expect(fila.pedidos[0]).toMatchObject({
      dados: { tipo: 'aviso_bloqueio', usuarioId: USUARIO },
      chaveUnica: 'outbox:9007199254740993',
    });
  });

  it.each([
    ['vazio', {}],
    ['usuarioId inválido', { usuarioId: 'nao-e-uuid' }],
    ['nulo', null],
  ])('payload %s é erro permanente e não enfileira', async (_caso, payload) => {
    const fila = new EnfileiradorEmMemoria();
    await expect(new EnfileirarEmail('redefinicao', fila).entregar(evento(payload))).rejects.toThrow(
      ErroPermanenteDoEvento,
    );
    expect(fila.pedidos).toEqual([]);
  });

  it('campos a mais no payload não vão para o job (só tipo e usuarioId)', async () => {
    const fila = new EnfileiradorEmMemoria();
    await new EnfileirarEmail('redefinicao', fila).entregar(evento({ usuarioId: USUARIO, token: 'segredo' }));
    expect(fila.pedidos[0]?.dados).toEqual({ tipo: 'redefinicao', usuarioId: USUARIO });
  });
});
