import type { ErrorEvent } from '@sentry/node';
import { describe, expect, it } from 'vitest';
import { EXTRAS_PERMITIDOS, filtrarEventoDoSentry } from '../filtro-do-sentry.js';

/** Erro com `code`, como os do driver `pg` e do Prisma. */
class ErroComCodigo extends Error {
  constructor(
    override readonly name: string,
    readonly code?: string,
  ) {
    super('insert ... values (123.456.789-09)');
  }
}

function evento(extra?: ErrorEvent['extra']): ErrorEvent {
  return {
    type: undefined,
    exception: { values: [{ type: 'DatabaseError', value: 'insert ... values (123.456.789-09)' }] },
    ...(extra === undefined ? {} : { extra }),
  };
}

describe('filtrarEventoDoSentry', () => {
  it('extra só com as chaves da lista (ids, códigos e molde da rota)', () => {
    const extra = {
      requestId: 'r',
      metodo: 'GET',
      caminho: '/api/v1/x/:id',
      cpf: '123',
      valor: '10.00',
      job: 'j',
    };

    const filtrado = filtrarEventoDoSentry(evento(extra), { originalException: new Error('x') });

    expect(filtrado.extra).toEqual({ requestId: 'r', metodo: 'GET', caminho: '/api/v1/x/:id', job: 'j' });
  });

  it('a lista é a combinada: requestId, metodo, caminho, job, varredura, eventoId, tipo, codigo', () => {
    expect([...EXTRAS_PERMITIDOS].sort()).toEqual(
      ['caminho', 'codigo', 'eventoId', 'job', 'metodo', 'requestId', 'tipo', 'varredura'].sort(),
    );
  });

  it('erro de banco sai sem a mensagem: só "nome código"', () => {
    const filtrado = filtrarEventoDoSentry(evento(), {
      originalException: new ErroComCodigo('DatabaseError', '23505'),
    });

    expect(filtrado.exception?.values).toEqual([{ type: 'DatabaseError', value: 'DatabaseError 23505' }]);
    expect(JSON.stringify(filtrado)).not.toContain('123.456');
  });

  it('erro de banco sem código sai só com o nome', () => {
    const original = new ErroComCodigo('PrismaClientUnknownRequestError');
    const filtrado = filtrarEventoDoSentry(evento(), { originalException: original });

    expect(filtrado.exception?.values?.[0]?.value).toBe('PrismaClientUnknownRequestError');
  });

  it('erro comum mantém a mensagem; evento sem extra continua sem extra', () => {
    const filtrado = filtrarEventoDoSentry(evento(), { originalException: new Error('falha comum') });

    expect(filtrado.exception?.values?.[0]?.value).toBe('insert ... values (123.456.789-09)');
    expect(filtrado).not.toHaveProperty('extra');
  });

  it('evento sem exception (captureMessage) passa, com o extra filtrado', () => {
    const filtrado = filtrarEventoDoSentry(
      { type: undefined, message: 'evento do outbox desistido', extra: { eventoId: '1', payload: '{}' } },
      { originalException: undefined },
    );

    expect(filtrado).toEqual({
      type: undefined,
      message: 'evento do outbox desistido',
      extra: { eventoId: '1' },
    });
  });
});
