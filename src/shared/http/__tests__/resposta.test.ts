import { describe, expect, it } from 'vitest';
import { Resposta } from '../resposta.js';

describe('Resposta', () => {
  it('ok envolve os dados sem meta', () => {
    expect(Resposta.ok({ id: '1' })).toEqual({ dados: { id: '1' } });
  });

  it('criado envolve os dados sem meta', () => {
    expect(Resposta.criado({ id: '1' })).toEqual({ dados: { id: '1' } });
  });

  it('lista inclui meta.proximoCursor', () => {
    expect(Resposta.lista([{ id: '1' }], 'abc')).toEqual({
      dados: [{ id: '1' }],
      meta: { proximoCursor: 'abc' },
    });
  });

  it('lista na última página traz proximoCursor null (e não omite meta)', () => {
    expect(Resposta.lista([], null)).toEqual({ dados: [], meta: { proximoCursor: null } });
  });

  it('erro monta { erro: { codigo, mensagem, detalhes, requestId } }', () => {
    expect(Resposta.erro('validacao', 'Inválido', { detalhes: { campos: [] }, requestId: 'req-1' })).toEqual({
      erro: { codigo: 'validacao', mensagem: 'Inválido', detalhes: { campos: [] }, requestId: 'req-1' },
    });
  });
});
