import { BlobNotFoundError, head, del, issueSignedToken, presignUrl } from '@vercel/blob';
import type {
  ArmazenamentoDeArquivos,
  ArquivoArmazenado,
  PedidoDeEnvio,
  UrlDeEnvio,
  UrlTemporaria,
} from './armazenamento-de-arquivos.js';

/** Versão da API do Blob que as URLs pré-assinadas de PUT esperam (a mesma do SDK). */
const VERSAO_DA_API = '13';
const ACESSO = 'private';

/** `text/csv; charset=utf-8` → `text/csv`: compara-se só o tipo declarado no pedido. */
function tipoSemParametros(contentType: string): string {
  return (contentType.split(';')[0] ?? '').trim().toLowerCase();
}

/**
 * Vercel Blob com store privado: envio e leitura por URL pré-assinada (`issueSignedToken` +
 * `presignUrl`), sem expor o token de leitura e escrita. A chave vira o `pathname` do blob.
 */
export class ArmazenamentoVercelBlob implements ArmazenamentoDeArquivos {
  readonly provedor = 'vercel_blob';

  constructor(private readonly token: string) {}

  async urlDeEnvio(pedido: PedidoDeEnvio): Promise<UrlDeEnvio> {
    const validUntil = Date.now() + pedido.validadeMs;
    const restricoes = { allowedContentTypes: [pedido.mime], maximumSizeInBytes: pedido.tamanhoMaximoBytes };
    const assinatura = await issueSignedToken({
      token: this.token,
      pathname: pedido.chave,
      operations: ['put'],
      validUntil,
      ...restricoes,
    });
    const { presignedUrl } = await presignUrl(assinatura, {
      operation: 'put',
      pathname: pedido.chave,
      validUntil,
      ...restricoes,
      addRandomSuffix: false,
      allowOverwrite: false,
      access: ACESSO,
    });
    const cabecalhos = {
      'x-api-version': VERSAO_DA_API,
      'x-vercel-blob-access': ACESSO,
      'x-content-type': pedido.mime,
    };
    return { url: presignedUrl, metodo: 'PUT', cabecalhos, expiraEm: new Date(validUntil) };
  }

  async consultar(chave: string): Promise<ArquivoArmazenado | null> {
    try {
      const blob = await head(chave, { token: this.token });
      return { tamanhoBytes: blob.size, mime: tipoSemParametros(blob.contentType) };
    } catch (erro) {
      if (erro instanceof BlobNotFoundError) return null;
      throw erro;
    }
  }

  async urlDeLeitura(chave: string, validadeMs: number): Promise<UrlTemporaria> {
    const validUntil = Date.now() + validadeMs;
    const assinatura = await issueSignedToken({
      token: this.token,
      pathname: chave,
      operations: ['get'],
      validUntil,
    });
    const { presignedUrl } = await presignUrl(assinatura, {
      operation: 'get',
      pathname: chave,
      validUntil,
      access: ACESSO,
    });
    return { url: presignedUrl, expiraEm: new Date(validUntil) };
  }

  async remover(chave: string): Promise<void> {
    await del(chave, { token: this.token });
  }
}
