// Composição do 2FA (S2.4a, D36): os `new` do segundo fator e do reset pelo operador ficam aqui.
import { hkdfSync, randomBytes } from 'node:crypto';
import { hostname, userInfo } from 'node:os';
import type { Env } from '../config/env.js';
import type { Cifrador } from '../domain/autenticacao/cifrador.js';
import { CodigosDeRecuperacao } from '../domain/autenticacao/codigos-de-recuperacao.js';
import { Totp } from '../domain/autenticacao/totp.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { CifradorAesGcm } from '../infra/cripto/cifrador-aes-gcm.js';
import { GeradorDeAleatoriosNode } from '../infra/cripto/gerador-de-aleatorios-node.js';
import { Banco } from '../infra/db/banco.js';
import { criarLogger, type Logger } from '../infra/logger.js';
import { SegundoFatorController } from '../modules/auth/controllers/segundo-fator.controller.js';
import { SegundoFatorMapper } from '../modules/auth/mappers/segundo-fator.mapper.js';
import { SegundoFatorRepository } from '../modules/auth/repositories/segundo-fator.repository.js';
import { SessoesRepository } from '../modules/auth/repositories/sessoes.repository.js';
import { UsuariosRepository } from '../modules/auth/repositories/usuarios.repository.js';
import {
  ResetDeSegundoFatorService,
  type OperadorDoReset,
} from '../modules/auth/services/reset-de-segundo-fator.service.js';
import { SegundoFatorService } from '../modules/auth/services/segundo-fator.service.js';
import type { Base } from './base.js';

const BYTES_DA_CHAVE = 32;
/** HKDF da chave dos códigos de recuperação: separa o uso (HMAC) da cifra AES do segredo TOTP. */
const INFO_DOS_CODIGOS = 'zflow:codigos-de-recuperacao';
const DIGEST_DO_HKDF = 'sha256';
const OPERADOR_DESCONHECIDO = 'desconhecido';

/** Uma chave por processo quando a variável falta fora de produção (o segredo não sobrevive ao restart). */
let chaveEfemera: Buffer | undefined;

function chaveEfemeraDoProcesso(logger: Logger): Buffer {
  if (chaveEfemera !== undefined) return chaveEfemera;
  chaveEfemera = randomBytes(BYTES_DA_CHAVE);
  logger.warn(
    'SEGUNDO_FATOR_CHAVE_CIFRA ausente: chave efêmera gerada para este processo (só fora de produção); ' +
      'os cadastros de 2FA não decifram depois de reiniciar',
  );
  return chaveEfemera;
}

/**
 * AES-256-GCM do segredo TOTP com `SEGUNDO_FATOR_CHAVE_CIFRA` (e a anterior, só para decifrar).
 * Em produção a variável é obrigatória (`env.ts`); em desenvolvimento e teste, sem ela, a chave é
 * efêmera por processo.
 */
export function montarCifradorDoSegundoFator(env: Env, logger: Logger): Cifrador {
  const anterior = env.valores.SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR;
  const chaves = { atual: chaveBaseDoSegundoFator(env, logger) };
  if (anterior === undefined) return new CifradorAesGcm(chaves);
  return new CifradorAesGcm({ ...chaves, anterior: CifradorAesGcm.chaveDeBase64(anterior) });
}

/** A chave base do 2FA: `SEGUNDO_FATOR_CHAVE_CIFRA` ou, fora de produção sem ela, a efêmera. */
function chaveBaseDoSegundoFator(env: Env, logger: Logger): Buffer {
  const atual = env.valores.SEGUNDO_FATOR_CHAVE_CIFRA;
  return atual === undefined ? chaveEfemeraDoProcesso(logger) : CifradorAesGcm.chaveDeBase64(atual);
}

/** Chave do HMAC dos códigos de recuperação: HKDF-SHA256 da chave base, 32 bytes. */
function chaveDosCodigos(env: Env, logger: Logger): Buffer {
  const base = chaveBaseDoSegundoFator(env, logger);
  return Buffer.from(hkdfSync(DIGEST_DO_HKDF, base, Buffer.alloc(0), INFO_DOS_CODIGOS, BYTES_DA_CHAVE));
}

function montarCodigos(env: Env, logger: Logger): CodigosDeRecuperacao {
  return new CodigosDeRecuperacao(new GeradorDeAleatoriosNode(), chaveDosCodigos(env, logger));
}

function montarTotp(): Totp {
  return new Totp(new GeradorDeAleatoriosNode());
}

/** O controller das rotas /auth/segundo-fator e o service, que também é a porta do `exigirSegundoFator`. */
export interface PecasSegundoFator {
  readonly controller: SegundoFatorController;
  readonly service: SegundoFatorService;
}

export function montarSegundoFator(base: Base): PecasSegundoFator {
  const service = new SegundoFatorService({
    banco: base.banco,
    segundoFator: new SegundoFatorRepository(),
    sessoes: new SessoesRepository(),
    usuarios: new UsuariosRepository(),
    cifrador: montarCifradorDoSegundoFator(base.env, base.logger),
    totp: montarTotp(),
    codigos: montarCodigos(base.env, base.logger),
    auditor: new Auditor(),
    mapper: new SegundoFatorMapper(),
  });
  return { controller: new SegundoFatorController(service), service };
}

/** Reset pelo operador (`npm run plataforma:resetar-2fa`); o operador vai para a auditoria. */
export function montarResetDeSegundoFator(
  base: Pick<Base, 'banco' | 'env' | 'logger'>,
  operador: OperadorDoReset,
): ResetDeSegundoFatorService {
  return new ResetDeSegundoFatorService({
    banco: base.banco,
    segundoFator: new SegundoFatorRepository(),
    sessoes: new SessoesRepository(),
    usuarios: new UsuariosRepository(),
    cifrador: montarCifradorDoSegundoFator(base.env, base.logger),
    totp: montarTotp(),
    auditor: new Auditor(),
    operador,
  });
}

/** Onde o reset vai gravar: host e nome do banco, nunca usuário nem senha. */
export interface DestinoDoReset {
  readonly host: string;
  readonly banco: string;
}

/** O que o script de reset usa: o destino (para mostrar antes), o service e o encerramento. */
export interface ScriptDeReset {
  readonly destino: DestinoDoReset;
  readonly reset: ResetDeSegundoFatorService;
  readonly encerrar: () => Promise<void>;
}

function destinoDaUrl(url: string): DestinoDoReset {
  const { host, pathname } = new URL(url);
  return { host, banco: decodeURIComponent(pathname.replace(/^\//, '')) };
}

/** Usuário do sistema operacional e máquina de quem roda o script. */
function operadorDaMaquina(): OperadorDoReset {
  let usuario = OPERADOR_DESCONHECIDO;
  try {
    usuario = userInfo().username;
  } catch {
    // Sem entrada no passwd (contêiner sem usuário nomeado): fica "desconhecido".
  }
  return { usuario, host: hostname() };
}

/** Montagem do script `plataforma:resetar-2fa` (sem a API: só banco, logger e o service). */
export function montarScriptDeReset(env: Env): ScriptDeReset {
  const banco = new Banco(env.valores.DATABASE_URL);
  const logger = criarLogger(env.valores.LOG_LEVEL);
  return {
    destino: destinoDaUrl(env.valores.DATABASE_URL),
    reset: montarResetDeSegundoFator({ banco, env, logger }, operadorDaMaquina()),
    encerrar: async () => banco.encerrar(),
  };
}
