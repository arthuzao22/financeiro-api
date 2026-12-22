import { createHash } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ipKeyGenerator, rateLimit, type Store } from 'express-rate-limit';
import { z } from 'zod';
import type { Logger } from '../infra/logger.js';
import { AppError, ErroIndisponivel, ErroLimiteExcedido } from '../shared/errors/index.js';
import { cookieDa } from '../shared/http/cookies.js';
import { StatusHttp } from '../shared/http/status-http.js';

const MS_POR_MINUTO = 60_000;
const MINUTOS_DA_JANELA = 15;
const JANELA_MS = MINUTOS_DA_JANELA * MS_POR_MINUTO;
/** Valores do ZGo (`limitarLogin`): 30 tentativas por IP e 10 por e-mail a cada 15 min. */
const TENTATIVAS_POR_IP = 30;
const TENTATIVAS_POR_EMAIL = 10;
/** 2FA (S2.4a, D36): 5 tentativas de código a cada 15 min por usuário. */
const TENTATIVAS_DE_SEGUNDO_FATOR = 5;
/** Autocadastro (S2.5, D38): 5 pedidos por IP e 3 por e-mail do admin a cada hora. */
const MINUTOS_POR_HORA = 60;
const JANELA_DO_CADASTRO_MS = MINUTOS_POR_HORA * MS_POR_MINUTO;
const CADASTROS_POR_IP = 5;
const CADASTROS_POR_EMAIL = 3;
/** Pedido de envio de arquivo (S2.7): 30 por minuto por usuário. */
const ENVIOS_DE_ARQUIVO_POR_MINUTO = 30;
/** Escritas de títulos (S4.3): 30 por minuto por usuário na empresa ativa. */
const ESCRITAS_DE_TITULOS_POR_MINUTO = 30;
/** Escritas de regras de aprovação (S5.3): 30 por minuto por usuário na empresa ativa. */
const ESCRITAS_DE_REGRAS_POR_MINUTO = 30;
const ESCRITAS_DE_APROVACOES_POR_MINUTO = 30;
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
  return emailEmHash(corpo.email);
}

function emailEmHash(email: unknown): string {
  if (typeof email !== 'string') return '';
  return resumo(email.slice(0, TAMANHO_MAXIMO_EMAIL).trim().toLowerCase());
}

const CorpoComAdmin = z.object({ admin: z.object({ email: z.unknown() }) });

/** O e-mail do admin no corpo do autocadastro (`admin.email`), em hash como o do login. */
function emailDoAdmin(req: Request): string {
  const lido = CorpoComAdmin.safeParse(req.body);
  return lido.success ? emailEmHash(lido.data.admin.email) : '';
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

const baseDaJanela = { windowMs: JANELA_MS, semStore: 'bloquear' } as const;
const porIpDoCliente = (req: Request): string => ipKeyGenerator(req.ip ?? '');
const porEmailDoCorpo = (req: Request): string => `email:${emailDoCorpo(req)}`;

/** Dois baldes, por IP e por e-mail do corpo, com os valores do login (30 e 10 a cada 15 min). */
function porIpEEmail(prefixo: string, armazem: ArmazemDeLimites | null): RequestHandler[] {
  return [
    limite(
      { ...baseDaJanela, nome: `${prefixo}-ip`, limit: TENTATIVAS_POR_IP, keyGenerator: porIpDoCliente },
      armazem,
    ),
    limite(
      {
        ...baseDaJanela,
        nome: `${prefixo}-email`,
        limit: TENTATIVAS_POR_EMAIL,
        keyGenerator: porEmailDoCorpo,
      },
      armazem,
    ),
  ];
}

/**
 * Rate limit do login (`docs/02` §6): por IP e por e-mail, somados ao bloqueio da conta.
 * Estourado, 429 `limite_excedido`; Valkey fora, 503 `limite_indisponivel` (fechado). Vem antes
 * da validação do corpo (o e-mail é lido cru).
 */
export function limitarLogin(armazem: ArmazemDeLimites | null = null): RequestHandler[] {
  return porIpEEmail('login', armazem);
}

/**
 * Esqueci a senha (S1.4): os mesmos valores do login, em baldes próprios (`esqueci-ip`,
 * `esqueci-email`), contra disparo de e-mail em massa. Valkey fora: 503 (fechado).
 */
export function limitarEsqueciSenha(armazem: ArmazemDeLimites | null = null): RequestHandler[] {
  return porIpEEmail('esqueci', armazem);
}

/**
 * Rotas com o token do link (redefinir senha, aceitar convite): só por IP (o corpo não tem
 * e-mail; um balde por e-mail vazio juntaria todo mundo). 30 a cada 15 min; o token tem 256 bits.
 */
export function limitarLinkDeSenha(armazem: ArmazemDeLimites | null = null): RequestHandler[] {
  const regra = {
    ...baseDaJanela,
    nome: 'link-senha-ip',
    limit: TENTATIVAS_POR_IP,
    keyGenerator: porIpDoCliente,
  };
  return [limite(regra, armazem)];
}

/**
 * Rotas que conferem código do 2FA (confirmar o cadastro, verificar, regenerar os códigos): um
 * balde por usuário da sessão (vem depois do `autenticar`), 5 tentativas a cada 15 min, somando as
 * três rotas. Estourado, 429 `limite_excedido`; Valkey fora, 503 `limite_indisponivel` (fechado).
 */
export function limitarSegundoFator(armazem: ArmazemDeLimites | null = null): RequestHandler[] {
  const regra = {
    ...baseDaJanela,
    nome: 'segundo-fator-usuario',
    limit: TENTATIVAS_DE_SEGUNDO_FATOR,
    keyGenerator: (req: Request): string => `usuario:${req.sessao?.usuarioId ?? ''}`,
  };
  return [limite(regra, armazem)];
}

/**
 * Pedido de envio de arquivo (S2.7): cada pedido gera uma URL pré-assinada e um registro pendente.
 * Um balde por usuário da sessão (vem depois do `autenticar`), 30 por minuto. Estourado, 429
 * `limite_excedido`; Valkey fora, 503 `limite_indisponivel` (fechado, como o 2FA).
 */
export function limitarEnvioDeArquivo(armazem: ArmazemDeLimites | null = null): RequestHandler[] {
  const regra = {
    windowMs: MS_POR_MINUTO,
    semStore: 'bloquear',
    nome: 'envio-de-arquivo-usuario',
    limit: ENVIOS_DE_ARQUIVO_POR_MINUTO,
    keyGenerator: (req: Request): string => `usuario:${req.sessao?.usuarioId ?? ''}`,
  } as const;
  return [limite(regra, armazem)];
}

/** Um balde por usuário na empresa ativa e por `nome`, por minuto; Valkey fora, 503 (fechado). */
function porUsuarioNaEmpresa(
  balde: Pick<Limite, 'nome' | 'limit'>,
  armazem: ArmazemDeLimites | null,
): RequestHandler[] {
  const regra = {
    ...balde,
    windowMs: MS_POR_MINUTO,
    semStore: 'bloquear',
    keyGenerator: (req: Request): string =>
      `usuario:${req.sessao?.usuarioId ?? ''}:empresa:${req.sessao?.organizacaoAtivaId ?? ''}`,
  } as const;
  return [limite(regra, armazem)];
}

/**
 * Escritas de títulos (S4.3): cada criação grava título, até 360 parcelas, até 100 linhas de
 * rateio e auditoria. Um balde por usuário na empresa ativa (vem depois do `contextoOrg` e do
 * `exigir`, antes da `idempotencia`), 30 por minuto. Estourado, 429 `limite_excedido`; Valkey fora,
 * 503 `limite_indisponivel` (fechado, como o envio de arquivo).
 */
export function limitarEscritaDeTitulos(armazem: ArmazemDeLimites | null = null): RequestHandler[] {
  return porUsuarioNaEmpresa(
    { nome: 'escrita-de-titulos-usuario', limit: ESCRITAS_DE_TITULOS_POR_MINUTO },
    armazem,
  );
}

/**
 * Escritas de regras de aprovação (S5.3): igual à de títulos (30 por minuto por usuário na empresa
 * ativa; 429 `limite_excedido`, 503 `limite_indisponivel`), em balde próprio.
 */
export function limitarEscritaDeRegras(armazem: ArmazemDeLimites | null = null): RequestHandler[] {
  return porUsuarioNaEmpresa(
    { nome: 'escrita-de-regras-usuario', limit: ESCRITAS_DE_REGRAS_POR_MINUTO },
    armazem,
  );
}

/**
 * Decisões de aprovação (S5.5b): 30 por minuto por usuário na empresa ativa, em balde próprio (429
 * `limite_excedido`, 503 `limite_indisponivel`).
 */
export function limitarEscritaDeAprovacoes(armazem: ArmazemDeLimites | null = null): RequestHandler[] {
  return porUsuarioNaEmpresa(
    { nome: 'escrita-de-aprovacoes-usuario', limit: ESCRITAS_DE_APROVACOES_POR_MINUTO },
    armazem,
  );
}

/**
 * Autocadastro (S2.5, D38): 5 pedidos por IP e 3 por e-mail do admin (`admin.email`) a cada hora,
 * contra a reserva de CNPJ e o disparo de e-mail em massa. Estourado, 429 `limite_excedido`;
 * Valkey fora, 503 `limite_indisponivel` (fechado, como o 2FA). Vem antes da validação do corpo.
 */
export function limitarCadastro(armazem: ArmazemDeLimites | null = null): RequestHandler[] {
  const base = { windowMs: JANELA_DO_CADASTRO_MS, semStore: 'bloquear' } as const;
  return [
    limite({ ...base, nome: 'cadastro-ip', limit: CADASTROS_POR_IP, keyGenerator: porIpDoCliente }, armazem),
    limite(
      {
        ...base,
        nome: 'cadastro-email',
        limit: CADASTROS_POR_EMAIL,
        keyGenerator: (req: Request): string => `email:${emailDoAdmin(req)}`,
      },
      armazem,
    ),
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
