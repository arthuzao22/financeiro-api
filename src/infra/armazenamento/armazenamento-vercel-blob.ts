import { BlobNotFoundError, del, get, head, issueSignedToken, presignUrl } from '@vercel/blob';
import { ErroIndisponivel } from '../../shared/errors/index.js';
import type { Logger } from '../logger.js';
import type {
  ArmazenamentoDeArquivos,
  ArquivoArmazenado,
  LeituraDoArquivo,
  PedidoDeEnvio,
  UrlDeEnvio,
  UrlTemporaria,
} from './armazenamento-de-arquivos.js';
import { type AndamentoDoDownload, bytesAteOLimite } from './bytes-ate-o-limite.js';
import { diagnosticoDaFalha } from './diagnostico-da-falha.js';

/** Versão da API do Blob que as URLs pré-assinadas de PUT esperam (a mesma do SDK). */
const VERSAO_DA_API = '13';
const ACESSO = 'private';
/** Da conexão ao último byte. */
const TEMPO_DA_LEITURA_MS = 30_000;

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

  constructor(
    private readonly token: string,
    private readonly logger: Logger,
    private readonly tempoDaLeituraMs = TEMPO_DA_LEITURA_MS,
  ) {}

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

  /**
   * O erro sai sem a causa: a do SDK e a da rede podem citar o endereço do arquivo. O que dá para dizer dela
   * vai para o log (`diagnosticoDaFalha`).
   */
  async ler(chave: string, maximoBytes: number): Promise<LeituraDoArquivo> {
    const abortSignal = AbortSignal.timeout(this.tempoDaLeituraMs);
    const andamento: AndamentoDoDownload = { fase: 'conexao', bytesRecebidos: 0 };
    const inicio = performance.now();
    const opcoes = { token: this.token, access: ACESSO, useCache: false, abortSignal } as const;
    try {
      const achado = await get(chave, opcoes);
      const fluxo = achado?.stream ?? null;
      if (fluxo === null) return { tipo: 'ausente' };
      const bytes = await bytesAteOLimite(fluxo, maximoBytes, andamento);
      return bytes === null ? { tipo: 'grande_demais' } : { tipo: 'lido', bytes };
    } catch (erro) {
      const codigo = abortSignal.aborted ? 'armazenamento_sem_resposta' : 'armazenamento_indisponivel';
      const duracaoMs = Math.round(performance.now() - inicio);
      const falha = { ...andamento, ...diagnosticoDaFalha(erro), codigo, duracaoMs };
      this.logger.warn({ operacao: 'ler', provedor: this.provedor, ...falha }, 'armazenamento: falha');
      throw new ErroIndisponivel(codigo);
    }
  }

  async remover(chave: string): Promise<void> {
    await del(chave, { token: this.token });
  }
}
