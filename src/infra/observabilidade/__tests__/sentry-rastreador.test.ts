import * as Sentry from '@sentry/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { montarRastreador } from '../../../composicao/base.js';
import { Env } from '../../../config/env.js';
import { VERSAO_API } from '../../../config/versao.js';
import { criarLogger } from '../../logger.js';
import { LogRastreador } from '../log-rastreador.js';
import { filtrarEventoDoSentry } from '../filtro-do-sentry.js';
import { SentryRastreador } from '../sentry-rastreador.js';
import { RastreadorEmMemoria } from './rastreador-em-memoria.js';

// Nada vai à rede: o SDK inteiro é substituído; os testes conferem o que seria enviado.
vi.mock('@sentry/node', () => ({
  init: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  flush: vi.fn(async () => Promise.resolve(true)),
  onUnhandledRejectionIntegration: vi.fn(() => ({ name: 'OnUnhandledRejection' })),
}));

const BASE = {
  DATABASE_URL: 'postgres://u:s@localhost:5432/x',
  COOKIE_SEGREDO: 'segredo-de-teste-com-mais-de-32-caracteres',
  NODE_ENV: 'test',
};
const DSN = 'https://chave@o0.ingest.sentry.io/0';
const logger = criarLogger('silent');

afterEach(() => {
  vi.clearAllMocks();
});

describe('montarRastreador', () => {
  it('sem SENTRY_DSN usa o LogRastreador e não inicia o Sentry', () => {
    expect(montarRastreador(Env.carregar(BASE), logger)).toBeInstanceOf(LogRastreador);
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  it('SENTRY_DSN vazio vale como ausente (painel do Render)', () => {
    expect(montarRastreador(Env.carregar({ ...BASE, SENTRY_DSN: '  ' }), logger)).toBeInstanceOf(
      LogRastreador,
    );
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  it('com SENTRY_DSN usa o SentryRastreador, sem dados da requisição nem tracing', () => {
    const rastreador = montarRastreador(Env.carregar({ ...BASE, SENTRY_DSN: DSN }), logger);

    expect(rastreador).toBeInstanceOf(SentryRastreador);
    expect(Sentry.init).toHaveBeenCalledOnce();
    expect(vi.mocked(Sentry.init).mock.calls[0]?.[0]).toMatchObject({
      dsn: DSN,
      environment: 'test',
      release: `zflow-api@${VERSAO_API}`,
      tracesSampleRate: 0,
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        stackFrameVariables: false,
        databaseQueryData: false,
      },
      beforeSend: filtrarEventoDoSentry,
      integrations: [{ name: 'OnUnhandledRejection' }],
    });
    expect(Sentry.onUnhandledRejectionIntegration).toHaveBeenCalledWith({ mode: 'strict' });
  });

  it('DSN que não é URL impede a subida', () => {
    expect(() => Env.carregar({ ...BASE, SENTRY_DSN: 'nao-e-url' })).toThrow();
  });
});

describe('SentryRastreador', () => {
  const iniciar = (log: RastreadorEmMemoria): SentryRastreador =>
    SentryRastreador.iniciar({ dsn: DSN, ambiente: 'test', versao: VERSAO_API }, log);

  it('capturar registra no log e envia a exceção com o contexto como extra', () => {
    const log = new RastreadorEmMemoria();
    const erro = new Error('falhou');
    const contexto = { requestId: 'req-1', metodo: 'GET', caminho: '/x' };

    iniciar(log).capturar(erro, contexto);

    expect(log.erros).toEqual([{ erro, contexto }]);
    expect(Sentry.captureException).toHaveBeenCalledWith(erro, { extra: contexto });
  });

  it('alertar registra no log e envia mensagem de nível error agrupada pela mensagem', () => {
    const log = new RastreadorEmMemoria();
    const contexto = { eventoId: '9' };

    iniciar(log).alertar('evento do outbox desistido', contexto);

    expect(log.alertas).toEqual([{ mensagem: 'evento do outbox desistido', contexto }]);
    expect(Sentry.captureMessage).toHaveBeenCalledWith('evento do outbox desistido', {
      level: 'error',
      extra: contexto,
      fingerprint: ['evento do outbox desistido'],
    });
  });

  it('encerrar esvazia a fila do Sentry com prazo', async () => {
    await iniciar(new RastreadorEmMemoria()).encerrar();
    expect(Sentry.flush).toHaveBeenCalledWith(2000);
  });
});
