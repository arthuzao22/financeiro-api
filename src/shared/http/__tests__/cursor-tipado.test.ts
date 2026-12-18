import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ErroValidacao } from '../../errors/index.js';
import { CursorTipado } from '../cursor-tipado.js';

const UUID = '0195f0c2-7b3a-7000-8000-000000000001';
const cursor = new CursorTipado(z.object({ vencimento: z.iso.date(), id: z.uuid() }).strict());

const paraBase64url = (texto: string): string => Buffer.from(texto).toString('base64url');

function erroAoDecodificar(texto: string): unknown {
  try {
    cursor.decodificar(texto);
  } catch (erro) {
    return erro;
  }
  throw new Error('deveria ter recusado o cursor');
}

describe('CursorTipado', () => {
  it('ida e volta preserva a posição', () => {
    const posicao = { vencimento: '2027-02-28', id: UUID };
    expect(cursor.decodificar(cursor.codificar(posicao))).toEqual(posicao);
  });

  it('é base64url: só letras, dígitos, - e _', () => {
    expect(cursor.codificar({ vencimento: '2027-01-01', id: UUID })).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each([
    ['lixo que não é JSON', '%%%nao-e-cursor%%%'],
    ['texto vazio', ''],
    ['JSON que não é objeto', paraBase64url('123')],
    ['sem o id', paraBase64url(JSON.stringify({ vencimento: '2027-01-01' }))],
    ['data inexistente', paraBase64url(JSON.stringify({ vencimento: '2027-02-30', id: UUID }))],
    ['id que não é UUID', paraBase64url(JSON.stringify({ vencimento: '2027-01-01', id: 'abc' }))],
    ['campo a mais', paraBase64url(JSON.stringify({ vencimento: '2027-01-01', id: UUID, x: 1 }))],
  ])('recusa %s com ErroValidacao cursor_invalido', (_caso, texto) => {
    const erro = erroAoDecodificar(texto);
    expect(erro).toBeInstanceOf(ErroValidacao);
    expect(erro).toMatchObject({ status: 400, codigo: 'cursor_invalido' });
  });
});
