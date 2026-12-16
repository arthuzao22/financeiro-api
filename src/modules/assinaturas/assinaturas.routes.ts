import { Router, type RequestHandler } from 'express';
import type { PermissaoDaEmpresa } from '../../domain/permissoes/catalogo.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresPlataforma } from '../plataforma/plataforma.routes.js';
import type { AssinaturaDaOrganizacaoController } from './controllers/assinatura-da-organizacao.controller.js';
import type {
  AcoesDoTitular,
  PlataformaAssinaturasController,
} from './controllers/plataforma-assinaturas.controller.js';
import { EncerrarAssinaturaValidator } from './validators/encerrar-assinatura.validator.js';
import { NovaAssinaturaValidator } from './validators/nova-assinatura.validator.js';

export interface MiddlewaresAssinaturaDaOrganizacao {
  readonly autenticar: RequestHandler;
  readonly csrf: RequestHandler;
  readonly contextoOrg: RequestHandler;
  readonly exigir: (permissao: PermissaoDaEmpresa) => RequestHandler;
}

/** `GET/POST .../assinaturas` e `POST .../assinaturas/encerrar` de um tipo de titular. */
function rotasDoTitular(c: AcoesDoTitular, m: MiddlewaresPlataforma): Router {
  const acesso = [m.autenticar, m.csrf, m.exigirAdminPlataforma, m.exigirSegundoFator];
  const escrita = [...acesso, m.idempotencia];
  return Router({ mergeParams: true })
    .get('/', ...acesso, c.listar)
    .post('/', ...escrita, comCorpo(new NovaAssinaturaValidator(), c.criar))
    .post('/encerrar', ...escrita, comCorpo(new EncerrarAssinaturaValidator(), c.encerrar));
}

/**
 * /plataforma/{organizacoes|grupos}/:id/assinaturas (S2.6, D39): a cadeia da plataforma
 * (`autenticar → csrf → exigirAdminPlataforma → exigirSegundoFator → idempotencia (escritas)`).
 */
export function rotasAssinaturasDaPlataforma(
  c: PlataformaAssinaturasController,
  m: MiddlewaresPlataforma,
): Router {
  return Router()
    .use('/organizacoes/:id/assinaturas', rotasDoTitular(c.organizacoes, m))
    .use('/grupos/:id/assinaturas', rotasDoTitular(c.grupos, m));
}

/**
 * /organizacao/assinatura (S2.6, D39 4): núcleo (sem `exigirModulo`), só leitura, com
 * `organizacao.gerenciar`.
 */
export function rotasAssinaturaDaOrganizacao(
  c: AssinaturaDaOrganizacaoController,
  m: MiddlewaresAssinaturaDaOrganizacao,
): Router {
  return Router().get('/', m.autenticar, m.csrf, m.contextoOrg, m.exigir('organizacao.gerenciar'), c.obter);
}
