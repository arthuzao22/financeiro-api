import { createHash } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ipKeyGenerator, rateLimit, type Store } from 'express-rate-limit';
import type { Logger } from '../infra/logger.js';
import { AppError, ErroIndisponivel, ErroLimiteExcedido } from '../shared/errors/index.js';
import { cookieDa } from '../shared/http/cookies.js';
import { StatusHttp } from '../shared/http/status-http.js';

const MS_POR_MINUTO = 60_000;
const MINUTOS_JANELA_LOGIN = 15;
const JANELA_LOGIN_MS = MINUTOS_JANELA_LOGIN * MS_POR_MINUTO;
/** Valores do ZGo (`limitarLogin`): 30 tentativas por IP e 10 por e-mail a cada 15 min. */
const LOGINS_POR_IP = 30;
const LOGINS_POR_EMAIL = 10;
/** Tamanho máximo de um e-mail (RFC 5321): o resto não muda o balde. */
const TAMANHO_MAXIMO_EMAIL = 254;

const resumo = (texto: string): string => createHash('sha256').update(texto).digest('hex');

/**
 * O e-mail do corpo, normalizado e cortado, vira hash: a chave no Valkey tem tamanho fixo e o
 * e-mail não fica no cache.
 */
function emailDoCorpo(req: Request): string {
  const corpo: unknown = req.body;
  if (typeof corpo !== 'object' || corpo === null || !('email' in corpo)) return '';
  if (typeof corpo.email !== 'string') return '';
  return resumo(corpo.email.slice(0, TAMANHO_MAXIMO_EMAIL).trim().toLowerCase());
}

/**
 * Onde a contagem fica quando há Valkey: um store por limitador (`nome`), para dois limitadores
 * com a mesma chave não somarem. Null: memória do processo (dev e testes sem `REDIS_URL`).
 */
export interface ArmazemDeLimites {
  readonly criar: (nome: string) => Store;
  readonly logger: Logger;
}

interface Limite {
  readonly nome: string;
  readonly limit: number;
  readonly keyGenerator: (req: Request) => string;
  readonly windowMs: number;
  /** Com o store fora: `bloquear` (503 `limite_indisponivel`) ou `liberar` (segue sem limite). */
  readonly semStore: 'bloquear' | 'liberar';
  /** Conta só as respostas que passam no filtro (o resto é descontado ao terminar). */
  readonly contarSe?: (res: Response) => boolean;
}

const exceder = (): never => {
  throw new ErroLimiteExcedido();
};

/**
 * Com o Valkey fora, o erro do store vira 503 ou deixa passar, conforme o limitador (como no
 * ZGo). O 429 do próprio limitador (AppError) passa como veio.
 */
function semStore(limitador: RequestHandler, logger: Logger, modo: Limite['semStore']): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    void limitador(req, res, (erro?: unknown) => {
      if (erro === undefined || erro instanceof AppError) {
        next(erro);
        return;
      }
      if (modo === 'liberar') {
        logger.debug({ err: erro, requestId: req.requestId }, 'rate limit sem valkey: requisição liberada');
        next();
        return;
      }
      logger.warn({ err: erro, requestId: req.requestId }, 'rate limit sem valkey: requisição barrada');
      next(new ErroIndisponivel('limite_indisponivel'));
    });
  };
}

function filtroDe(contarSe: Limite['contarSe']): object {
  if (contarSe === undefined) return {};
  return {
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req: Request, res: Response) => !contarSe(res),
  };
}

function limite(regra: Limite, armazem: ArmazemDeLimites | null): RequestHandler {
  const { nome, semStore: modo, contarSe, ...opcoes } = regra;
  const limitador = rateLimit({
    ...opcoes,
    ...filtroDe(contarSe),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: exceder,
    ...(armazem === null ? {} : { store: armazem.criar(nome), passOnStoreError: false }),
  });
  return armazem === null ? limitador : semStore(limitador, armazem.logger, modo);
}

/**
 * Rate limit do login (`docs/02` §6): por IP e por e-mail, somados ao bloqueio da conta.
 * Estourado, 429 `limite_excedido`; Valkey fora, 503 `limite_indisponivel` (fechado). Vem antes
 * da validação do corpo (o e-mail é lido cru).
 */
export function limitarLogin(armazem: ArmazemDeLimites | null = null): RequestHandler[] {
  const base = { windowMs: JANELA_LOGIN_MS, semStore: 'bloquear' } as const;
  const porIp = (req: Request): string => ipKeyGenerator(req.ip ?? '');
  const porEmail = (req: Request): string => `email:${emailDoCorpo(req)}`;
  return [
    limite({ ...base, nome: 'login-ip', limit: LOGINS_POR_IP, keyGenerator: porIp }, armazem),
    limite({ ...base, nome: 'login-email', limit: LOGINS_POR_EMAIL, keyGenerator: porEmail }, armazem),
  ];
}

const ipDe = (req: Request): string => `ip:${ipKeyGenerator(req.ip ?? '')}`;
const naoAutenticado = (res: Response): boolean => res.statusCode === StatusHttp.NAO_AUTENTICADO;

/** Um middleware que roda `primeiro` e, se ele passar, `depois`. */
function emSequencia(primeiro: RequestHandler, depois: RequestHandler): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    void primeiro(req, res, (erro?: unknown) => {
      if (erro !== undefined) {
        next(erro);
        return;
      }
      void depois(req, res, next);
    });
  };
}

export interface OpcoesDoLimiteGeral {
  readonly porMinuto: number;
  /** Nome do cookie de sessão (`sid` ou `__Host-sid`). */
  readonly cookieDeSessao: string;
}

/**
 * Limite global (copiado do ZGo): requisições por minuto por cliente, que é o cookie de sessão
 * (em hash, para não guardar credencial) ou, sem ele, o IP. Com o Valkey configurado e fora,
 * libera (a operação segue; o login continua fechado). O balde por cookie não valida o cookie
 * (vem antes do `autenticar`): um cookie aleatório por requisição abriria um balde novo a cada
 * vez, por isso há um segundo balde, por IP, que só conta as respostas 401.
 */
export function limitarGeral(
  opcoes: OpcoesDoLimiteGeral,
  armazem: ArmazemDeLimites | null = null,
): RequestHandler {
  const cliente = (req: Request): string => {
    const cookie = cookieDa(req, opcoes.cookieDeSessao);
    return cookie === '' ? ipDe(req) : `cookie:${resumo(cookie)}`;
  };
  const regra = { limit: opcoes.porMinuto, windowMs: MS_POR_MINUTO, semStore: 'liberar' } as const;
  const porCliente = limite({ ...regra, nome: 'geral', keyGenerator: cliente }, armazem);
  const porIp = limite({ ...regra, nome: 'geral-ip', keyGenerator: ipDe, contarSe: naoAutenticado }, armazem);
  return emSequencia(porCliente, porIp);
}
