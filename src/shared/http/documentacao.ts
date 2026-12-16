import type { ZodType } from 'zod';
import type { Permissao } from '../../domain/permissoes/catalogo.js';
import type { Modulo } from '../../domain/permissoes/modulos.js';
import type { StatusHttp } from './status-http.js';

/** Status de sucesso que o contrato documenta. */
/** 202: pedido recebido e processado depois (autocadastro, S2.5). */
export type StatusDeSucesso = typeof StatusHttp.OK | typeof StatusHttp.CRIADO | typeof StatusHttp.ACEITO;

export type MetodoHttp = 'get' | 'post' | 'patch' | 'put' | 'delete';

/**
 * publica: sem sessão. sessao: cookie `sid` (mutações com X-CSRF-Token).
 * admin_plataforma: sessão de um admin da plataforma (rotas /plataforma).
 */
export type Acesso = 'publica' | 'sessao' | 'admin_plataforma';

/** Código de regra de negócio do `docs/01` §6 (ex.: `RN-07a`). Vira `x-regras`. */
export type CodigoDeRegra = `RN-${string}`;

/**
 * Como uma rota aparece no contrato OpenAPI (`contrato/openapi.json`).
 * Cada módulo declara as suas num `*.openapi.ts`, usando os mesmos schemas Zod da validação.
 *
 * `permissao` vem do catálogo (`domain/permissoes/catalogo.ts`, S1.2) e `modulo` do catálogo de
 * módulos (`domain/permissoes/modulos.ts`, S2.2).
 */
export interface RotaDocumentada {
  readonly metodo: MetodoHttp;
  /** Relativo a /api/v1, no formato do Express (ex.: /titulos/:id). */
  readonly caminho: string;
  /** Nome estável da operação, usado pelos clientes gerados (ex.: titulos.criar). */
  readonly operacao: string;
  readonly tag: string;
  readonly resumo: string;
  readonly acesso: Acesso;
  /** Vira `x-permissao`. */
  readonly permissao?: Permissao;
  /**
   * Módulo do plano da rota. Vira `x-modulo`. Fora dos sempre ativos, a cadeia tem
   * `exigirModulo(modulo)` e o gerador acrescenta o 403 `modulo_inativo`; módulo sempre ativo
   * (`nucleo`, ...) só documenta, sem o middleware (nunca recusaria).
   */
  readonly modulo?: Modulo;
  /** Regras de negócio que a rota aplica. Vira `x-regras`. */
  readonly regras?: readonly CodigoDeRegra[];
  /** Schema de entrada do corpo: `validador.paraOpenApi()`. */
  readonly corpo?: ZodType;
  /** Schema dos parâmetros de caminho que não são UUID (o padrão). */
  readonly parametros?: ZodType;
  /** Schema da query string (filtros, cursor, limite). */
  readonly consulta?: ZodType;
  /** Listagem com `meta.proximoCursor` (Resposta.lista). */
  readonly paginada?: boolean;
  /** Exige o header Idempotency-Key. Vira `x-idempotente`. Toda mutação declara `true`. */
  readonly idempotente?: boolean;
  /**
   * Exceção à idempotência de mutação, com o motivo (vira `x-idempotente: false` e
   * `x-sem-idempotencia`; sem o header Idempotency-Key). Nunca junto com `idempotente: true`
   * (o gerador recusa). Só para rotas da lista fechada do teste do catálogo.
   */
  readonly semIdempotencia?: string;
  /** Schema do campo `dados` da resposta de sucesso. */
  readonly resposta: ZodType;
  /** Status da resposta de sucesso (padrão 200; criação usa 201). */
  readonly sucesso?: StatusDeSucesso;
  /** Status de erro que a rota pode devolver, além de 500. */
  readonly erros: readonly number[];
  /**
   * Códigos (`erro.codigo`) que a rota devolve em cada status de `erros` (ex.:
   * `{ 401: ['credenciais_invalidas'] }`). Vira `x-codigos` na resposta e entra na descrição.
   * Status fora de `erros` faz o gerador lançar erro.
   */
  readonly codigos?: Readonly<Partial<Record<number, readonly string[]>>>;
  /**
   * Status não 2xx que a rota devolve com o envelope `{ dados }` (ex.: 500 da saúde com `degradado`).
   * O contrato descreve esses status como `oneOf` do envelope e do `Erro` (uma exceção ainda vira `Erro`).
   */
  readonly respostasComDados?: readonly number[];
}
