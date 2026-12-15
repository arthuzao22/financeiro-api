import { describe, expect, it } from 'vitest';
import { Base32 } from '../base32.js';
import type { GeradorDeAleatorios } from '../gerador-de-aleatorios.js';
import { Totp } from '../totp.js';

class AleatoriosFixos implements GeradorDeAleatorios {
  pedidos: number[] = [];

  bytes(quantidade: number): Buffer {
    this.pedidos.push(quantidade);
    return Buffer.alloc(quantidade, 0xab);
  }
}

/** Segredo SHA1 das RFC 4226 (Apêndice D) e 6238 (Apêndice B): "12345678901234567890" em ASCII. */
const SEGREDO = Base32.codificar(Buffer.from('12345678901234567890'));
const totp = new Totp(new AleatoriosFixos());
const emSegundos = (segundos: number): Date => new Date(segundos * 1000);

/** RFC 4226 Apêndice D: HOTP com contador 0 a 9. */
const HOTP_RFC_4226 = [
  '755224',
  '287082',
  '359152',
  '969429',
  '338314',
  '254676',
  '287922',
  '162583',
  '399871',
  '520489',
];

/** RFC 6238 Apêndice B (SHA1, 8 dígitos) truncado para 6: os 6 últimos dígitos do mesmo valor. */
const TOTP_RFC_6238: readonly (readonly [number, string])[] = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
];

describe('Totp: vetores das RFCs', () => {
  it.each(HOTP_RFC_4226.map((codigo, contador) => [contador, codigo] as const))(
    'RFC 4226: contador %i gera %s',
    (contador, codigo) => {
      expect(totp.codigoNoPasso(SEGREDO, contador)).toBe(codigo);
    },
  );

  it.each(TOTP_RFC_6238)('RFC 6238: T=%i gera os 6 últimos dígitos de %s', (segundos, oitoDigitos) => {
    const passo = totp.passoEm(emSegundos(segundos));
    expect(totp.codigoNoPasso(SEGREDO, passo)).toBe(oitoDigitos.slice(-6));
  });
});

describe('Totp: segredo e passo', () => {
  it('gera 20 bytes do gerador injetado, em Base32 (32 caracteres)', () => {
    const aleatorios = new AleatoriosFixos();
    const segredo = new Totp(aleatorios).gerarSegredo();
    expect(aleatorios.pedidos).toEqual([20]);
    expect(segredo).toMatch(/^[A-Z2-7]{32}$/);
    expect(Base32.decodificar(segredo).equals(Buffer.alloc(20, 0xab))).toBe(true);
  });

  it('passo de 30 s: 0 a 29 é o passo 0; 30 é o passo 1', () => {
    expect(totp.passoEm(emSegundos(29))).toBe(0);
    expect(totp.passoEm(emSegundos(30))).toBe(1);
    expect(totp.passoEm(new Date(59_999))).toBe(1);
  });
});

describe('Totp: verificar', () => {
  const agora = emSegundos(1111111111);
  const atual = totp.passoEm(agora);
  const codigo = (passo: number): string => totp.codigoNoPasso(SEGREDO, passo);

  it('aceita o código do passo atual e devolve o passo', () => {
    expect(totp.verificar({ segredo: SEGREDO, codigo: '050471', agora, ultimoPasso: null })).toEqual({
      valido: true,
      passo: atual,
    });
  });

  it('aceita ±1 passo (relógio do celular adiantado ou atrasado)', () => {
    expect(totp.verificar({ segredo: SEGREDO, codigo: codigo(atual - 1), agora, ultimoPasso: null })).toEqual(
      {
        valido: true,
        passo: atual - 1,
      },
    );
    expect(totp.verificar({ segredo: SEGREDO, codigo: codigo(atual + 1), agora, ultimoPasso: null })).toEqual(
      {
        valido: true,
        passo: atual + 1,
      },
    );
  });

  it('recusa fora da janela (±2 passos)', () => {
    expect(totp.verificar({ segredo: SEGREDO, codigo: codigo(atual - 2), agora, ultimoPasso: null })).toEqual(
      { valido: false, passo: null },
    );
    expect(totp.verificar({ segredo: SEGREDO, codigo: codigo(atual + 2), agora, ultimoPasso: null })).toEqual(
      { valido: false, passo: null },
    );
  });

  it('anti-replay: recusa passo menor ou igual ao último usado', () => {
    expect(totp.verificar({ segredo: SEGREDO, codigo: codigo(atual), agora, ultimoPasso: atual })).toEqual({
      valido: false,
      passo: null,
    });
    expect(
      totp.verificar({ segredo: SEGREDO, codigo: codigo(atual - 1), agora, ultimoPasso: atual - 1 }),
    ).toEqual({
      valido: false,
      passo: null,
    });
    expect(
      totp.verificar({ segredo: SEGREDO, codigo: codigo(atual), agora, ultimoPasso: atual - 1 }),
    ).toEqual({ valido: true, passo: atual });
  });

  it('recusa formato inválido sem calcular nada', () => {
    for (const invalido of ['', '05047', '0504711', '05047a', ' 050471', '０５０４７１']) {
      expect(
        totp.verificar({ segredo: SEGREDO, codigo: invalido, agora, ultimoPasso: null }),
        invalido,
      ).toEqual({
        valido: false,
        passo: null,
      });
    }
  });

  it('recusa código de outro segredo', () => {
    const outro = Base32.codificar(Buffer.alloc(20, 1));
    expect(totp.verificar({ segredo: outro, codigo: '050471', agora, ultimoPasso: null }).valido).toBe(false);
  });
});

describe('Totp: otpauthUri', () => {
  it('monta a Key URI com emissor, conta codificada e parâmetros explícitos', () => {
    const uri = totp.otpauthUri({
      emissor: 'ZFlow',
      conta: 'ana+admin@zanart.com.br',
      segredo: 'JBSWY3DPEHPK3PXP',
    });
    expect(uri).toBe(
      'otpauth://totp/ZFlow:ana%2Badmin%40zanart.com.br?secret=JBSWY3DPEHPK3PXP&issuer=ZFlow&algorithm=SHA1&digits=6&period=30',
    );
  });

  it('codifica espaço e caracteres especiais do emissor e da conta', () => {
    const uri = totp.otpauthUri({ emissor: 'Z Flow&Co', conta: 'joão @x', segredo: 'MZXW6' });
    const url = new URL(uri);
    expect(url.protocol).toBe('otpauth:');
    expect(url.host).toBe('totp');
    expect(decodeURIComponent(url.pathname)).toBe('/Z Flow&Co:joão @x');
    expect(uri).toContain('/Z%20Flow%26Co:jo%C3%A3o%20%40x?');
    expect(url.searchParams.get('issuer')).toBe('Z Flow&Co');
    expect(url.searchParams.get('secret')).toBe('MZXW6');
  });
});
