import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { Env } from '../../config/env.js';
import { criarLogger, type Logger } from '../../infra/logger.js';

// O cache das chaves efêmeras é do módulo: cada teste importa uma cópia nova.
type Cifradores = typeof import('../cifradores.js');

async function cifradoresNovos(): Promise<Cifradores> {
  vi.resetModules();
  return import('../cifradores.js');
}

const CHAVE = Buffer.alloc(32, 7).toString('base64');
const ANTERIOR = Buffer.alloc(32, 9).toString('base64');
const base = {
  DATABASE_URL: 'postgresql://a:b@c:5432/d',
  COOKIE_SEGREDO: 'segredo-de-teste-com-mais-de-32-caracteres',
};

const LinhaDeLog = z.object({ msg: z.string() });

interface LoggerDeTeste {
  readonly logger: Logger;
  readonly avisos: () => string[];
}

function loggerDeTeste(): LoggerDeTeste {
  const linhas: string[] = [];
  const logger = criarLogger('warn', { write: (linha: string) => linhas.push(linha) });
  const avisos = (): string[] => linhas.map((linha) => LinhaDeLog.parse(JSON.parse(linha)).msg);
  return { logger, avisos };
}

let cifradores: Cifradores;
beforeEach(async () => {
  cifradores = await cifradoresNovos();
});

describe('chaveBaseDeCifra (fora de produção, sem a variável)', () => {
  it('dois nomes de variável → chaves efêmeras diferentes, de 32 bytes', () => {
    const { logger } = loggerDeTeste();
    const env = Env.carregar(base);

    const cadastros = cifradores.chaveBaseDeCifra(env, logger, 'CADASTROS_CHAVE_CIFRA');
    const segundoFator = cifradores.chaveBaseDeCifra(env, logger, 'SEGUNDO_FATOR_CHAVE_CIFRA');

    expect(cadastros).toHaveLength(32);
    expect(segundoFator).toHaveLength(32);
    expect(cadastros.equals(segundoFator)).toBe(false);
  });

  it('mesmo nome duas vezes → a mesma chave, com um aviso só por nome', () => {
    const { logger, avisos } = loggerDeTeste();
    const env = Env.carregar(base);

    const primeira = cifradores.chaveBaseDeCifra(env, logger, 'CADASTROS_CHAVE_CIFRA');
    const segunda = cifradores.chaveBaseDeCifra(env, logger, 'CADASTROS_CHAVE_CIFRA');
    cifradores.chaveBaseDeCifra(env, logger, 'SEGUNDO_FATOR_CHAVE_CIFRA');
    cifradores.chaveBaseDeCifra(env, logger, 'SEGUNDO_FATOR_CHAVE_CIFRA');

    expect(segunda.equals(primeira)).toBe(true);
    const lista = avisos();
    expect(lista).toHaveLength(2);
    expect(lista.filter((aviso) => aviso.startsWith('CADASTROS_CHAVE_CIFRA ausente'))).toHaveLength(1);
    expect(lista.filter((aviso) => aviso.startsWith('SEGUNDO_FATOR_CHAVE_CIFRA ausente'))).toHaveLength(1);
  });

  it('com a variável, usa a chave dela e não avisa', () => {
    const { logger, avisos } = loggerDeTeste();
    const env = Env.carregar({ ...base, CADASTROS_CHAVE_CIFRA: CHAVE });

    const chave = cifradores.chaveBaseDeCifra(env, logger, 'CADASTROS_CHAVE_CIFRA');

    expect(chave.equals(Buffer.from(CHAVE, 'base64'))).toBe(true);
    expect(avisos()).toEqual([]);
  });
});

describe('montarCifradorAesGcm', () => {
  const AAD = 'pessoas.dados_bancarios:org:pessoa';
  const PAR = ['CADASTROS_CHAVE_CIFRA', 'CADASTROS_CHAVE_CIFRA_ANTERIOR'] as const;

  it('o cifrado com a chave anterior decifra depois da rotação; o da efêmera de outra cifra não', () => {
    const { logger } = loggerDeTeste();
    const antigo = cifradores.montarCifradorAesGcm(
      Env.carregar({ ...base, CADASTROS_CHAVE_CIFRA: ANTERIOR }),
      logger,
      PAR,
    );
    const rotacionado = cifradores.montarCifradorAesGcm(
      Env.carregar({ ...base, CADASTROS_CHAVE_CIFRA: CHAVE, CADASTROS_CHAVE_CIFRA_ANTERIOR: ANTERIOR }),
      logger,
      PAR,
    );
    const outraCifra = cifradores.montarCifradorAesGcm(Env.carregar(base), logger, [
      'SEGUNDO_FATOR_CHAVE_CIFRA',
      'SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR',
    ]);

    expect(rotacionado.decifrar(antigo.cifrar('segredo', AAD), AAD)).toBe('segredo');
    expect(() => outraCifra.decifrar(antigo.cifrar('segredo', AAD), AAD)).toThrow();
  });

  it('sem variável, duas montagens da mesma cifra no processo usam a mesma efêmera', () => {
    const { logger } = loggerDeTeste();
    const env = Env.carregar(base);
    const um = cifradores.montarCifradorAesGcm(env, logger, PAR);
    const outro = cifradores.montarCifradorAesGcm(env, logger, PAR);

    expect(outro.decifrar(um.cifrar('segredo', AAD), AAD)).toBe('segredo');
  });
});
