import { describe, expect, it } from 'vitest';
import { z, type ZodType } from 'zod';
import { CepSchema, FusoSchema, TelefoneSchema, textoDeCadastro, UfSchema, UFS } from '../schemas-comuns.js';

const aceita = (schema: ZodType, valor: unknown): boolean => schema.safeParse(valor).success;

describe('FusoSchema', () => {
  it.each([
    'America/Sao_Paulo',
    'UTC',
    'Etc/UTC',
    'Etc/GMT+3',
    'America/Argentina/Buenos_Aires',
    'Asia/Kolkata',
    'Asia/Calcutta',
    'Europe/Kyiv',
    'Brazil/East',
    'AMERICA/SAO_PAULO',
  ])('aceita %s e grava como veio', (fuso) => {
    expect(FusoSchema.parse(fuso)).toBe(fuso);
  });

  it.each(['Marte/Base', 'america/sao_paulo', '+03:00', '', 'America/Sao_Paulo '])('recusa %j', (fuso) => {
    expect(aceita(FusoSchema, fuso)).toBe(false);
  });

  it('recusa mais de 64 caracteres (antes de chegar ao Intl) e aceita até 64 se for fuso', () => {
    const resultado = FusoSchema.safeParse(`America/${'X'.repeat(57)}`);
    expect(resultado.success).toBe(false);
    expect(resultado.error?.issues).toHaveLength(1);
    expect(resultado.error?.issues[0]?.code).toBe('too_big');
  });

  it('fuso desconhecido explica o formato', () => {
    expect(FusoSchema.safeParse('Marte/Base').error?.issues[0]?.message).toContain('America/Sao_Paulo');
  });

  it('recusa o que não é texto', () => {
    expect(aceita(FusoSchema, 3)).toBe(false);
    expect(aceita(FusoSchema, null)).toBe(false);
  });
});

describe('UfSchema', () => {
  it.each(['S', 'SPX'])('recusa %j pelo tamanho', (uf) => {
    expect(aceita(UfSchema, uf)).toBe(false);
  });

  it('as 27 UFs, sem repetição', () => {
    expect(UFS).toHaveLength(27);
    expect(new Set(UFS).size).toBe(27);
  });

  it.each(UFS)('aceita %s', (uf) => {
    expect(UfSchema.parse(uf)).toBe(uf);
  });

  it.each([
    ['sp', 'SP'],
    [' rj ', 'RJ'],
    ['Df', 'DF'],
  ])('normaliza %j → %s', (entrada, esperado) => {
    expect(UfSchema.parse(entrada)).toBe(esperado);
  });

  it.each(['XX', 'S', 'SPX', '', 'S P', '12'])('recusa %j', (uf) => {
    expect(aceita(UfSchema, uf)).toBe(false);
  });
});

describe('CepSchema', () => {
  it.each([
    ['01310-100', '01310100'],
    ['01310100', '01310100'],
    [' 69005-010 ', '69005010'],
  ])('%j → %s', (entrada, esperado) => {
    expect(CepSchema.parse(entrada)).toBe(esperado);
  });

  it.each(['0131010', '013101000', '01310--100', '0131-0100', '01310-10A', 'abcde-fgh', '', '01310 100'])(
    'recusa %j',
    (cep) => {
      expect(aceita(CepSchema, cep)).toBe(false);
    },
  );
});

describe('TelefoneSchema', () => {
  it.each([
    ['(11) 3333-4444', '(11) 3333-4444'],
    ['+55 11 99999-8888', '+55 11 99999-8888'],
    ['11.3333.4444', '11.3333.4444'],
    ['  1133334444  ', '1133334444'],
    ['12345678', '12345678'],
  ])('aceita %j como veio (só aparado)', (entrada, esperado) => {
    expect(TelefoneSchema.parse(entrada)).toBe(esperado);
  });

  it.each([
    ['curto (7)', '1234567'],
    ['longo (21)', '1'.repeat(21)],
    ['letras', 'ligue 3333-4444'],
    ['+ no meio', '11+33334444'],
    ['vazio', ''],
    ['só pontuação (sem 8 dígitos)', '((((((((--'],
    ['oito pontos', '........'],
    ['7 dígitos com máscara', '(11) 333-44'],
  ])('recusa %s', (...[, telefone]) => {
    expect(aceita(TelefoneSchema, telefone)).toBe(false);
  });

  it('recusa caractere de controle no meio do número', () => {
    expect(aceita(TelefoneSchema, '(11) 3333\n4444')).toBe(false);
    expect(aceita(TelefoneSchema, '(11)\t3333-4444')).toBe(false);
  });
});

describe('textoDeCadastro', () => {
  const nome = textoDeCadastro(10);

  it('apara e aceita até o teto', () => {
    expect(nome.parse('  Loja  ')).toBe('Loja');
    expect(nome.parse('A'.repeat(10))).toBe('A'.repeat(10));
    expect(nome.parse('São João')).toBe('São João');
  });

  it('o teto conta depois de aparar', () => {
    expect(nome.parse(`  ${'A'.repeat(10)}  `)).toBe('A'.repeat(10));
  });

  it.each([
    ['acima do teto', 'A'.repeat(11)],
    ['vazio', ''],
    ['só espaços', '   '],
    ['quebra de linha', 'Loja\nNova'],
    ['retorno de carro', 'Loja\rNova'],
    ['tab', 'Loja\tNova'],
    ['nulo', 'Loja\u0000'],
    ['controle C1', 'Loja\u0085'],
    ['espaço de largura zero U+200B', 'Lo\u200Bja'],
    ['inversão bidi U+202E', 'Loja\u202Eanidrac'],
    ['BOM U+FEFF no meio', 'Lo\uFEFFja'],
    ['separador de linha U+2028', 'Loja\u2028Nova'],
    ['separador de parágrafo U+2029', 'Loja\u2029Nova'],
    ['hífen invisível U+00AD', 'Lo\u00ADja'],
    ['tag de idioma U+E0001', 'Loja\u{E0001}'],
  ])('recusa %s', (...[, texto]) => {
    expect(aceita(nome, texto)).toBe(false);
  });

  it.each([
    ['acento e cedilha', 'Açaí Pão'],
    ['emoji simples', 'Loja 😀'],
    ['emoji com seletor de variação', 'Loja ❤️'],
    ['bandeira', 'Loja 🇧🇷'],
    ['emoji com tom de pele', 'Loja 👍🏽'],
  ])('aceita %s', (...[, texto]) => {
    expect(nome.parse(texto)).toBe(texto);
  });

  it('BOM nas pontas sai no trim (o JS trata U+FEFF como espaço): o que se grava não o contém', () => {
    expect(nome.parse('\uFEFFLoja\uFEFF')).toBe('Loja');
  });

  it('caractere de controle ou invisível tem mensagem própria', () => {
    expect(nome.safeParse('a\nb').error?.issues[0]?.message).toBe(
      'Caractere de controle ou invisível não é aceito',
    );
  });

  it('o contrato leva um pattern equivalente para os casos do plano básico', () => {
    const { pattern } = z.object({ pattern: z.string() }).parse(nome.meta());
    const regra = new RegExp(pattern);
    expect(regra.test('Açaí 😀')).toBe(true);
    for (const proibido of ['\n', '\u200B', '\u202E', '\uFEFF', '\u2028', '\u00AD']) {
      expect(regra.test(`a${proibido}b`)).toBe(false);
    }
  });
});
