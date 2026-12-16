import type { Express } from 'express';
import { App } from '../../../app.js';
import { montarServicoDeSenha } from '../../../composicao/senha.js';
import { Env } from '../../../config/env.js';
import { montarContainer, type Container } from '../../../container.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { limitarCadastro } from '../../../middlewares/rate-limit.js';
import { SEGREDO_COOKIE } from '../../auth/__tests__/cenario-de-auth.js';
import { CadastroController } from '../controllers/cadastro.controller.js';
import type { CadastroRepository } from '../repositories/cadastro.repository.js';
import { CadastroService } from '../services/cadastro.service.js';
import { StoreDeLimiteFora } from './store-de-limite-fora.js';

/**
 * S2.5 · apps do autocadastro com uma peça trocada: proxies confiáveis (o IP vem do
 * `X-Forwarded-For`), o repository com barreira (corridas) ou o Valkey fora (503). O resto é a
 * composição real (`montarContainer`), sem `REDIS_URL` (rate limit em memória, por container).
 */

const containers: Container[] = [];

function containerDeTeste(proxies = 0): Container {
  const env = Env.carregar({
    NODE_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    LOG_LEVEL: 'silent',
    COOKIE_SEGREDO: SEGREDO_COOKIE,
    LIMITE_REQUISICOES_POR_MINUTO: '10000',
    PROXIES_CONFIAVEIS: String(proxies),
  });
  const container = montarContainer(env);
  containers.push(container);
  return container;
}

/** Um proxy confiável na frente (como no Render): `req.ip` sai do `X-Forwarded-For`. */
export function appAtrasDoProxy(): Express {
  return new App(containerDeTeste(1)).montar();
}

/** O autocadastro com outro repository (ex.: com barreira). */
export function appComRepository(cadastros: CadastroRepository): Express {
  const container = containerDeTeste();
  const service = new CadastroService({
    banco: container.banco,
    cadastros,
    confirmador: montarServicoDeSenha(container),
    outbox: new OutboxPublisher(),
    auditor: new Auditor(),
  });
  const controllers = { ...container.controllers, cadastro: new CadastroController(service) };
  return new App({ ...container, controllers }).montar();
}

/** O rate limit do cadastro com o Valkey configurado e fora do ar. */
export function appComValkeyFora(): Express {
  const container = containerDeTeste();
  const armazem = { criar: () => new StoreDeLimiteFora(), logger: container.logger };
  const middlewares = { ...container.middlewares, limitarCadastro: limitarCadastro(armazem) };
  return new App({ ...container, middlewares }).montar();
}

export async function encerrarApps(): Promise<void> {
  await Promise.all(containers.splice(0).map(async (container) => container.banco.encerrar()));
}
