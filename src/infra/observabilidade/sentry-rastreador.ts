import * as Sentry from '@sentry/node';
import { filtrarEventoDoSentry } from './filtro-do-sentry.js';
import type { ContextoDoErro, RastreadorDeErros } from './rastreador-de-erros.js';

const ESPERA_AO_ENCERRAR_MS = 2000;

export interface ConfiguracaoSentry {
  readonly dsn: string;
  readonly ambiente: string;
  readonly versao: string;
}

/**
 * Sentry (só com `SENTRY_DSN`): erros e alertas, sem dados da requisição, variáveis locais nem
 * tracing. O contexto vai como `extra`, filtrado por lista (`filtrarEventoDoSentry`), e o erro de
 * banco sai sem mensagem (os logs com dados ficam no pino, com redação).
 * Também registra no log, pelo rastreador recebido.
 */
export class SentryRastreador implements RastreadorDeErros {
  private constructor(private readonly log: RastreadorDeErros) {}

  static iniciar(configuracao: ConfiguracaoSentry, log: RastreadorDeErros): SentryRastreador {
    Sentry.init({
      dsn: configuracao.dsn,
      environment: configuracao.ambiente,
      release: `zflow-api@${configuracao.versao}`,
      // Nada da requisição vai ao Sentry: corpo, cookies, cabeçalhos e query podem ter CPF/CNPJ,
      // dados bancários e tokens.
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        stackFrameVariables: false,
        databaseQueryData: false,
      },
      tracesSampleRate: 0,
      beforeSend: filtrarEventoDoSentry,
      // Promessa rejeitada sem tratamento derruba o processo, com ou sem DSN (padrão do Node).
      integrations: [Sentry.onUnhandledRejectionIntegration({ mode: 'strict' })],
    });
    return new SentryRastreador(log);
  }

  capturar(erro: unknown, contexto: ContextoDoErro): void {
    this.log.capturar(erro, contexto);
    Sentry.captureException(erro, { extra: contexto });
  }

  alertar(mensagem: string, contexto: ContextoDoErro): void {
    this.log.alertar(mensagem, contexto);
    Sentry.captureMessage(mensagem, { level: 'error', extra: contexto, fingerprint: [mensagem] });
  }

  async encerrar(): Promise<void> {
    await Sentry.flush(ESPERA_AO_ENCERRAR_MS);
  }
}
