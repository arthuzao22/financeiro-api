import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ErroDeDecifragem } from '../../../domain/autenticacao/erro-de-decifragem.js';
import type { DadosBancarios } from '../../../domain/pessoas/dados-bancarios.js';
import { CifradorAesGcm } from '../../../infra/cripto/cifrador-aes-gcm.js';
import { CofreDeDadosBancarios } from '../services/cofre-de-dados-bancarios.js';

const ORG = '019b0000-0000-7000-8000-0000000000aa';
const OUTRA_ORG = '019b0000-0000-7000-8000-0000000000bb';
const PESSOA = '019b0000-0000-7000-8000-000000000001';
const OUTRA_PESSOA = '019b0000-0000-7000-8000-000000000002';

const DADOS: DadosBancarios = {
  banco: '341',
  agencia: '1234-X',
  conta: '98765-4',
  tipoConta: 'corrente',
  tipoChavePix: 'email',
  chavePix: 'financeiro@empresa.com.br',
};

const chave = (): Buffer => randomBytes(32);

describe('CofreDeDadosBancarios', () => {
  it('ida e volta: o texto gravado é v1:..., sem nada em claro, e abre igual', () => {
    const cofre = new CofreDeDadosBancarios(new CifradorAesGcm({ atual: chave() }));
    const cifrado = cofre.cifrar(ORG, PESSOA, DADOS);
    expect(cifrado).toMatch(/^v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
    expect(cifrado).not.toContain('98765');
    expect(cifrado).not.toContain('financeiro');
    expect(cofre.abrir(ORG, PESSOA, cifrado)).toEqual(DADOS);
  });

  it('o IV muda: o mesmo conteúdo cifra diferente a cada vez', () => {
    const cofre = new CofreDeDadosBancarios(new CifradorAesGcm({ atual: chave() }));
    expect(cofre.cifrar(ORG, PESSOA, DADOS)).not.toBe(cofre.cifrar(ORG, PESSOA, DADOS));
  });

  it('a AAD amarra à pessoa e à empresa: copiado para outra linha não abre', () => {
    const cofre = new CofreDeDadosBancarios(new CifradorAesGcm({ atual: chave() }));
    const cifrado = cofre.cifrar(ORG, PESSOA, DADOS);
    expect(() => cofre.abrir(ORG, OUTRA_PESSOA, cifrado)).toThrow(ErroDeDecifragem);
    expect(() => cofre.abrir(OUTRA_ORG, PESSOA, cifrado)).toThrow(ErroDeDecifragem);
  });

  it('rotação: com a nova chave e a anterior, o que foi cifrado com a anterior ainda abre', () => {
    const antiga = chave();
    const cifrado = new CofreDeDadosBancarios(new CifradorAesGcm({ atual: antiga })).cifrar(
      ORG,
      PESSOA,
      DADOS,
    );
    const rotacao = new CofreDeDadosBancarios(new CifradorAesGcm({ atual: chave(), anterior: antiga }));
    expect(rotacao.abrir(ORG, PESSOA, cifrado)).toEqual(DADOS);
    const semAnterior = new CofreDeDadosBancarios(new CifradorAesGcm({ atual: chave() }));
    expect(() => semAnterior.abrir(ORG, PESSOA, cifrado)).toThrow(ErroDeDecifragem);
  });

  it('conteúdo decifrado fora do formato (não JSON ou campo a mais) é erro interno de decifragem', () => {
    const cifrador = new CifradorAesGcm({ atual: chave() });
    const cofre = new CofreDeDadosBancarios(cifrador);
    const aad = `pessoas.dados_bancarios:${ORG}:${PESSOA}`;
    expect(() => cofre.abrir(ORG, PESSOA, cifrador.cifrar('nao-e-json', aad))).toThrow(ErroDeDecifragem);
    const comExtra = JSON.stringify({ ...DADOS, titular: 'x' });
    expect(() => cofre.abrir(ORG, PESSOA, cifrador.cifrar(comExtra, aad))).toThrow(ErroDeDecifragem);
  });
});
