// S1.7 · cartas de convite (pendência S1.4 (c), D32): nome da empresa entre aspas, sem quebra de linha
// nem invisível, sem cara de domínio ou URL, cortado em 80 grafemas; fecho "Se não reconhece".
import { describe, expect, it } from 'vitest';
import { CartasDeEmail } from '../emails/cartas-de-email.js';

const ORIGEM = 'https://painel.zflow.test';
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde';
const cartas = new CartasDeEmail(ORIGEM, {
  redefinicaoMinutos: 30,
  conviteHoras: 48,
  verificacaoHoras: 48,
  bloqueioMinutos: 15,
  falhasParaBloquear: 5,
});

function assunto(organizacao: string): string {
  return cartas.convite({ email: 'p@teste.local', organizacao }, TOKEN).assunto;
}

/** O nome como saiu no assunto (sem o prefixo e as aspas). */
function nome(organizacao: string): string {
  return assunto(organizacao)
    .replace(/^Convite de "/, '')
    .replace(/"$/, '');
}

function links(texto: string): string[] {
  return texto.match(/https?:\/\/\S+/g) ?? [];
}

describe('CartasDeEmail: nome da empresa no convite', () => {
  it('vai entre aspas no assunto e no texto, nas duas cartas', () => {
    const dados = { email: 'p@teste.local', organizacao: 'Padaria' };
    for (const carta of [cartas.convite(dados, TOKEN), cartas.conviteComConta(dados, TOKEN)]) {
      expect(carta.assunto).toBe('Convite de "Padaria"');
      expect(carta.texto.startsWith('"Padaria" convidou você')).toBe(true);
    }
  });

  it('www.evil.com/login vira www․evil․com∕login (sem link a mais)', () => {
    expect(nome('www.evil.com/login')).toBe('www․evil․com∕login');
    const carta = cartas.convite({ email: 'p@teste.local', organizacao: 'https://evil.com/x' }, TOKEN);
    expect(links(carta.texto)).toHaveLength(1);
    expect(carta.texto).not.toContain('evil.com');
  });

  it('pontos largos e ideográficos entre letras também são neutralizados; ponto final fica', () => {
    expect(nome('evil．com')).toBe('evil․com');
    expect(nome('evil。com')).toBe('evil․com');
    expect(nome('Padaria Ltda.')).toBe('Padaria Ltda.');
    expect(nome('Barra\\Invertida')).toBe('Barra∕Invertida');
  });

  it('sem \\n, \\r, tab nem zero-width; espaços colapsados', () => {
    const limpo = nome('Pa​da‍ria\nBcc: x@y\r\n\tLtda fim﻿   !');
    expect(limpo).toBe('Pa da ria Bcc: x@y Ltda fim !');
    expect(assunto('A\nB')).not.toMatch(/[\r\n]/);
  });

  it('aspas duplas do nome viram simples (não fecham as aspas do texto)', () => {
    expect(nome('A "Melhor" “Loja”')).toBe("A 'Melhor' 'Loja'");
  });

  it('cortado em 80 grafemas com reticências; 80 cabem inteiros', () => {
    expect(nome('a'.repeat(80))).toBe('a'.repeat(80));
    const cortado = nome('b'.repeat(81));
    expect(cortado).toBe(`${'b'.repeat(79)}…`);
    expect(
      Array.from(new Intl.Segmenter('pt-BR', { granularity: 'grapheme' }).segment(cortado)),
    ).toHaveLength(80);
  });

  it('o corte não parte emoji nem acento combinado', () => {
    for (const emoji of ['🇧🇷', '👍🏽']) {
      expect(nome(emoji.repeat(100))).toBe(`${emoji.repeat(79)}…`);
    }
    expect(nome('e\u0301'.repeat(90))).toBe(`${'e\u0301'.repeat(79)}…`);
  });

  it('o ZWJ (zero-width) também sai: o emoji composto vira os emojis separados', () => {
    expect(nome('👨\u200D👩')).toBe('👨 👩');
  });

  it('o espaço antes das reticências sai', () => {
    expect(nome(`${'c'.repeat(78)} dddd`)).toBe(`${'c'.repeat(78)}…`);
  });

  it('nome só com invisíveis ou espaços → Uma empresa, sem aspas', () => {
    expect(assunto('​ \n ')).toBe('Convite de Uma empresa');
  });
});

describe('CartasDeEmail: as duas cartas de convite', () => {
  it('convite (sem conta): cria a senha, 48 h, um link /aceitar-convite e "Se não reconhece"', () => {
    const carta = cartas.convite({ email: 'novo@teste.local', organizacao: 'Padaria' }, TOKEN);
    expect(carta.para).toBe('novo@teste.local');
    expect(carta.texto).toContain('Crie sua senha');
    expect(carta.texto).toContain('48 horas');
    expect(carta.texto).toContain('Se não reconhece');
    expect(links(carta.texto)).toEqual([`${ORIGEM}/aceitar-convite?token=${TOKEN}`]);
  });

  it('conviteComConta: entra com a conta, 48 h, o mesmo link e "Se não reconhece"', () => {
    const carta = cartas.conviteComConta({ email: 'velho@teste.local', organizacao: 'Padaria' }, TOKEN);
    expect(carta.para).toBe('velho@teste.local');
    expect(carta.texto).toContain('Entre com a sua conta');
    expect(carta.texto).not.toContain('Crie sua senha');
    expect(carta.texto).toContain('48 horas');
    expect(carta.texto).toContain('Se não reconhece');
    expect(links(carta.texto)).toEqual([`${ORIGEM}/aceitar-convite?token=${TOKEN}`]);
  });
});
