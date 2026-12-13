import { createHash, randomBytes } from 'node:crypto';

const BYTES_TOKEN = 32;

export interface TokenGerado {
  /** Vai só para o cliente (cookie `sid`); nunca para o banco nem para o log. */
  readonly token: string;
  /** sha256 em hex: é o que o banco guarda (`sessoes.token_hash`). */
  readonly hash: string;
}

/** Token aleatório de 32 bytes em base64url. Só o SHA-256 vai para o banco (como no ZGo). */
export class TokenOpaco {
  /** 32 bytes em base64url sem preenchimento: 43 caracteres. */
  static readonly FORMATO = /^[A-Za-z0-9_-]{43}$/;

  static gerar(): TokenGerado {
    const token = randomBytes(BYTES_TOKEN).toString('base64url');
    return { token, hash: TokenOpaco.hash(token) };
  }

  static hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
