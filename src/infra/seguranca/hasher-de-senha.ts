import { Algorithm, hash, verify } from '@node-rs/argon2';

// Parâmetros mínimos recomendados pela OWASP para Argon2id (os mesmos do ZGo).
const MEMORIA_KIB = 19_456;
const ITERACOES = 2;
const PARALELISMO = 1;

/** Hash de senha com Argon2id (`docs/02` §6). */
export class HasherDeSenha {
  async gerarHash(senha: string): Promise<string> {
    return hash(senha, {
      algorithm: Algorithm.Argon2id,
      memoryCost: MEMORIA_KIB,
      timeCost: ITERACOES,
      parallelism: PARALELISMO,
    });
  }

  /**
   * `false` também para hash malformado (ex.: o marcador de senha inutilizável `'!'` ou uma linha
   * corrompida): credencial que não confere nunca vira 500.
   */
  async confere(senhaHash: string, senha: string): Promise<boolean> {
    try {
      return await verify(senhaHash, senha);
    } catch {
      return false;
    }
  }
}
