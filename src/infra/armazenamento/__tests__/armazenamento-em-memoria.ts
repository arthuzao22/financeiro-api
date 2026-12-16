import type {
  ArmazenamentoDeArquivos,
  ArquivoArmazenado,
  PedidoDeEnvio,
  UrlDeEnvio,
  UrlTemporaria,
} from '../armazenamento-de-arquivos.js';

/** Para os testes: o "envio" é simulado com `simularEnvio`, como se o cliente tivesse feito o PUT. */
export class ArmazenamentoEmMemoria implements ArmazenamentoDeArquivos {
  readonly provedor = 'memoria';
  readonly pedidos: PedidoDeEnvio[] = [];
  private readonly arquivos = new Map<string, ArquivoArmazenado>();

  async urlDeEnvio(pedido: PedidoDeEnvio): Promise<UrlDeEnvio> {
    this.pedidos.push(pedido);
    const expiraEm = new Date(Date.now() + pedido.validadeMs);
    return Promise.resolve({
      url: `https://storage.teste/${pedido.chave}`,
      metodo: 'PUT',
      cabecalhos: { 'content-type': pedido.mime },
      expiraEm,
    });
  }

  simularEnvio(chave: string, arquivo: ArquivoArmazenado): void {
    this.arquivos.set(chave, arquivo);
  }

  existe(chave: string): boolean {
    return this.arquivos.has(chave);
  }

  async consultar(chave: string): Promise<ArquivoArmazenado | null> {
    return Promise.resolve(this.arquivos.get(chave) ?? null);
  }

  async urlDeLeitura(chave: string, validadeMs: number): Promise<UrlTemporaria> {
    return Promise.resolve({
      url: `https://storage.teste/${chave}?leitura`,
      expiraEm: new Date(Date.now() + validadeMs),
    });
  }

  async remover(chave: string): Promise<void> {
    this.arquivos.delete(chave);
    return Promise.resolve();
  }
}
