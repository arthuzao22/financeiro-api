import { describe, expect, it } from 'vitest';
import { z, type ZodType } from 'zod';
import { Competencia } from '../../../domain/valores/competencia.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Documento } from '../../../domain/valores/documento.js';
import { Percentual } from '../../../domain/valores/percentual.js';
import { ErroValidacao } from '../../errors/index.js';
import {
  CamposPeriodo,
  CompetenciaSchema,
  DataSchema,
  DinheiroComSinalSchema,
  DinheiroSchema,
  DocumentoSchema,
  exigirInicioAteFim,
  EmailSchema,
  JustificativaSchema,
  PaginacaoSchema,
  PercentualSchema,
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

  it('devolve sempre em minúsculas: maiúsculas são o mesmo id (RFC 9562)', () => {
    const id = '0195f0c2-7b3a-7abc-8def-000000000001';
    expect(UuidSchema.parse(id.toUpperCase())).toBe(id);
    expect(UuidSchema.parse(id)).toBe(id);
  });

  it('o contrato não muda: mesmo JSON Schema de z.uuid()', () => {
    for (const io of ['input', 'output'] as const) {
      expect(z.toJSONSchema(UuidSchema, { io })).toEqual(z.toJSONSchema(z.uuid(), { io }));
    }
  });
});

describe('DataSchema', () => {
  it.each(['2024-02-29', '2026-01-31', '2026-12-31', '0001-01-01', '9999-12-31'])('aceita %s', (data) => {
    expect(DataSchema.parse(data)).toBe(data);
  });

  it.each([
    '0000-01-01',
    '2026-02-29',
    '2026-13-01',
    '2026-04-31',
    '2026-1-1',
    '2026-01-01T00:00:00Z',
    '01/02/2026',
  ])('recusa %s', (data) => {
    expect(aceita(DataSchema, data)).toBe(false);
  });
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

  it.each([
    ['nulo (o Postgres recusa)', 'Lançado\u0000 errado no sistema'],
    ['sino', 'Lançado\u0007 errado no sistema'],
    ['DEL', 'Lançado\u007F errado no sistema'],
    ['NEL (controle C1)', 'Lançado\u0085 errado no sistema'],
    ['tabulação', 'Lançado\terrado no sistema'],
    ['separador de linha U+2028', 'Lançado\u2028errado no sistema'],
    ['separador de parágrafo U+2029', 'Lançado\u2029errado no sistema'],
  ])('RN-17: recusa caractere de controle (%s) com 400', (_caso, texto) => {
    const resultado = JustificativaSchema.safeParse(texto);
    expect(resultado.success).toBe(false);
    if (resultado.success) return;
    expect(ErroValidacao.deZod(resultado.error).codigo).toBe('validacao');
  });

  it('RN-17: aceita quebra de linha (\\n e \\r\\n)', () => {
    expect(aceita(JustificativaSchema, 'Lançado errado\nno sistema')).toBe(true);
    expect(aceita(JustificativaSchema, 'Lançado errado\r\nno sistema')).toBe(true);
  });

  it('RN-17: o teto conta code points, não unidades UTF-16 (500 emojis cabem)', () => {
    expect(aceita(JustificativaSchema, '😀'.repeat(500))).toBe(true);
    expect(aceita(JustificativaSchema, '😀'.repeat(501))).toBe(false);
  });

  it('RN-17: o teto vale para o texto em NFC (acentos decompostos que viram 500)', () => {
    expect(aceita(JustificativaSchema, 'e\u0301'.repeat(500))).toBe(true);
    expect(aceita(JustificativaSchema, 'e\u0301'.repeat(501))).toBe(false);
  });

  it('RN-17: os invisíveis não contam no teto', () => {
    expect(aceita(JustificativaSchema, `${'a'.repeat(250)}${'\u200B'.repeat(10)}${'a'.repeat(250)}`)).toBe(
      true,
    );
  });

  it('recusa texto bruto absurdo antes de normalizar', () => {
    expect(aceita(JustificativaSchema, 'e\u0301'.repeat(1001))).toBe(false);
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

/** Valida como o `ValidadorEntrada` faz: falha do Zod vira `ErroValidacao.deZod` (400 `validacao`). */
function erroDoCorpo(schema: ZodType, corpo: unknown): ErroValidacao {
  const resultado = schema.safeParse(corpo);
  if (resultado.success) throw new Error('deveria ter recusado o corpo');
  return ErroValidacao.deZod(resultado.error);
}

describe('DinheiroSchema (RN-06: só string decimal sem sinal, até 2 casas)', () => {
  it.each([
    ['1234.56', 123456n],
    ['1234.5', 123450n],
    ['0.01', 1n],
    ['9999999999999.99', 999999999999999n],
  ])('RN-06: "%s" vira Dinheiro de %s centavos', (texto, centavos) => {
    const valor = DinheiroSchema.parse(texto);
    expect(valor).toBeInstanceOf(Dinheiro);
    expect(valor.centavos).toBe(centavos);
  });

  it.each([12.5, 12, 0.1 + 0.2, null, undefined, true])('RN-06: recusa JSON %s (não é string)', (valor) => {
    expect(aceita(DinheiroSchema, valor)).toBe(false);
  });

  it.each([
    '1234.567',
    '1234.560',
    '-1.00',
    '+1.00',
    '1,50',
    '1e3',
    '',
    '10000000000000.00',
    '0.30000000000000004',
  ])('RN-06: recusa "%s" sem arredondar', (texto) => {
    expect(aceita(DinheiroSchema, texto)).toBe(false);
  });
});

describe('DinheiroComSinalSchema (saldo inicial)', () => {
  it.each([
    ['-1234.56', -123456n],
    ['1234.56', 123456n],
    ['-0.00', 0n],
  ])('RN-06: "%s" vira Dinheiro de %s centavos', (texto, centavos) => {
    const valor = DinheiroComSinalSchema.parse(texto);
    expect(valor).toBeInstanceOf(Dinheiro);
    expect(valor.centavos).toBe(centavos);
  });

  it.each([-12.5, '-1.234', '--1.00', '+1.00', '−1.00'])('RN-06: recusa %s', (valor) => {
    expect(aceita(DinheiroComSinalSchema, valor)).toBe(false);
  });
});

describe('PercentualSchema', () => {
  it.each([
    ['2', 20000n],
    ['12.5', 125000n],
    ['0.0333', 333n],
    ['999.9999', 9999999n],
  ])('"%s" vira Percentual de %s unidades', (texto, unidades) => {
    const valor = PercentualSchema.parse(texto);
    expect(valor).toBeInstanceOf(Percentual);
    expect(valor.unidades).toBe(unidades);
  });

  it.each([2.5, 2, '0.00001', '-1', '1000', '12,5'])('recusa %s', (valor) => {
    expect(aceita(PercentualSchema, valor)).toBe(false);
  });
});

describe('DocumentoSchema', () => {
  it.each([
    ['529.982.247-25', 'cpf', '52998224725'],
    ['11.222.333/0001-81', 'cnpj', '11222333000181'],
    ['12.abc.345/01de-35', 'cnpj', '12ABC34501DE35'],
  ])('"%s" vira Documento %s normalizado', (texto, tipo, normalizado) => {
    const valor = DocumentoSchema.parse(texto);
    expect(valor).toBeInstanceOf(Documento);
    expect(valor.tipo).toBe(tipo);
    expect(valor.valor).toBe(normalizado);
  });

  it.each([52998224725, '529.982.247-26', '11.222.333/0001-82', '12ABC34501DEA5', ''])(
    'recusa %s sem lançar dentro do Zod',
    (valor) => {
      expect(aceita(DocumentoSchema, valor)).toBe(false);
    },
  );

  it('recusa texto com mais de 18 caracteres (teto da forma mascarada)', () => {
    expect(aceita(DocumentoSchema, '12.ABC.345/01DE-35')).toBe(true);
    const resultado = DocumentoSchema.safeParse(` 12.ABC.345/01DE-35`);
    expect(resultado.success).toBe(false);
    expect(resultado.error?.issues).toHaveLength(1);
    expect(aceita(DocumentoSchema, '1'.repeat(10_000))).toBe(false);
  });

  it('o erro 400 aponta o campo e não repete o documento', () => {
    const erro = erroDoCorpo(z.object({ documento: DocumentoSchema }), { documento: '529.982.247-26' });
    expect(erro.status).toBe(400);
    expect(erro.codigo).toBe('validacao');
    expect(erro.detalhes).toEqual({ campos: [{ caminho: 'documento', mensagem: 'CPF ou CNPJ inválido' }] });
    expect(JSON.stringify(erro.detalhes)).not.toContain('52998224726');
    expect(JSON.stringify(erro.detalhes)).not.toContain('529.982.247-26');
  });
});

describe('CompetenciaSchema', () => {
  it('RN-02: "2027-03" vira Competencia', () => {
    const valor = CompetenciaSchema.parse('2027-03');
    expect(valor).toBeInstanceOf(Competencia);
    expect(valor.paraTexto()).toBe('2027-03');
  });

  it.each(['2027-13', '2027-00', '2027-3', '27-03', '2027/03', '2027-03-01', '1999-12', 202703])(
    'RN-02: recusa %s sem lançar dentro do Zod',
    (valor) => {
      expect(aceita(CompetenciaSchema, valor)).toBe(false);
    },
  );
});

describe('CompetenciaSchema: uma issue por campo', () => {
  it.each(['2027-13', '2027/03', '1999-12'])('"%s" gera uma única issue', (valor) => {
    expect(CompetenciaSchema.safeParse(valor).error?.issues).toHaveLength(1);
  });
});

describe('schemas de valor no corpo: 400 validacao com o caminho do campo', () => {
  const Corpo = z
    .object({
      valor: DinheiroSchema,
      saldoInicial: DinheiroComSinalSchema,
      juros: PercentualSchema,
      competencia: CompetenciaSchema,
      parcelas: z.array(z.object({ valor: DinheiroSchema })),
    })
    .strict();
  const valido = {
    valor: '100.00',
    saldoInicial: '-50.00',
    juros: '2',
    competencia: '2027-03',
    parcelas: [{ valor: '33.33' }, { valor: '66.67' }],
  };

  it('corpo válido sai com os value objects', () => {
    const corpo = Corpo.parse(valido);
    expect(corpo.valor.centavos).toBe(10000n);
    expect(corpo.saldoInicial.centavos).toBe(-5000n);
    expect(corpo.juros.unidades).toBe(20000n);
    expect(corpo.competencia.paraTexto()).toBe('2027-03');
    expect(corpo.parcelas.map((parcela) => parcela.valor.centavos)).toEqual([3333n, 6667n]);
  });

  it('RN-06: um campo por problema, com o caminho (inclusive dentro da lista)', () => {
    const erro = erroDoCorpo(Corpo, {
      ...valido,
      valor: 100,
      saldoInicial: '-50.001',
      juros: '-2',
      competencia: '2027-13',
      parcelas: [{ valor: '33.33' }, { valor: '-66.67' }],
    });
    expect(erro.status).toBe(400);
    expect(erro.codigo).toBe('validacao');
    const caminhos = z
      .object({ campos: z.array(z.object({ caminho: z.string() })) })
      .parse(erro.detalhes)
      .campos.map((campo) => campo.caminho);
    expect([...caminhos].sort()).toEqual([
      'competencia',
      'juros',
      'parcelas.1.valor',
      'saldoInicial',
      'valor',
    ]);
  });
});
