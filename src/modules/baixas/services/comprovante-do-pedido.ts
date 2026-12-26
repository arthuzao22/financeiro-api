import type { Tx } from '../../../infra/db/banco.js';
import type { ComprovanteDaBaixaService } from '../../titulos/services/comprovante-da-baixa.service.js';
import type { PedidoDeBaixas } from './pedido-de-baixas.js';

interface ArquivoNoTitulo {
  readonly chave: { readonly organizacaoId: string; readonly id: string };
  readonly arquivoId: string;
}

/** O arquivo em cada título do pedido (D82 h); sem arquivo, nenhum. */
function arquivosDo({ ator, titulos, comprovanteArquivoId }: PedidoDeBaixas): ArquivoNoTitulo[] {
  if (comprovanteArquivoId === undefined) return [];
  const { organizacaoId } = ator;
  return titulos.map(({ tituloId: id }) => ({
    chave: { organizacaoId, id },
    arquivoId: comprovanteArquivoId,
  }));
}

/** O comprovante enviado com a baixa: um arquivo, um anexo por título, e nada a fazer sem ele. */
export class ComprovanteDoPedido {
  constructor(
    private readonly comprovantes: Pick<ComprovanteDaBaixaService, 'conferir' | 'gravar' | 'jaLigado'>,
  ) {}

  /** Antes de lançar: inválido num título recusa a baixa inteira (D78 a). */
  async conferir(tx: Tx, pedido: PedidoDeBaixas): Promise<void> {
    for (const arquivo of arquivosDo(pedido)) await this.comprovantes.conferir(tx, arquivo);
  }

  async gravar(tx: Tx, pedido: PedidoDeBaixas, movimentacaoId: string): Promise<void> {
    const { ator, origem } = pedido;
    for (const arquivo of arquivosDo(pedido)) {
      await this.comprovantes.gravar(tx, { ator, origem, movimentacaoId, ...arquivo });
    }
  }

  /**
   * Na repetição, o arquivo já foi ligado à movimentação em todos os títulos. Sem arquivo no pedido não
   * compara: o comprovante pode ter sido anexado depois.
   */
  async mesmoDaBaixa(tx: Tx, pedido: PedidoDeBaixas, movimentacaoId: string): Promise<boolean> {
    for (const arquivo of arquivosDo(pedido)) {
      if (!(await this.comprovantes.jaLigado(tx, { movimentacaoId, ...arquivo }))) return false;
    }
    return true;
  }
}
