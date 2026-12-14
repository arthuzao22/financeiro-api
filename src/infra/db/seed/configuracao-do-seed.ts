import { urlDaAplicacao } from '../../../config/env.js';
import { ErroDoSeed } from './erro-do-seed.js';

/** Hosts aceitos: só a máquina local (o `[::1]` é como o `URL` devolve o IPv6 de loopback). */
const HOSTS_LOCAIS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const PARAMETROS_PERMITIDOS: ReadonlySet<string> = new Set([
  'schema',
  'sslmode',
  'connect_timeout',
  'application_name',
]);

/**
 * O que o seed lê do ambiente, conferido antes de qualquer conexão: recusa `NODE_ENV=production`,
 * banco fora da máquina local e `SEED_SENHA` ausente. A URL é a da aplicação (`urlDaAplicacao`,
 * a mesma regra do `Env`): o seed grava em `comSistema` com o usuário da aplicação.
 * A senha fica num campo privado: não aparece em `JSON.stringify` nem no log.
 */
export class ConfiguracaoDoSeed {
  readonly #senha: string;

  private constructor(
    readonly urlDoBanco: string,
    senha: string,
  ) {
    this.#senha = senha;
  }

  static carregar(fonte: NodeJS.ProcessEnv): ConfiguracaoDoSeed {
    if (fonte.NODE_ENV === 'production') {
      throw new ErroDoSeed('o seed não roda com NODE_ENV=production');
    }
    const url = urlDaAplicacao(fonte);
    if (url === undefined) throw new ErroDoSeed('defina DATABASE_URL');
    if (!ConfiguracaoDoSeed.ehLocal(url)) {
      throw new ErroDoSeed('o seed só roda no banco local (DATABASE_URL em localhost, 127.0.0.1 ou ::1)');
    }
    const senha = fonte.SEED_SENHA;
    if (senha === undefined || senha === '') throw new ErroDoSeed('defina SEED_SENHA');
    return new ConfiguracaoDoSeed(url, senha);
  }

  /**
   * O driver aplica a query string à conexão (`?host=` ou `?hostaddr=` trocam o servidor): só
   * parâmetros de uma lista fechada passam, além do host local.
   */
  private static ehLocal(url: string): boolean {
    try {
      const alvo = new URL(url);
      const parametros = [...alvo.searchParams.keys()];
      const soPermitidos = parametros.every((nome) => PARAMETROS_PERMITIDOS.has(nome));
      return soPermitidos && HOSTS_LOCAIS.has(alvo.hostname.toLowerCase());
    } catch {
      return false;
    }
  }

  /** A senha de todos os usuários do seed (só para o hash). */
  senhaDosUsuarios(): string {
    return this.#senha;
  }

  toJSON(): { urlDoBanco: string } {
    return { urlDoBanco: '[local]' };
  }
}
