import type { RequestHandler } from 'express';
import type { PermissaoDaEmpresa } from '../domain/permissoes/catalogo.js';
import type { Modulo } from '../domain/permissoes/modulos.js';
import { IdempotenciaRepository } from '../infra/idempotencia/idempotencia.repository.js';
import type { ConexaoRedis } from '../infra/redis/conexao-redis.js';
import { StoreDeLimiteRedis } from '../infra/redis/store-de-limite-redis.js';
import { autenticar } from '../middlewares/autenticar.js';
import { contextoGrupo, contextoOrg } from '../middlewares/contexto-org.js';
import { permitirSoOPainel } from '../middlewares/cors.js';
import { exigirCsrf } from '../middlewares/csrf.js';
import { exigir } from '../middlewares/exigir.js';
import { exigirAdminPlataforma } from '../middlewares/exigir-admin-plataforma.js';
import { exigirModulo } from '../middlewares/exigir-modulo.js';
import { exigirSegundoFator, exigirSegundoFatorSeAdmin } from '../middlewares/exigir-segundo-fator.js';
import { idempotencia } from '../middlewares/idempotencia.js';
import {
  type ArmazemDeLimites,
  limitarCadastro,
  limitarEnvioDeArquivo,
  limitarEscritaDeAprovacoes,
  limitarEscritaDeRegras,
  limitarEscritaDeTitulos,
  limitarEsqueciSenha,
  limitarGeral,
  limitarLinkDeSenha,
  limitarLogin,
  limitarSegundoFator,
} from '../middlewares/rate-limit.js';
import type { PecasAuth } from './auth.js';
import type { Base } from './base.js';
import { montarModulosDaEmpresa } from './organizacoes.js';
import { montarLeitorDeAdmin } from './plataforma.js';

/**
 * Middlewares da API que dependem de services e da infraestrutura. Só o container da API os
 * monta (o worker não): os limitadores com Valkey abrem o socket já na montagem.
 *
 * Cadeia de uma rota de empresa (`.claude/rules/api.md`):
 * `autenticar → csrf → contextoOrg → exigirModulo('<modulo>') → exigir('<permissao>') → idempotencia`.
 * Os contextos leem os módulos ativos da empresa a cada requisição (S2.2). Rota de módulo sempre
 * ativo (ex.: `nucleo`) não monta `exigirModulo`. Leitura consolidada (S9) troca `contextoOrg`
 * por `contextoGrupo`.
 */
export interface MiddlewaresContainer {
  readonly cors: RequestHandler;
  readonly limitarGeral: RequestHandler;
  readonly autenticar: RequestHandler;
  readonly csrf: RequestHandler;
  /**
   * `Ator` da empresa ativa em `req.ator` (S1.5), com as permissões ∩ módulos ativos (S2.2); sem
   * empresa ativa, 403 `sem_organizacao_ativa`.
   */
  readonly contextoOrg: RequestHandler;
  /** Leitura consolidada (S9): vínculo com o grupo + `grupo.consolidado.ver`; `req.grupoId`. */
  readonly contextoGrupo: RequestHandler;
  /** 403 `modulo_inativo` com o módulo desligado na empresa; entre o contexto e `exigir` (S2.2). */
  readonly exigirModulo: (modulo: Modulo) => RequestHandler;
  /** 403 `sem_permissao` sem a permissão de empresa; depois de `contextoOrg`. */
  readonly exigir: (permissao: PermissaoDaEmpresa) => RequestHandler;
  /**
   * Rotas /plataforma (S2.3), no lugar do `contextoOrg`: 403 `somente_admin_plataforma` se o usuário
   * da sessão não é admin da plataforma ativo (relido no banco a cada requisição); `req.admin`.
   */
  readonly exigirAdminPlataforma: RequestHandler;
  /**
   * 2FA do admin (S2.4a, D36), logo depois do `exigirAdminPlataforma`: 403
   * `segundo_fator_nao_cadastrado` sem cadastro ativo; 403 `segundo_fator_exigido` com a sessão
   * ainda não confirmada. Relido no banco a cada requisição.
   */
  readonly exigirSegundoFator: RequestHandler;
  /**
   * Rotas do próprio usuário que o admin da plataforma também usa (S2.8, notificações): admin da
   * plataforma ativo passa pelo mesmo 2FA do `/plataforma`; os demais usuários passam direto.
   */
  readonly exigirSegundoFatorSeAdmin: RequestHandler;
  /** Mutações de empresa: a chave vale para o usuário na empresa ativa; depois de `exigir`. */
  readonly idempotencia: RequestHandler;
  /** Rotas de identidade e /plataforma (sem empresa ativa): a chave vale para o usuário. */
  readonly idempotenciaDeIdentidade: RequestHandler;
  readonly limitarLogin: readonly RequestHandler[];
  readonly limitarEsqueciSenha: readonly RequestHandler[];
  /** Redefinir senha e aceitar convite (token do link). */
  readonly limitarLinkDeSenha: readonly RequestHandler[];
  /** Rotas do 2FA que conferem código: 5 a cada 15 min por usuário. */
  readonly limitarSegundoFator: readonly RequestHandler[];
  /** Autocadastro (S2.5): 5 por IP e 3 por e-mail do admin a cada hora. */
  readonly limitarCadastro: readonly RequestHandler[];
  /** Pedido de envio de arquivo (S2.7): 30 por minuto por usuário. */
  readonly limitarEnvioDeArquivo: readonly RequestHandler[];
  /** Escritas de títulos (S4.3): 30 por minuto por usuário na empresa ativa. */
  readonly limitarEscritaDeTitulos: readonly RequestHandler[];
  /** Escritas de regras de aprovação (S5.3): 30 por minuto por usuário na empresa ativa. */
  readonly limitarEscritaDeRegras: readonly RequestHandler[];
  /** Decisões de aprovação (S5.5b): 30 por minuto por usuário na empresa ativa. */
  readonly limitarEscritaDeAprovacoes: readonly RequestHandler[];
}

/** Com Valkey, a contagem é compartilhada entre as instâncias; sem ele, fica na memória. */
function montarArmazem(redis: ConexaoRedis | null, base: Pick<Base, 'logger'>): ArmazemDeLimites | null {
  if (redis === null) return null;
  return { criar: (nome) => new StoreDeLimiteRedis(redis.comandos, nome), logger: base.logger };
}

type Limitadores = Pick<
  MiddlewaresContainer,
  | 'limitarLogin'
  | 'limitarEsqueciSenha'
  | 'limitarLinkDeSenha'
  | 'limitarSegundoFator'
  | 'limitarCadastro'
  | 'limitarEnvioDeArquivo'
  | 'limitarEscritaDeTitulos'
  | 'limitarEscritaDeRegras'
  | 'limitarEscritaDeAprovacoes'
>;

/** Os limitadores de rota (o geral fica à parte: precisa do cookie de sessão). */
function montarLimitadores(armazem: ArmazemDeLimites | null): Limitadores {
  return {
    limitarLogin: limitarLogin(armazem),
    limitarEsqueciSenha: limitarEsqueciSenha(armazem),
    limitarLinkDeSenha: limitarLinkDeSenha(armazem),
    limitarSegundoFator: limitarSegundoFator(armazem),
    limitarCadastro: limitarCadastro(armazem),
    limitarEnvioDeArquivo: limitarEnvioDeArquivo(armazem),
    limitarEscritaDeTitulos: limitarEscritaDeTitulos(armazem),
    limitarEscritaDeRegras: limitarEscritaDeRegras(armazem),
    limitarEscritaDeAprovacoes: limitarEscritaDeAprovacoes(armazem),
  };
}

export function montarMiddlewares(
  base: Base,
  auth: PecasAuth,
  redis: ConexaoRedis | null,
): MiddlewaresContainer {
  const { env, banco } = base;
  const armazem = montarArmazem(redis, base);
  const chaves = new IdempotenciaRepository(banco);
  const modulos = montarModulosDaEmpresa(base);
  const geral = { porMinuto: env.valores.LIMITE_REQUISICOES_POR_MINUTO, cookieDeSessao: auth.cookies.sessao };
  return {
    cors: permitirSoOPainel(env.valores.WEB_ORIGEM),
    limitarGeral: limitarGeral(geral, armazem),
    autenticar: autenticar(auth.sessoes, auth.cookies.sessao),
    csrf: exigirCsrf(auth.csrf),
    contextoOrg: contextoOrg(modulos),
    contextoGrupo: contextoGrupo(modulos),
    exigirModulo,
    exigir,
    exigirAdminPlataforma: exigirAdminPlataforma(montarLeitorDeAdmin(base)),
    exigirSegundoFator: exigirSegundoFator(auth.segundoFator.service),
    exigirSegundoFatorSeAdmin: exigirSegundoFatorSeAdmin({
      admin: montarLeitorDeAdmin(base),
      segundoFator: auth.segundoFator.service,
    }),
    idempotencia: idempotencia(chaves),
    idempotenciaDeIdentidade: idempotencia(chaves, { exigeEmpresa: false }),
    ...montarLimitadores(armazem),
  };
}
