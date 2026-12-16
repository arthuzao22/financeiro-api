import type { Env } from '../config/env.js';
import { PoliticaDeArquivos } from '../domain/arquivos/politica-de-arquivos.js';
import type { ArmazenamentoDeArquivos } from '../infra/armazenamento/armazenamento-de-arquivos.js';
import { ArmazenamentoIndisponivel } from '../infra/armazenamento/armazenamento-indisponivel.js';
import { ArmazenamentoVercelBlob } from '../infra/armazenamento/armazenamento-vercel-blob.js';
import { novoUuidV7 } from '../infra/ids/uuid-v7.js';
import { ArquivosController } from '../modules/arquivos/controllers/arquivos.controller.js';
import { ArquivoMapper } from '../modules/arquivos/mappers/arquivo.mapper.js';
import { ArquivosRepository } from '../modules/arquivos/repositories/arquivos.repository.js';
import { ArquivosService } from '../modules/arquivos/services/arquivos.service.js';
import { IdDoArquivoValidator } from '../modules/arquivos/validators/id-do-arquivo.validator.js';
import type { Base } from './base.js';

/** Vercel Blob privado com `BLOB_READ_WRITE_TOKEN`; sem ele, as rotas de arquivo respondem 503. */
export function montarArmazenamento(env: Env): ArmazenamentoDeArquivos {
  const { BLOB_READ_WRITE_TOKEN } = env.valores;
  return BLOB_READ_WRITE_TOKEN === undefined
    ? new ArmazenamentoIndisponivel()
    : new ArmazenamentoVercelBlob(BLOB_READ_WRITE_TOKEN);
}

/** /arquivos (S2.7). O armazenamento entra por parâmetro: os testes passam o em memória. */
export function montarArquivos(
  base: Pick<Base, 'banco'>,
  armazenamento: ArmazenamentoDeArquivos,
): ArquivosController {
  const service = new ArquivosService({
    banco: base.banco,
    arquivos: new ArquivosRepository(),
    armazenamento,
    politica: new PoliticaDeArquivos(),
    mapper: new ArquivoMapper(),
    novoId: () => novoUuidV7(),
    agora: () => new Date(),
  });
  return new ArquivosController(service, new IdDoArquivoValidator());
}
