// S7.6 (QA) · a aplicação inteira ligada como dono do schema, que ignora o RLS: o que separa empresas aqui são só os
// filtros das consultas.
import type { Express } from 'express';
import { App } from '../../../app.js';
import { Env } from '../../../config/env.js';
import { montarContainer } from '../../../container.js';
import type { Banco } from '../../../infra/db/banco.js';
import { SEGREDO_COOKIE } from '../../auth/__tests__/cenario-de-auth.js';

export function novaAppSemRls(): { readonly app: Express; readonly banco: Banco } {
  const env = Env.carregar({
    NODE_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL_MIGRACAO,
    LOG_LEVEL: 'silent',
    COOKIE_SEGREDO: SEGREDO_COOKIE,
    LIMITE_REQUISICOES_POR_MINUTO: '10000',
  });
  const container = montarContainer(env);
  return { app: new App(container).montar(), banco: container.banco };
}
