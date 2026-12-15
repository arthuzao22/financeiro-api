import { PoliticaDeBloqueio } from '../domain/autenticacao/politica-de-bloqueio.js';
import { PoliticaDeSessao } from '../domain/autenticacao/politica-de-sessao.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { OutboxPublisher } from '../infra/outbox/outbox-publisher.js';
import { AssinadorCsrf } from '../infra/seguranca/assinador-csrf.js';
import { HasherDeSenha } from '../infra/seguranca/hasher-de-senha.js';
import { WebAuthController } from '../modules/auth/controllers/web-auth.controller.js';
import { MeMapper } from '../modules/auth/mappers/me.mapper.js';
import { SessoesRepository } from '../modules/auth/repositories/sessoes.repository.js';
import { UsuariosRepository } from '../modules/auth/repositories/usuarios.repository.js';
import { VinculosRepository } from '../modules/auth/repositories/vinculos.repository.js';
import { AutenticadorDeCredenciais } from '../modules/auth/services/autenticador-de-credenciais.js';
import { SessoesService } from '../modules/auth/services/sessoes.service.js';
import { WebAuthService } from '../modules/auth/services/web-auth.service.js';
import { nomesDeCookies, type NomesDeCookies } from '../shared/http/cookies.js';
import type { Base } from './base.js';
import { montarModulosDaEmpresa } from './organizacoes.js';
import { montarSegundoFator, type PecasSegundoFator } from './segundo-fator.js';

/** O que o módulo auth entrega: o controller e as peças dos middlewares `autenticar`, `csrf` e limite geral. */
export interface PecasAuth {
  readonly controller: WebAuthController;
  readonly sessoes: SessoesService;
  readonly csrf: AssinadorCsrf;
  readonly cookies: NomesDeCookies;
  /** 2FA (S2.4a): controller de /auth/segundo-fator e a porta do `exigirSegundoFator`. */
  readonly segundoFator: PecasSegundoFator;
}

export function montarAuth(base: Base): PecasAuth {
  const { banco, env } = base;
  const usuarios = new UsuariosRepository();
  const vinculos = new VinculosRepository();
  const sessoes = new SessoesService({
    banco,
    sessoes: new SessoesRepository(),
    vinculos,
    politica: new PoliticaDeSessao(),
  });
  const autenticador = new AutenticadorDeCredenciais({
    banco,
    usuarios,
    hasher: new HasherDeSenha(),
    bloqueio: new PoliticaDeBloqueio(),
    outbox: new OutboxPublisher(),
  });
  const csrf = new AssinadorCsrf(env.valores.COOKIE_SEGREDO);
  const mapper = new MeMapper();
  const modulos = montarModulosDaEmpresa(base);
  const auditor = new Auditor();
  const deps = { banco, autenticador, sessoes, usuarios, vinculos, mapper, auditor, csrf, modulos };
  const seguro = env.ehProducao();
  const cookies = nomesDeCookies(seguro);
  const controller = new WebAuthController(new WebAuthService(deps), { seguro, nomes: cookies });
  return { controller, sessoes, csrf, cookies, segundoFator: montarSegundoFator(base) };
}
