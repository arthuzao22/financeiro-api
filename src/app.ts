import cookieParser from 'cookie-parser';
import express, { type Express, Router } from 'express';
import helmet from 'helmet';
import type { Container } from './container.js';
import { rotaInexistente, tratarErros } from './middlewares/erros.js';
import { requestId } from './middlewares/request-id.js';
import { semCache } from './middlewares/sem-cache.js';
import {
  rotasCentralDeAprovacoes,
  rotasHistoricoDeAprovacao,
} from './modules/aprovacoes/central-de-aprovacoes.routes.js';
import { rotasRegrasDeAprovacao } from './modules/aprovacoes/regras-de-aprovacao.routes.js';
import { rotasAuditoriaDaPlataforma } from './modules/auditoria/auditoria.routes.js';
import { rotasArquivos } from './modules/arquivos/arquivos.routes.js';
import {
  rotasAssinaturaDaOrganizacao,
  rotasAssinaturasDaPlataforma,
} from './modules/assinaturas/assinaturas.routes.js';
import { type ControllersAuth, rotasAuth } from './modules/auth/auth.routes.js';
import { rotasAvulsas, rotasTransferencias } from './modules/avulsas/avulsas.routes.js';
import { rotasBaixaMultipla, rotasBaixas, rotasEstornos } from './modules/baixas/baixas.routes.js';
import { rotasCadastro } from './modules/cadastro/cadastro.routes.js';
import { rotasCentrosDeCusto } from './modules/centros-de-custo/centros-de-custo.routes.js';
import { rotasConciliacao } from './modules/conciliacao/conciliacao.routes.js';
import { rotasExtratos } from './modules/conciliacao/extratos.routes.js';
import { rotasContas } from './modules/contas-financeiras/contas.routes.js';
import { rotasEquipe } from './modules/equipe/equipe.routes.js';
import { rotasImportacoes } from './modules/extratos/importacoes.routes.js';
import { rotasMapeamentosCsv } from './modules/extratos/mapeamentos-csv.routes.js';
import { rotasDoLivroNasContas, rotasMovimentacoes } from './modules/movimentacoes/movimentacoes.routes.js';
import { rotasNotificacoes } from './modules/notificacoes/notificacoes.routes.js';
import { rotasOrganizacao } from './modules/organizacoes/organizacoes.routes.js';
import { rotasPessoas } from './modules/pessoas/pessoas.routes.js';
import { type MiddlewaresPlataforma, rotasPlataforma } from './modules/plataforma/plataforma.routes.js';
import {
  rotasCategorias,
  rotasEstruturaDre,
  rotasModeloDaPlataforma,
} from './modules/plano-de-contas/plano-de-contas.routes.js';
import { rotasRecorrencias } from './modules/recorrencias/recorrencias.routes.js';
import { rotasSaude } from './modules/saude/saude.routes.js';
import { rotasParcelas } from './modules/titulos/parcelas.routes.js';
import { rotasTitulos } from './modules/titulos/titulos.routes.js';
import { recusarMeioCaractere } from './shared/http/json-bem-formado.js';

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
    app.use(express.json({ limit: LIMITE_CORPO, reviver: recusarMeioCaractere }));
    app.use(cookieParser());
    app.use(this.container.middlewares.cors);
    app.use(this.container.middlewares.limitarGeral);
    app.use('/api/v1', semCache, this.rotasV1());
    app.use(rotaInexistente());
    app.use(tratarErros(this.container.rastreador));
    return app;
  }

  private rotasV1(): Router {
    const { controllers, middlewares } = this.container;
    return Router()
      .use('/saude', rotasSaude(controllers.saude))
      .use('/auth', rotasAuth(this.controllersAuth(), middlewares))
      .use('/cadastro', rotasCadastro(controllers.cadastro, middlewares))
      .use(
        '/organizacao/assinatura',
        rotasAssinaturaDaOrganizacao(controllers.assinaturas.organizacao, middlewares),
      )
      .use('/organizacao', rotasOrganizacao(controllers.organizacao, middlewares))
      .use('/equipe', rotasEquipe(controllers.equipe, middlewares))
      .use(this.rotasDeCadastros())
      .use(this.rotasDeTitulos())
      .use('/arquivos', rotasArquivos(controllers.arquivos, middlewares))
      .use('/notificacoes', rotasNotificacoes(controllers.notificacoes, middlewares))
      .use('/plataforma', rotasPlataforma(controllers.plataforma, this.middlewaresDaPlataforma()))
      .use(
        '/plataforma/auditoria',
        rotasAuditoriaDaPlataforma(controllers.auditoria, this.middlewaresDaPlataforma()),
      )
      .use(
        '/plataforma/modelo-plano-de-contas',
        rotasModeloDaPlataforma(controllers.modeloPlanoDeContas, this.middlewaresDaPlataforma()),
      )
      .use(
        '/plataforma',
        rotasAssinaturasDaPlataforma(controllers.assinaturas.plataforma, this.middlewaresDaPlataforma()),
      );
  }

  /**
   * Cadastros da empresa ativa (núcleo): pessoas, plano de contas, estrutura da DRE, contas e centros de
   * custo. O livro nas contas (S6.9) vem antes: `/contas/saldos` cairia no `/contas/:id`.
   */
  private rotasDeCadastros(): Router {
    const { controllers, middlewares } = this.container;
    return Router()
      .use('/pessoas', rotasPessoas(controllers.pessoas, middlewares))
      .use('/categorias', rotasCategorias(controllers.categorias, middlewares))
      .use('/dre/estrutura', rotasEstruturaDre(controllers.estruturaDre, middlewares))
      .use('/contas', rotasDoLivroNasContas(controllers.livroNasContas, middlewares))
      .use('/contas', rotasContas(controllers.contas, middlewares))
      .use('/centros-custo', rotasCentrosDeCusto(controllers.centrosDeCusto, middlewares));
  }

  /**
   * Títulos a pagar e a receber, agenda por parcela (S4), baixas, estornos, transferências, avulsas e o
   * livro (S6), importação de extrato e conciliação (S7), recorrências (S8) e aprovações (S5: regras antes da central) da empresa ativa.
   */
  private rotasDeTitulos(): Router {
    const { controllers, middlewares } = this.container;
    return Router()
      .use('/titulos', rotasTitulos(controllers.titulos, middlewares))
      .use('/titulos', rotasHistoricoDeAprovacao(controllers.centralDeAprovacoes, middlewares))
      .use('/titulos', rotasBaixas(controllers.baixas, middlewares))
      .use('/baixas', rotasBaixaMultipla(controllers.baixas, middlewares))
      .use('/movimentacoes', rotasEstornos(controllers.estornos, middlewares))
      .use('/movimentacoes', rotasAvulsas(controllers.avulsas, middlewares))
      .use('/movimentacoes', rotasMovimentacoes(controllers.movimentacoes, middlewares))
      .use('/transferencias', rotasTransferencias(controllers.avulsas, middlewares))
      .use('/importacoes', rotasImportacoes(controllers.importacoes, middlewares))
      .use('/mapeamentos-csv', rotasMapeamentosCsv(controllers.mapeamentosCsv, middlewares))
      .use('/extratos', rotasExtratos(controllers.extratos, middlewares))
      .use('/conciliacao', rotasConciliacao(controllers.conciliacao, middlewares))
      .use('/parcelas', rotasParcelas(controllers.parcelas, middlewares))
      .use('/recorrencias', rotasRecorrencias(controllers.recorrencias, middlewares))
      .use('/aprovacoes/regras', rotasRegrasDeAprovacao(controllers.regrasDeAprovacao, middlewares))
      .use('/aprovacoes', rotasCentralDeAprovacoes(controllers.centralDeAprovacoes, middlewares));
  }

  private controllersAuth(): ControllersAuth {
    const { auth, senha, segundoFator } = this.container.controllers;
    return { web: auth, senha, segundoFator };
  }

  /** /plataforma: sem empresa ativa, a idempotência é a de identidade (chave por usuário). */
  private middlewaresDaPlataforma(): MiddlewaresPlataforma {
    const { middlewares } = this.container;
    return { ...middlewares, idempotencia: middlewares.idempotenciaDeIdentidade };
  }
}
