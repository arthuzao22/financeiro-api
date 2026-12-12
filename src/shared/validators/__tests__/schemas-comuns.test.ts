import { describe, expect, it } from 'vitest';
import { z, type ZodType } from 'zod';
import {
  CamposPeriodo,
  DataSchema,
  exigirInicioAteFim,
  EmailSchema,
  JustificativaSchema,
  PaginacaoSchema,
  PeriodoSchema,
  UuidSchema,
  VersaoSchema,
} from '../schemas-comuns.js';

const aceita = (schema: ZodType, valor: unknown): boolean => schema.safeParse(valor).success;

describe('UuidSchema', () => {
  it('aceita UUID (v4 e v7) e recusa texto qualquer', () => {
    expect(aceita(UuidSchema, '3f2504e0-4f89-41d3-9a0c-0305e82c3301')).toBe(true);
    expect(aceita(UuidSchema, '0195f0c2-7b3a-7000-8000-000000000001')).toBe(true);
    expect(aceita(UuidSchema, 'nao-e-uuid')).toBe(false);
    expect(aceita(UuidSchema, '')).toBe(false);
  });
});

describe('DataSchema', () => {
  it.each(['2024-02-29', '2026-01-31', '2026-12-31'])('aceita %s', (data) => {
    expect(DataSchema.parse(data)).toBe(data);
  });

  it.each(['2026-02-29', '2026-13-01', '2026-04-31', '2026-1-1', '2026-01-01T00:00:00Z', '01/02/2026'])(
    'recusa %s',
    (data) => {
      expect(aceita(DataSchema, data)).toBe(false);
    },
  );
});

describe('PeriodoSchema', () => {
  it('aceita início antes do fim', () => {
    expect(PeriodoSchema.parse({ inicio: '2026-01-01', fim: '2026-01-31' })).toEqual({
      inicio: '2026-01-01',
      fim: '2026-01-31',
    });
  });

  it('aceita o mesmo dia', () => {
    expect(aceita(PeriodoSchema, { inicio: '2026-05-10', fim: '2026-05-10' })).toBe(true);
  });

  it('recusa período invertido apontando o campo fim', () => {
    const resultado = PeriodoSchema.safeParse({ inicio: '2026-02-01', fim: '2026-01-31' });
    expect(resultado.success).toBe(false);
    expect(resultado.error?.issues.map((issue) => issue.path)).toEqual([['fim']]);
  });

  it('compara por data e não por texto solto: virada de ano invertida é recusada', () => {
    expect(aceita(PeriodoSchema, { inicio: '2026-12-31', fim: '2026-01-01' })).toBe(false);
    expect(aceita(PeriodoSchema, { inicio: '2025-12-31', fim: '2026-01-01' })).toBe(true);
  });

  it('recusa campo extra', () => {
    expect(aceita(PeriodoSchema, { inicio: '2026-01-01', fim: '2026-01-02', empresaId: 'x' })).toBe(false);
  });

  it('recusa data inválida em qualquer ponta', () => {
    expect(aceita(PeriodoSchema, { inicio: '2026-02-29', fim: '2026-03-01' })).toBe(false);
  });
});

describe('exigirInicioAteFim em schema composto', () => {
  const FiltroComPeriodo = z
    .object({ ...PaginacaoSchema.shape, inicio: DataSchema.optional(), fim: DataSchema.optional() })
    .strict()
    .superRefine(exigirInicioAteFim);

  it('sem datas passa (com o padrão da paginação)', () => {
    expect(FiltroComPeriodo.parse({})).toEqual({ limite: 50 });
  });

  it('só uma das datas passa', () => {
    expect(aceita(FiltroComPeriodo, { inicio: '2026-02-01' })).toBe(true);
    expect(aceita(FiltroComPeriodo, { fim: '2026-01-31' })).toBe(true);
  });

  it('mesmo dia e ordem certa passam', () => {
    expect(aceita(FiltroComPeriodo, { inicio: '2026-01-31', fim: '2026-01-31' })).toBe(true);
    expect(aceita(FiltroComPeriodo, { inicio: '2026-01-01', fim: '2026-01-31', limite: '10' })).toBe(true);
  });

  it('invertido recusa apontando fim', () => {
    const resultado = FiltroComPeriodo.safeParse({ inicio: '2026-02-01', fim: '2026-01-31' });
    expect(resultado.error?.issues.map((issue) => issue.path)).toEqual([['fim']]);
  });

  it('campo extra recusa', () => {
    expect(aceita(FiltroComPeriodo, { inicio: '2026-01-01', empresaId: 'x' })).toBe(false);
  });

  it('a composição documentada (CamposPeriodo obrigatórios) também recusa invertido', () => {
    const Composto = z
      .object({ ...PaginacaoSchema.shape, ...CamposPeriodo })
      .strict()
      .superRefine(exigirInicioAteFim);
    expect(aceita(Composto, { inicio: '2026-01-01', fim: '2026-01-02' })).toBe(true);
    expect(aceita(Composto, { inicio: '2026-01-03', fim: '2026-01-02' })).toBe(false);
    expect(aceita(Composto, { inicio: '2026-01-01' })).toBe(false);
  });
});

describe('PaginacaoSchema', () => {
  it('usa limite 50 por padrão e cursor ausente', () => {
    expect(PaginacaoSchema.parse({})).toEqual({ limite: 50 });
  });

  it('converte limite em texto (query string) para número', () => {
    expect(PaginacaoSchema.parse({ limite: '20' })).toEqual({ limite: 20 });
  });

  it('aceita o teto 200 e recusa 201', () => {
    expect(PaginacaoSchema.parse({ limite: 200 }).limite).toBe(200);
    expect(aceita(PaginacaoSchema, { limite: 201 })).toBe(false);
  });

  it.each([0, -1, 1.5, '0', 'abc'])('recusa limite %s', (limite) => {
    expect(aceita(PaginacaoSchema, { limite })).toBe(false);
  });

  it('aceita cursor de 1 a 512 caracteres', () => {
    expect(aceita(PaginacaoSchema, { cursor: 'a' })).toBe(true);
    expect(aceita(PaginacaoSchema, { cursor: 'a'.repeat(512) })).toBe(true);
  });

  it('recusa cursor vazio e cursor com 513 caracteres', () => {
    expect(aceita(PaginacaoSchema, { cursor: '' })).toBe(false);
    expect(aceita(PaginacaoSchema, { cursor: 'a'.repeat(513) })).toBe(false);
  });

  it('recusa campo extra', () => {
    expect(aceita(PaginacaoSchema, { limite: 10, ordem: 'asc' })).toBe(false);
  });
});

describe('JustificativaSchema', () => {
  it('RN-17: apara os espaços', () => {
    expect(JustificativaSchema.parse('   pagamento duplicado   ')).toBe('pagamento duplicado');
  });

  it('RN-17: aceita ausente, vazia e curta (o mínimo é cobrado por exigirJustificativa, 422)', () => {
    expect(JustificativaSchema.parse(undefined)).toBeUndefined();
    expect(JustificativaSchema.parse('')).toBe('');
    expect(JustificativaSchema.parse('   ')).toBe('');
    expect(JustificativaSchema.parse('curta')).toBe('curta');
  });

  it('aceita 500 e recusa 501 caracteres (formato, 400)', () => {
    expect(aceita(JustificativaSchema, 'a'.repeat(500))).toBe(true);
    expect(aceita(JustificativaSchema, 'a'.repeat(501))).toBe(false);
  });

  it('conta o teto depois de aparar', () => {
    expect(aceita(JustificativaSchema, ` ${'a'.repeat(500)} `)).toBe(true);
  });

  it('recusa o que não é texto', () => {
    expect(aceita(JustificativaSchema, 10)).toBe(false);
  });
});

describe('VersaoSchema', () => {
  it('aceita 1 e versões maiores', () => {
    expect(aceita(VersaoSchema, 1)).toBe(true);
    expect(aceita(VersaoSchema, 42)).toBe(true);
  });

  it.each([0, -1, 1.5, '1', null])('recusa %s', (versao) => {
    expect(aceita(VersaoSchema, versao)).toBe(false);
  });
});

describe('EmailSchema', () => {
  it('apara e converte para minúsculas', () => {
    expect(EmailSchema.parse('  Fulano@Exemplo.COM.br ')).toBe('fulano@exemplo.com.br');
  });

  it.each(['nao-e-email', 'fulano@', '@exemplo.com', '', 'a b@exemplo.com'])('recusa %s', (email) => {
    expect(aceita(EmailSchema, email)).toBe(false);
  });
});
