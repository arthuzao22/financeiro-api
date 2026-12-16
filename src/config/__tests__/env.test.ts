import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../shared/errors/index.js';
import { Env, urlDaAplicacao } from '../env.js';

const SEGREDOS = { COOKIE_SEGREDO: 'segredo-de-teste-com-mais-de-32-caracteres' };
const MIGRACAO = 'postgresql://dono:segredo-do-dono@db.interno:5432/zflow';
const SENHA = 'senha-da-aplicacao-com-24-ou-mais';
const CHAVE = Buffer.alloc(32, 7).toString('base64');
const OUTRA_CHAVE = Buffer.alloc(32, 9).toString('base64');

const base = { ...SEGREDOS, DATABASE_URL: 'postgresql://a:b@c:5432/d' };
const producao = {
  ...base,
  NODE_ENV: 'production',
  SMTP_URL: 'smtp://u:s@smtp.interno:587',
  WEB_ORIGEM: 'https://painel.zflow.test',
  SEGUNDO_FATOR_CHAVE_CIFRA: CHAVE,
  CADASTROS_CHAVE_CIFRA: OUTRA_CHAVE,
};

const camposDoErro = (carregar: () => unknown): unknown => {
  try {
    carregar();
  } catch (erro) {
    return erro instanceof ErroValidacao ? erro.detalhes : erro;
  }
  return null;
};

describe('Env', () => {
  it('sem DATABASE_URL, deriva a URL da aplicação da de migração (mesmo host, outro usuário)', () => {
    const env = Env.carregar({ ...SEGREDOS, DATABASE_URL_MIGRACAO: MIGRACAO, APP_DB_SENHA: SENHA });
    const url = new URL(env.valores.DATABASE_URL);
    expect([url.username, url.password, url.host, url.pathname]).toEqual([
      'zflow_api',
      SENHA,
      'db.interno:5432',
      '/zflow',
    ]);
    expect(env.urlDeMigracao()).toBe(MIGRACAO);
  });

  it('DATABASE_URL explícita vence; sem nenhuma das duas, não sobe', () => {
    const explicita = 'postgresql://api:x@outro:5432/db';
    expect(
      urlDaAplicacao({ DATABASE_URL: explicita, DATABASE_URL_MIGRACAO: MIGRACAO, APP_DB_SENHA: SENHA }),
    ).toBe(explicita);
    expect(() => Env.carregar({ ...SEGREDOS, DATABASE_URL_MIGRACAO: MIGRACAO })).toThrow();
    expect(() =>
      Env.carregar({ ...SEGREDOS, DATABASE_URL_MIGRACAO: MIGRACAO, APP_DB_SENHA: 'curta' }),
    ).toThrow();
  });

  it('sem COOKIE_SEGREDO ou com segredo curto, não sobe', () => {
    expect(camposDoErro(() => Env.carregar({ DATABASE_URL: base.DATABASE_URL }))).toMatchObject({
      campos: [{ caminho: 'COOKIE_SEGREDO' }],
    });
    expect(() => Env.carregar({ ...base, COOKIE_SEGREDO: 'curto' })).toThrow(ErroValidacao);
  });

  it('proxies confiáveis: padrão 0, Render usa 1', () => {
    expect(Env.carregar(base).valores.PROXIES_CONFIAVEIS).toBe(0);
    expect(Env.carregar({ ...base, PROXIES_CONFIAVEIS: '1' }).valores.PROXIES_CONFIAVEIS).toBe(1);
  });
});

describe('Env: variáveis vazias', () => {
  const vazias = { SENTRY_DSN: '', BLOB_READ_WRITE_TOKEN: ' ', EMAIL_REMETENTE: '' };

  it('opcional vazia vale como não definida (o Render cria assim)', () => {
    const { valores } = Env.carregar({ ...base, ...vazias });
    expect(valores.SENTRY_DSN).toBeUndefined();
    expect(valores.BLOB_READ_WRITE_TOKEN).toBeUndefined();
    expect(valores.EMAIL_REMETENTE).toBe('ZFlow <nao-responda@zflow.dev>');
  });

  it('em produção, obrigatória vazia aparece como faltando', () => {
    const comRedis = { ...producao, REDIS_URL: 'redis://redis.interno:6379', SMTP_URL: '', ...vazias };
    expect(camposDoErro(() => Env.carregar(comRedis))).toEqual({
      campos: [{ caminho: 'SMTP_URL', mensagem: 'Obrigatória em produção' }],
    });
  });
});

describe('Env: REDIS_URL', () => {
  it('fora de produção é opcional (tudo em memória)', () => {
    expect(Env.carregar(base).valores.REDIS_URL).toBeUndefined();
  });

  it('em produção sem SMTP_URL, REDIS_URL, chaves do 2FA e dos cadastros nem WEB_ORIGEM https, lista as cinco', () => {
    expect(camposDoErro(() => Env.carregar({ ...base, NODE_ENV: 'production' }))).toEqual({
      campos: [
        { caminho: 'SMTP_URL', mensagem: 'Obrigatória em produção' },
        { caminho: 'REDIS_URL', mensagem: 'Obrigatória em produção' },
        { caminho: 'SEGUNDO_FATOR_CHAVE_CIFRA', mensagem: 'Obrigatória em produção' },
        { caminho: 'CADASTROS_CHAVE_CIFRA', mensagem: 'Obrigatória em produção' },
        { caminho: 'WEB_ORIGEM', mensagem: 'Em produção, a origem do painel precisa ser https' },
      ],
    });
  });

  it('em produção recusa WEB_ORIGEM http (inclusive o localhost padrão) e aceita https', () => {
    const comRedis = { ...producao, REDIS_URL: 'redis://redis.interno:6379/0' };
    expect(camposDoErro(() => Env.carregar({ ...comRedis, WEB_ORIGEM: 'http://painel.zflow.test' }))).toEqual(
      {
        campos: [{ caminho: 'WEB_ORIGEM', mensagem: 'Em produção, a origem do painel precisa ser https' }],
      },
    );
    expect(Env.carregar(comRedis).valores.WEB_ORIGEM).toBe('https://painel.zflow.test');
  });

  it('aceita redis:// e rediss:// e recusa outro esquema', () => {
    const comRedis = Env.carregar({ ...producao, REDIS_URL: 'redis://redis.interno:6379/0' });
    expect(comRedis.valores.REDIS_URL).toBe('redis://redis.interno:6379/0');
    expect(Env.carregar({ ...base, REDIS_URL: 'rediss://u:s@redis.interno:6380' }).valores.REDIS_URL).toBe(
      'rediss://u:s@redis.interno:6380',
    );
    for (const invalida of ['http://redis.interno:6379', 'postgresql://a:b@c:5432/d', 'redis.interno:6379']) {
      expect(() => Env.carregar({ ...base, REDIS_URL: invalida }), invalida).toThrow(ErroValidacao);
    }
  });
});

describe('Env: chaves de cifra', () => {
  it('aceita a atual sozinha e a anterior diferente durante a rotação', () => {
    expect(Env.carregar({ ...base, INTEGRACOES_CHAVE_CIFRA: CHAVE }).valores.INTEGRACOES_CHAVE_CIFRA).toBe(
      CHAVE,
    );
    const rotacao = {
      ...base,
      INTEGRACOES_CHAVE_CIFRA: OUTRA_CHAVE,
      INTEGRACOES_CHAVE_CIFRA_ANTERIOR: CHAVE,
    };
    expect(Env.carregar(rotacao).valores.INTEGRACOES_CHAVE_CIFRA_ANTERIOR).toBe(CHAVE);
  });

  it('recusa a anterior sem a atual ou igual a ela', () => {
    const semAtual = { ...base, INTEGRACOES_CHAVE_CIFRA_ANTERIOR: CHAVE };
    expect(camposDoErro(() => Env.carregar(semAtual))).toEqual({
      campos: [{ caminho: 'INTEGRACOES_CHAVE_CIFRA_ANTERIOR', mensagem: 'Exige INTEGRACOES_CHAVE_CIFRA' }],
    });
    const igual = { ...semAtual, INTEGRACOES_CHAVE_CIFRA: CHAVE };
    expect(camposDoErro(() => Env.carregar(igual))).toEqual({
      campos: [{ caminho: 'INTEGRACOES_CHAVE_CIFRA_ANTERIOR', mensagem: 'Igual à chave atual' }],
    });
  });
});

describe('Env: chave de cifra do segundo fator', () => {
  const comRedis = { ...producao, REDIS_URL: 'redis://redis.interno:6379/0' };

  it('fora de produção é opcional', () => {
    expect(Env.carregar(base).valores.SEGUNDO_FATOR_CHAVE_CIFRA).toBeUndefined();
  });

  it('em produção é obrigatória (vazia conta como faltando)', () => {
    expect(camposDoErro(() => Env.carregar({ ...comRedis, SEGUNDO_FATOR_CHAVE_CIFRA: ' ' }))).toEqual({
      campos: [{ caminho: 'SEGUNDO_FATOR_CHAVE_CIFRA', mensagem: 'Obrigatória em produção' }],
    });
    expect(Env.carregar(comRedis).valores.SEGUNDO_FATOR_CHAVE_CIFRA).toBe(CHAVE);
  });

  it('recusa formato que não seja 32 bytes em base64', () => {
    expect(camposDoErro(() => Env.carregar({ ...base, SEGUNDO_FATOR_CHAVE_CIFRA: 'curta' }))).toMatchObject({
      campos: [{ caminho: 'SEGUNDO_FATOR_CHAVE_CIFRA' }],
    });
  });

  it('aceita a anterior diferente; recusa sem a atual ou igual a ela', () => {
    const rotacao = {
      ...base,
      SEGUNDO_FATOR_CHAVE_CIFRA: OUTRA_CHAVE,
      SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR: CHAVE,
    };
    expect(Env.carregar(rotacao).valores.SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR).toBe(CHAVE);
    const semAtual = { ...base, SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR: CHAVE };
    expect(camposDoErro(() => Env.carregar(semAtual))).toEqual({
      campos: [
        { caminho: 'SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR', mensagem: 'Exige SEGUNDO_FATOR_CHAVE_CIFRA' },
      ],
    });
    expect(camposDoErro(() => Env.carregar({ ...semAtual, SEGUNDO_FATOR_CHAVE_CIFRA: CHAVE }))).toEqual({
      campos: [{ caminho: 'SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR', mensagem: 'Igual à chave atual' }],
    });
  });

  it('erros das duas cifras aparecem juntos', () => {
    const ambas = {
      ...base,
      INTEGRACOES_CHAVE_CIFRA_ANTERIOR: CHAVE,
      SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR: CHAVE,
    };
    expect(camposDoErro(() => Env.carregar(ambas))).toEqual({
      campos: [
        { caminho: 'INTEGRACOES_CHAVE_CIFRA_ANTERIOR', mensagem: 'Exige INTEGRACOES_CHAVE_CIFRA' },
        { caminho: 'SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR', mensagem: 'Exige SEGUNDO_FATOR_CHAVE_CIFRA' },
      ],
    });
  });
});

describe('Env: chave de cifra dos cadastros (dados bancários das pessoas)', () => {
  const comRedis = { ...producao, REDIS_URL: 'redis://redis.interno:6379/0' };

  it('fora de produção é opcional', () => {
    expect(Env.carregar(base).valores.CADASTROS_CHAVE_CIFRA).toBeUndefined();
  });

  it('em produção é obrigatória (vazia conta como faltando)', () => {
    expect(camposDoErro(() => Env.carregar({ ...comRedis, CADASTROS_CHAVE_CIFRA: ' ' }))).toEqual({
      campos: [{ caminho: 'CADASTROS_CHAVE_CIFRA', mensagem: 'Obrigatória em produção' }],
    });
    expect(Env.carregar(comRedis).valores.CADASTROS_CHAVE_CIFRA).toBe(OUTRA_CHAVE);
  });

  it('recusa formato que não seja 32 bytes em base64', () => {
    expect(camposDoErro(() => Env.carregar({ ...base, CADASTROS_CHAVE_CIFRA: 'curta' }))).toMatchObject({
      campos: [{ caminho: 'CADASTROS_CHAVE_CIFRA' }],
    });
  });

  it('aceita a anterior diferente; recusa sem a atual ou igual a ela', () => {
    const rotacao = { ...base, CADASTROS_CHAVE_CIFRA: OUTRA_CHAVE, CADASTROS_CHAVE_CIFRA_ANTERIOR: CHAVE };
    expect(Env.carregar(rotacao).valores.CADASTROS_CHAVE_CIFRA_ANTERIOR).toBe(CHAVE);
    const semAtual = { ...base, CADASTROS_CHAVE_CIFRA_ANTERIOR: CHAVE };
    expect(camposDoErro(() => Env.carregar(semAtual))).toEqual({
      campos: [{ caminho: 'CADASTROS_CHAVE_CIFRA_ANTERIOR', mensagem: 'Exige CADASTROS_CHAVE_CIFRA' }],
    });
    expect(camposDoErro(() => Env.carregar({ ...semAtual, CADASTROS_CHAVE_CIFRA: CHAVE }))).toEqual({
      campos: [{ caminho: 'CADASTROS_CHAVE_CIFRA_ANTERIOR', mensagem: 'Igual à chave atual' }],
    });
  });
});
