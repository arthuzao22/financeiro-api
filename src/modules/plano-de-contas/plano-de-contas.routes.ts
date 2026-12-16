import { Router } from 'express';
import { cadeiasDeCadastro, type MiddlewaresDeCadastro } from '../../shared/http/cadeias-de-cadastro.js';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { MiddlewaresPlataforma } from '../plataforma/plataforma.routes.js';
import type { CategoriasController } from './controllers/categorias.controller.js';
import type { EstruturaDreController } from './controllers/estrutura-dre.controller.js';
import type { ModeloDaPlataformaController } from './controllers/modelo-da-plataforma.controller.js';
import { AlterarCategoriaValidator } from './validators/alterar-categoria.validator.js';
import { AlterarLinhaDreValidator } from './validators/alterar-linha-dre.validator.js';
import { AtribuirFuncaoValidator } from './validators/atribuir-funcao.validator.js';
import { CriarCategoriaValidator } from './validators/criar-categoria.validator.js';
import { CriarLinhaDreValidator } from './validators/criar-linha-dre.validator.js';
import { MoverCategoriaValidator } from './validators/mover-categoria.validator.js';
import { ReordenarLinhasDreValidator } from './validators/reordenar-linhas-dre.validator.js';
import { TrocarModeloValidator } from './validators/trocar-modelo.validator.js';
import { VersaoNoPlanoValidator } from './validators/versao-no-plano.validator.js';

/** /categorias (S3.5): plano de contas da empresa ativa; leitura `cadastros.ver`, escrita `cadastros.gerenciar`. */
export function rotasCategorias(c: CategoriasController, m: MiddlewaresDeCadastro): Router {
  const { leitura, escrita } = cadeiasDeCadastro(m);
  const versao = new VersaoNoPlanoValidator();
  return Router()
    .get('/', ...leitura, c.listar)
    .post('/', ...escrita, comCorpo(new CriarCategoriaValidator(), c.criar))
    .patch('/:id', ...escrita, comCorpo(new AlterarCategoriaValidator(), c.alterar))
    .post('/:id/mover', ...escrita, comCorpo(new MoverCategoriaValidator(), c.mover))
    .post('/:id/desativar', ...escrita, comCorpo(versao, c.desativar))
    .post('/:id/ativar', ...escrita, comCorpo(versao, c.ativar))
    .post('/:id/atribuir-funcao', ...escrita, comCorpo(new AtribuirFuncaoValidator(), c.atribuirFuncao));
}

/**
 * /dre/estrutura (S3.5): linhas da DRE da empresa ativa. `/reordenar` antes de `/:id`. Montado em
 * `/dre/estrutura` (e não em `/dre`), para o relatório da DRE (S10) não capturar `/estrutura`.
 */
export function rotasEstruturaDre(c: EstruturaDreController, m: MiddlewaresDeCadastro): Router {
  const { leitura, escrita } = cadeiasDeCadastro(m);
  const versao = new VersaoNoPlanoValidator();
  return Router()
    .get('/', ...leitura, c.listar)
    .post('/', ...escrita, comCorpo(new CriarLinhaDreValidator(), c.criar))
    .post('/reordenar', ...escrita, comCorpo(new ReordenarLinhasDreValidator(), c.reordenar))
    .patch('/:id', ...escrita, comCorpo(new AlterarLinhaDreValidator(), c.alterar))
    .post('/:id/desativar', ...escrita, comCorpo(versao, c.desativar))
    .post('/:id/ativar', ...escrita, comCorpo(versao, c.ativar));
}

/**
 * /plataforma/modelo-plano-de-contas (S3.2, D44): a cadeia da plataforma (`autenticar → csrf →
 * exigirAdminPlataforma → exigirSegundoFator → idempotencia (PUT)`), sem empresa, permissão nem módulo.
 */
export function rotasModeloDaPlataforma(c: ModeloDaPlataformaController, m: MiddlewaresPlataforma): Router {
  const acesso = [m.autenticar, m.csrf, m.exigirAdminPlataforma, m.exigirSegundoFator];
  return Router()
    .get('/', ...acesso, c.obter)
    .put('/', ...acesso, m.idempotencia, comCorpo(new TrocarModeloValidator(), c.trocar));
}
