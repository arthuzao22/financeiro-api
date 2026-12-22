import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ErroPermanenteDoEvento } from '../erro-permanente-do-evento.js';
import type { EventoDoOutbox } from '../evento-do-outbox.js';
import { lerPayload } from '../ler-payload.js';

const Esquema = z.object({ email: z.email(), vezes: z.number().default(1) }).strict();

const evento = (payload: unknown): EventoDoOutbox => ({
  id: 1n,
  organizacaoId: null,
  tipo: 'auth.teste',
  agregadoTipo: 'usuario',
  agregadoId: 'u',
  payload,
});

describe('lerPayload', () => {
  it('devolve o payload lido, com os padrões', () => {
    expect(lerPayload(Esquema, evento({ email: 'a@b.com' }))).toEqual({ email: 'a@b.com', vezes: 1 });
  });

  it('inválido: erro permanente, sem nada do payload na mensagem, na causa nem nos campos', () => {
    const erro = capturar({ email: 'ana arroba exemplo', 'cpf 123.456.789-09': true });
    expect(erro).toBeInstanceOf(ErroPermanenteDoEvento);
    expect(erro).toMatchObject({ name: 'PayloadInvalido', message: 'payload inválido no evento auth.teste' });
    expect(inspect(erro, { depth: null })).not.toMatch(/arroba|123\.456/);
  });
});

function capturar(payload: unknown): unknown {
  try {
    return lerPayload(Esquema, evento(payload));
  } catch (erro) {
    return erro;
  }
}
