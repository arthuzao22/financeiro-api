import express, { type Express, Router } from 'express';
import helmet from 'helmet';
import type { Container } from './container.js';
import { rotaInexistente, tratarErros } from './middlewares/erros.js';
import { requestId } from './middlewares/request-id.js';
import { rotasSaude } from './modules/saude/saude.routes.js';

const LIMITE_CORPO = '100kb';

/** Monta o Express: middlewares globais, rotas /api/v1 e tratamento de erros. */
export class App {
  constructor(private readonly container: Container) {}

  montar(): Express {
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', this.container.env.valores.PROXIES_CONFIAVEIS);
    app.use(requestId());
    app.use(helmet());
    app.use(express.json({ limit: LIMITE_CORPO }));
    app.use('/api/v1', this.rotasV1());
    app.use(rotaInexistente());
    app.use(tratarErros(this.container.rastreador));
    return app;
  }

  private rotasV1(): Router {
    const { controllers } = this.container;
    return Router().use('/saude', rotasSaude(controllers.saude));
  }
}
