/**
 * Porta do armazenamento de arquivos (copiada do ZGo; S2.7, D40). O resto da API só conhece esta
 * interface: trocar de provedor (Vercel Blob hoje; S3 ou R2 depois) é escrever outro adaptador e
 * mudar a montagem em `composicao/arquivos.ts`. O painel não muda: recebe a URL, o método e os
 * cabeçalhos exatos do envio.
 */
export interface ArmazenamentoDeArquivos {
  /** Nome do provedor, para log e diagnóstico (ex.: 'vercel_blob'). */
  readonly provedor: string;
  /** URL de envio direto do cliente ao storage, já limitada ao tipo e ao tamanho. */
  urlDeEnvio(pedido: PedidoDeEnvio): Promise<UrlDeEnvio>;
  /** O que foi gravado na chave (mime sem parâmetros, em minúsculas), ou null sem envio. */
  consultar(chave: string): Promise<ArquivoArmazenado | null>;
  /** URL de leitura temporária (o bucket é privado). */
  urlDeLeitura(chave: string, validadeMs: number): Promise<UrlTemporaria>;
  /**
   * O conteúdo, baixado pelo servidor. Para no meio ao passar de `maximoBytes`, sem confiar no tamanho que o
   * storage declara. Falha de rede ou demora: `ErroIndisponivel`, sem a chave nem a URL.
   */
  ler(chave: string, maximoBytes: number): Promise<LeituraDoArquivo>;
  remover(chave: string): Promise<void>;
}

export interface PedidoDeEnvio {
  readonly chave: string;
  readonly mime: string;
  readonly tamanhoMaximoBytes: number;
  readonly validadeMs: number;
}

export interface UrlTemporaria {
  readonly url: string;
  readonly expiraEm: Date;
}

export interface UrlDeEnvio extends UrlTemporaria {
  readonly metodo: 'PUT';
  /** O cliente manda exatamente estes cabeçalhos, com o arquivo no corpo. */
  readonly cabecalhos: Readonly<Record<string, string>>;
}

export interface ArquivoArmazenado {
  readonly tamanhoBytes: number;
  readonly mime: string;
}

export type LeituraDoArquivo =
  | { readonly tipo: 'lido'; readonly bytes: Uint8Array }
  | { readonly tipo: 'ausente' }
  | { readonly tipo: 'grande_demais' };
