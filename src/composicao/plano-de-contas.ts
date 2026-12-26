import { ConferenciaDaCategoria } from '../domain/plano-de-contas/categoria/conferencia-da-categoria.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { CategoriasController } from '../modules/plano-de-contas/controllers/categorias.controller.js';
import { EstruturaDreController } from '../modules/plano-de-contas/controllers/estrutura-dre.controller.js';
import { ModeloDaPlataformaController } from '../modules/plano-de-contas/controllers/modelo-da-plataforma.controller.js';
import { CategoriaMapper } from '../modules/plano-de-contas/mappers/categoria.mapper.js';
import { LinhaDreMapper } from '../modules/plano-de-contas/mappers/linha-dre.mapper.js';
import { ModeloMapper } from '../modules/plano-de-contas/mappers/modelo.mapper.js';
import { CategoriasPorFuncaoRepository } from '../modules/plano-de-contas/repositories/categorias-por-funcao.repository.js';
import { CategoriasRepository } from '../modules/plano-de-contas/repositories/categorias.repository.js';
import { LinhasDreRepository } from '../modules/plano-de-contas/repositories/linhas-dre.repository.js';
import { ModeloRepository } from '../modules/plano-de-contas/repositories/modelo.repository.js';
import { CategoriasParaLancamentoService } from '../modules/plano-de-contas/services/categorias-para-lancamento.service.js';
import { CategoriasPorFuncaoService } from '../modules/plano-de-contas/services/categorias-por-funcao.service.js';
import { CategoriasService } from '../modules/plano-de-contas/services/categorias.service.js';
import { CopiaDoModeloService } from '../modules/plano-de-contas/services/copia-do-modelo.service.js';
import { EstruturaDreService } from '../modules/plano-de-contas/services/estrutura-dre.service.js';
import { ModeloDaPlataformaService } from '../modules/plano-de-contas/services/modelo-da-plataforma.service.js';
import { IdNoPlanoValidator } from '../modules/plano-de-contas/validators/id-no-plano.validator.js';
import { ListarCategoriasValidator } from '../modules/plano-de-contas/validators/listar-categorias.validator.js';
import { ListarLinhasDreValidator } from '../modules/plano-de-contas/validators/listar-linhas-dre.validator.js';
import { montarAlcanceDasRegras } from './aprovacoes.js';
import type { Base } from './base.js';

/** /plataforma/modelo-plano-de-contas (S3.2, D44). */
export function montarModeloDaPlataforma(base: Pick<Base, 'banco'>): ModeloDaPlataformaController {
  const service = new ModeloDaPlataformaService({
    banco: base.banco,
    modelo: new ModeloRepository(),
    mapper: new ModeloMapper(),
    auditor: new Auditor(),
  });
  return new ModeloDaPlataformaController(service);
}

/** A cópia do modelo para a empresa (S3.3), usada pela plataforma (criar, aprovar) e pelo seed local. */
export function montarCopiaDoModelo(): CopiaDoModeloService {
  return new CopiaDoModeloService({
    modelo: new ModeloRepository(),
    linhas: new LinhasDreRepository(),
    categorias: new CategoriasRepository(),
    auditor: new Auditor(),
  });
}

/** As categorias dos lançamentos automáticos, por função (S6.4b). */
export function montarCategoriasPorFuncao(): CategoriasPorFuncaoService {
  return new CategoriasPorFuncaoService(new CategoriasPorFuncaoRepository());
}

/** A categoria de uma tarifa, rendimento ou ajuste, conferida e travada (S6.8). */
export function montarCategoriasParaLancamento(): CategoriasParaLancamentoService {
  return new CategoriasParaLancamentoService(new CategoriasRepository());
}

/** /categorias (S3.5): plano de contas da empresa ativa. */
export function montarCategorias(base: Pick<Base, 'banco'>): CategoriasController {
  const service = new CategoriasService({
    banco: base.banco,
    categorias: new CategoriasRepository(),
    linhas: new LinhasDreRepository(),
    conferencia: new ConferenciaDaCategoria(),
    alcance: montarAlcanceDasRegras(),
    mapper: new CategoriaMapper(),
    auditor: new Auditor(),
  });
  return new CategoriasController(service, {
    id: new IdNoPlanoValidator(),
    listar: new ListarCategoriasValidator(),
  });
}

/** /dre/estrutura (S3.5): linhas da DRE da empresa ativa. */
export function montarEstruturaDre(base: Pick<Base, 'banco'>): EstruturaDreController {
  const service = new EstruturaDreService({
    banco: base.banco,
    linhas: new LinhasDreRepository(),
    categorias: new CategoriasRepository(),
    mapper: new LinhaDreMapper(),
    auditor: new Auditor(),
  });
  return new EstruturaDreController(service, {
    id: new IdNoPlanoValidator(),
    listar: new ListarLinhasDreValidator(),
  });
}
