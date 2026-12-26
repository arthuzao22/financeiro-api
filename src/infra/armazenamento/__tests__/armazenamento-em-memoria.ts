import { ErroIndisponivel } from '../../../shared/errors/index.js';
import type {
  ArmazenamentoDeArquivos,
  ArquivoArmazenado,
  LeituraDoArquivo,
  PedidoDeEnvio,
  UrlDeEnvio,
  UrlTemporaria,
} from '../armazenamento-de-arquivos.js';

/** Com o conteúdo, o tamanho é o dele; só com o tamanho, o arquivo pode ser consultado, mas não lido. */
export type EnvioSimulado = ArquivoArmazenado | { readonly mime: string; readonly conteudo: Uint8Array };

/** Para os testes: o "envio" é simulado com `simularEnvio`, como se o cliente tivesse feito o PUT. */
export class ArmazenamentoEmMemoria implements ArmazenamentoDeArquivos {
  readonly provedor = 'memoria';
  readonly pedidos: PedidoDeEnvio[] = [];
  private readonly arquivos = new Map<string, ArquivoArmazenado>();
  private readonly conteudos = new Map<string, Uint8Array>();
  private foraDoAr = false;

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

  simularEnvio(chave: string, arquivo: EnvioSimulado): void {
    this.conteudos.delete(chave);
    if (!('conteudo' in arquivo)) {
      this.arquivos.set(chave, arquivo);
      return;
    }
    const { mime, conteudo } = arquivo;
    this.arquivos.set(chave, { mime, tamanhoBytes: conteudo.length });
    this.conteudos.set(chave, conteudo);
  }

  /** Daqui em diante, `ler` falha como o storage de verdade fora do ar. */
  simularQueda(): void {
    this.foraDoAr = true;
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

  async ler(chave: string, maximoBytes: number): Promise<LeituraDoArquivo> {
    if (this.foraDoAr) return Promise.reject(new ErroIndisponivel('armazenamento_indisponivel'));
    if (!this.arquivos.has(chave)) return Promise.resolve({ tipo: 'ausente' });
    const bytes = this.conteudos.get(chave);
    if (bytes === undefined) {
      return Promise.reject(new Error('Dublê: simularEnvio sem conteudo, nada a ler.'));
    }
    return Promise.resolve(bytes.length > maximoBytes ? { tipo: 'grande_demais' } : { tipo: 'lido', bytes });
  }

  async remover(chave: string): Promise<void> {
    this.arquivos.delete(chave);
    this.conteudos.delete(chave);
    return Promise.resolve();
  }
}
