// Cifras AES-256-GCM a partir das variáveis de ambiente (2FA na S2.4a, dados bancários na S3.4).
import { randomBytes } from 'node:crypto';
import type { Env, ParDeChaves } from '../config/env.js';
import type { Cifrador } from '../domain/autenticacao/cifrador.js';
import { CifradorAesGcm } from '../infra/cripto/cifrador-aes-gcm.js';
import type { Logger } from '../infra/logger.js';

const BYTES_DA_CHAVE = 32;

/** Nome da variável da chave atual de uma cifra (ex.: `CADASTROS_CHAVE_CIFRA`). */
export type NomeDaChaveDeCifra = ParDeChaves[0];

/**
 * Uma chave por variável e por processo quando ela falta fora de produção (o dado cifrado não
 * sobrevive ao restart). Por variável: cada cifra fica com a sua chave, como em produção.
 */
const efemeras = new Map<NomeDaChaveDeCifra, Buffer>();

function chaveEfemera(nome: NomeDaChaveDeCifra, logger: Logger): Buffer {
  const existente = efemeras.get(nome);
  if (existente !== undefined) return existente;
  const nova = randomBytes(BYTES_DA_CHAVE);
  efemeras.set(nome, nova);
  logger.warn(
    `${nome} ausente: chave efêmera gerada para este processo (só fora de produção); ` +
      'o que for cifrado com ela não decifra depois de reiniciar',
  );
  return nova;
}

/**
 * A chave atual da cifra: a da variável ou, sem ela (só fora de produção: em produção a
 * variável é obrigatória, `env.ts`), a efêmera do processo.
 */
export function chaveBaseDeCifra(env: Env, logger: Logger, nome: NomeDaChaveDeCifra): Buffer {
  const atual = env.valores[nome];
  return atual === undefined ? chaveEfemera(nome, logger) : CifradorAesGcm.chaveDeBase64(atual);
}

/** AES-256-GCM com a chave atual do par e, se houver, a anterior (só para decifrar). */
export function montarCifradorAesGcm(env: Env, logger: Logger, par: ParDeChaves): Cifrador {
  const [nomeAtual, nomeAnterior] = par;
  const chaves = { atual: chaveBaseDeCifra(env, logger, nomeAtual) };
  const anterior = env.valores[nomeAnterior];
  if (anterior === undefined) return new CifradorAesGcm(chaves);
  return new CifradorAesGcm({ ...chaves, anterior: CifradorAesGcm.chaveDeBase64(anterior) });
}
