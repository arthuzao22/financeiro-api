import { ErroIndisponivel } from '../../shared/errors/index.js';
import type {
  ArmazenamentoDeArquivos,
  ArquivoArmazenado,
  LeituraDoArquivo,
  UrlDeEnvio,
  UrlTemporaria,
} from './armazenamento-de-arquivos.js';

/** Sem `BLOB_READ_WRITE_TOKEN`: a API sobe, e só as rotas de arquivo respondem 503. */
export class ArmazenamentoIndisponivel implements ArmazenamentoDeArquivos {
  readonly provedor = 'nenhum';

  async urlDeEnvio(): Promise<UrlDeEnvio> {
    return Promise.reject(new ErroIndisponivel('armazenamento_nao_configurado'));
  }

  async consultar(): Promise<ArquivoArmazenado | null> {
    return Promise.reject(new ErroIndisponivel('armazenamento_nao_configurado'));
  }

  async urlDeLeitura(): Promise<UrlTemporaria> {
    return Promise.reject(new ErroIndisponivel('armazenamento_nao_configurado'));
  }

  async ler(): Promise<LeituraDoArquivo> {
    return Promise.reject(new ErroIndisponivel('armazenamento_nao_configurado'));
  }

  async remover(): Promise<void> {
    return Promise.reject(new ErroIndisponivel('armazenamento_nao_configurado'));
  }
}
