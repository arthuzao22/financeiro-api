import { describe, expect, it } from 'vitest';
import { Documento } from '../documento.js';
import { esperarErro } from './capturar-erro.js';

describe('Documento: CPF', () => {
  it.each(['529.982.247-25', '52998224725', '529 982 247 25'])('aceita "%s" e normaliza', (entrada) => {
    const documento = Documento.criar(entrada);
    expect(documento.tipo).toBe('cpf');
    expect(documento.valor).toBe('52998224725');
    expect(Documento.ehValido(entrada)).toBe(true);
  });

  it.each([
    ['DV errado', '529.982.247-26'],
    ['todos iguais (1)', '111.111.111-11'],
    ['todos zero', '00000000000'],
    ['com letra', '5299822472A'],
    ['com letra formatado', '529.982.247-2A'],
    ['10 dígitos', '5299822472'],
    ['12 dígitos', '529982247250'],
    ['separador fora da lista', '529_982_247_25'],
    ['tabulação', '52998224725\t'],
    ['dígitos de largura total', '５２９９８２２４７２５'],
    ['vazio', ''],
  ])('recusa CPF %s com documento_invalido, sem repetir a entrada', (_nome, entrada) => {
    expect(Documento.ehValido(entrada)).toBe(false);
    esperarErro(() => Documento.criar(entrada), 'documento_invalido', entrada);
  });

  it('o erro não carrega nem a forma normalizada do documento', () => {
    esperarErro(() => Documento.criar('529.982.247-26'), 'documento_invalido', '52998224726');
  });
});

describe('Documento: CNPJ numérico e alfanumérico', () => {
  it.each([
    ['numérico formatado', '11.222.333/0001-81', '11222333000181'],
    ['numérico sem máscara', '11222333000181', '11222333000181'],
    ['alfanumérico formatado', '12.ABC.345/01DE-35', '12ABC34501DE35'],
    ['alfanumérico sem máscara', '12ABC34501DE35', '12ABC34501DE35'],
    ['alfanumérico minúsculo vira maiúsculo', '12.abc.345/01de-35', '12ABC34501DE35'],
  ])('aceita %s', (_nome, entrada, normalizado) => {
    const documento = Documento.criar(entrada);
    expect(documento.tipo).toBe('cnpj');
    expect(documento.valor).toBe(normalizado);
    expect(Documento.ehValido(entrada)).toBe(true);
  });

  it.each([
    ['DV errado', '11.222.333/0001-82'],
    ['todos zero', '00000000000000'],
    ['todos iguais (1)', '11111111111111'],
    ['13 caracteres', '1122233300018'],
    ['15 caracteres', '112223330001810'],
    ['letras no lugar de dígitos de CPF', 'abc52998224725'],
    ['alfanumérico com DV errado', '12ABC34501DE36'],
    ['alfanumérico com letra no DV', '12ABC34501DEA5'],
    ['caractere fora de [A-Z0-9]', '12ABC34501DE3ß'],
    ['acento', '12ÁBC34501DE35'],
    ['separador fora da lista', '12ABC345_01DE35'],
  ])('recusa CNPJ %s com documento_invalido, sem repetir a entrada', (_nome, entrada) => {
    expect(Documento.ehValido(entrada)).toBe(false);
    esperarErro(() => Documento.criar(entrada), 'documento_invalido', entrada);
  });
});

describe('Documento: igualdade e saída', () => {
  it('iguala pela forma normalizada', () => {
    expect(Documento.criar('12.abc.345/01de-35').igual(Documento.criar('12ABC34501DE35'))).toBe(true);
    expect(Documento.criar('52998224725').igual(Documento.criar('11222333000181'))).toBe(false);
  });

  it.each([
    ['CPF', '529.982.247-25', '***.982.247-**', '52998224725'],
    ['CNPJ numérico', '11.222.333/0001-81', '**.222.333/0001-**', '11222333000181'],
    ['CNPJ alfanumérico', '12.abc.345/01de-35', '**.ABC.345/01DE-**', '12ABC34501DE35'],
  ])(
    '%s: JSON.stringify e toString saem mascarados (dado pessoal); valor fica normalizado',
    (...[, entrada, mascarado, valor]) => {
      const documento = Documento.criar(entrada);
      expect(JSON.stringify({ documento })).toBe(`{"documento":"${mascarado}"}`);
      expect(String(documento)).toBe(mascarado);
      expect(documento.valor).toBe(valor);
      expect(JSON.stringify({ documento })).not.toContain(valor);
      expect(`documento: ${String(documento)}`).not.toContain(valor);
      expect(String(documento).replace(/[^A-Z0-9]/g, '')).not.toBe(valor);
    },
  );
});
