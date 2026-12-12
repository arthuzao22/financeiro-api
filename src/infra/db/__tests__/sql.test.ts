import { describe, expect, it } from 'vitest';
import { identificador } from '../sql.js';

const COLUNAS = ['status', 'organizacao_id'] as const;

describe('identificador', () => {
  it('põe entre aspas um nome da lista fechada', () => {
    expect(identificador('organizacao_id', COLUNAS).sql).toBe('"organizacao_id"');
  });

  it('recusa nome fora da lista, mesmo vindo como string qualquer', () => {
    const permitidos: readonly string[] = COLUNAS;
    expect(() => identificador<string>('status"; drop table x; --', permitidos)).toThrow(
      'fora da lista fechada',
    );
  });
});
