import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../errors/index.js';
import { Cursor } from '../cursor.js';

const UUID = '0195f0c2-7b3a-7000-8000-000000000001';

const paraBase64url = (texto: string): string => Buffer.from(texto).toString('base64url');

function erroAoDecodificar(cursor: string): unknown {
  try {
    Cursor.decodificar(cursor);
  } catch (erro) {
    return erro;
  }
  throw new Error('deveria ter recusado o cursor');
}

describe('Cursor', () => {
  it('ida e volta preserva data (com milissegundos) e id', () => {
    const posicao = {
      criadoEm: new Date('2026-03-15T12:34:56.789Z'),
      id: '0195f0c2-0000-7000-8000-000000000001',
    };
    const decodificado = Cursor.decodificar(Cursor.codificar(posicao));
    expect(decodificado.criadoEm.getTime()).toBe(posicao.criadoEm.getTime());
    expect(decodificado.id).toBe(posicao.id);
  });

  it('é base64url: só letras, dígitos, - e _ (sem +, / ou =)', () => {
    const cursor = Cursor.codificar({ criadoEm: new Date('2026-01-01T00:00:00.000Z'), id: UUID });
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each([
    ['lixo que não é JSON', '%%%nao-e-cursor%%%'],
    ['texto vazio', ''],
    ['JSON que não é objeto', paraBase64url('123')],
    ['objeto sem id', paraBase64url(JSON.stringify({ criadoEm: '2026-01-01T00:00:00.000Z' }))],
    ['id vazio', paraBase64url(JSON.stringify({ criadoEm: '2026-01-01T00:00:00.000Z', id: '' }))],
    ['id que não é UUID', paraBase64url(JSON.stringify({ criadoEm: '2026-01-01T00:00:00.000Z', id: 'abc' }))],
    ['criadoEm numérico', paraBase64url(JSON.stringify({ criadoEm: 1, id: UUID }))],
    ['data inexistente', paraBase64url(JSON.stringify({ criadoEm: '2026-02-30T00:00:00Z', id: UUID }))],
    ['data que não é data', paraBase64url(JSON.stringify({ criadoEm: 'ontem', id: UUID }))],
  ])('recusa %s com ErroValidacao cursor_invalido', (_caso, cursor) => {
    const erro = erroAoDecodificar(cursor);
    expect(erro).toBeInstanceOf(ErroValidacao);
    expect(erro).toMatchObject({ status: 400, codigo: 'cursor_invalido' });
  });
});
