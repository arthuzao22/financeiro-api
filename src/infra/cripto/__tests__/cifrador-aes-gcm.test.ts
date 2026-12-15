import { describe, expect, it } from 'vitest';
import { ErroDeDecifragem } from '../../../domain/autenticacao/erro-de-decifragem.js';
import { CifradorAesGcm } from '../cifrador-aes-gcm.js';

const CHAVE_A = Buffer.alloc(32, 1);
const CHAVE_B = Buffer.alloc(32, 2);
const USUARIO = '0193b3a0-0000-7000-8000-000000000001';
const SEGREDO = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

const falhaSemDetalhe = (decifrar: () => unknown): void => {
  try {
    decifrar();
  } catch (erro) {
    expect(erro).toBeInstanceOf(ErroDeDecifragem);
    expect(erro instanceof Error ? erro.message : '').toBe('Não foi possível decifrar o segredo.');
    return;
  }
  expect.unreachable('deveria ter lançado ErroDeDecifragem');
};

describe('CifradorAesGcm', () => {
  const cifrador = new CifradorAesGcm({ atual: CHAVE_A });

  it('cifra e decifra com a mesma AAD, no formato v1:iv:tag:dado (base64url)', () => {
    const cifrado = cifrador.cifrar(SEGREDO, USUARIO);
    expect(cifrado).toMatch(/^v1:[A-Za-z0-9_-]{16}:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]+$/);
    expect(cifrado).not.toContain(SEGREDO);
    expect(cifrador.decifrar(cifrado, USUARIO)).toBe(SEGREDO);
  });

  it('IV aleatório: o mesmo texto cifra diferente a cada vez', () => {
    expect(cifrador.cifrar(SEGREDO, USUARIO)).not.toBe(cifrador.cifrar(SEGREDO, USUARIO));
  });

  it('recusa AAD diferente (segredo copiado para outro usuário)', () => {
    const cifrado = cifrador.cifrar(SEGREDO, USUARIO);
    falhaSemDetalhe(() => cifrador.decifrar(cifrado, 'outro-usuario'));
  });

  it('recusa dado, tag ou IV alterados', () => {
    const [versao, iv = '', tag = '', dado = ''] = cifrador.cifrar(SEGREDO, USUARIO).split(':');
    const trocarPrimeiro = (parte: string): string => (parte.startsWith('A') ? 'B' : 'A') + parte.slice(1);
    for (const adulterado of [
      [versao, iv, tag, trocarPrimeiro(dado)],
      [versao, iv, trocarPrimeiro(tag), dado],
      [versao, trocarPrimeiro(iv), tag, dado],
    ]) {
      falhaSemDetalhe(() => cifrador.decifrar(adulterado.join(':'), USUARIO));
    }
  });

  it('recusa formato inválido', () => {
    const cifrado = cifrador.cifrar(SEGREDO, USUARIO);
    for (const invalido of [
      '',
      'lixo',
      cifrado.replace('v1', 'v2'),
      `${cifrado}:extra`,
      cifrado.replace(':', ':!'),
    ]) {
      falhaSemDetalhe(() => cifrador.decifrar(invalido, USUARIO));
    }
  });

  it('rotação: decifra com a anterior e cifra sempre com a atual', () => {
    const antigo = new CifradorAesGcm({ atual: CHAVE_A }).cifrar(SEGREDO, USUARIO);
    const rotacao = new CifradorAesGcm({ atual: CHAVE_B, anterior: CHAVE_A });
    expect(rotacao.decifrar(antigo, USUARIO)).toBe(SEGREDO);
    const novo = rotacao.cifrar(SEGREDO, USUARIO);
    expect(new CifradorAesGcm({ atual: CHAVE_B }).decifrar(novo, USUARIO)).toBe(SEGREDO);
    falhaSemDetalhe(() => new CifradorAesGcm({ atual: CHAVE_A }).decifrar(novo, USUARIO));
  });

  it('sem a anterior, o texto da chave antiga não decifra', () => {
    const antigo = new CifradorAesGcm({ atual: CHAVE_A }).cifrar(SEGREDO, USUARIO);
    falhaSemDetalhe(() => new CifradorAesGcm({ atual: CHAVE_B }).decifrar(antigo, USUARIO));
  });

  it('recusa chave que não tenha 32 bytes', () => {
    expect(() => new CifradorAesGcm({ atual: Buffer.alloc(16) })).toThrow('32 bytes');
    expect(() => new CifradorAesGcm({ atual: CHAVE_A, anterior: Buffer.alloc(31) })).toThrow('32 bytes');
  });

  it('chaveDeBase64 converte a variável de ambiente', () => {
    const chave = CifradorAesGcm.chaveDeBase64(CHAVE_B.toString('base64'));
    expect(chave.equals(CHAVE_B)).toBe(true);
  });
});
