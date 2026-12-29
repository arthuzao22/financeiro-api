import type {
  ArquivoRecusado,
  ContextoDaLeitura,
  LeitorDeExtrato,
  ResultadoDaLeitura,
} from '../../../domain/extratos/leitor-de-extrato.js';
import { textoDoArquivo, type TextoDoArquivo } from '../../../domain/extratos/texto-do-arquivo.js';
import type { AtorNoBanco } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { ArquivosService } from '../../arquivos/services/arquivos.service.js';
import type { FormatoDoExtrato, ImportacaoALer } from '../repositories/importacoes.repository.js';

/** Recebe a importação porque o leitor do CSV depende do mapeamento gravado nela. `null` se ele não serve. */
export type FabricaDeLeitor = (importacao: ImportacaoALer) => LeitorDeExtrato | null;
export type LeitoresPorFormato = Readonly<Record<FormatoDoExtrato, FabricaDeLeitor>>;

/** Recusado pela leitura ou, antes dela, pelo `ArquivosService` (o código é o do erro 422). */
export type FalhaDaLeitura = Pick<ArquivoRecusado, 'tipo' | 'erros'> & { readonly codigo: string };

/** O arquivo já baixado. Pode ser lido de novo, se a conta mudar antes de gravar. */
export interface ArquivoBaixado {
  ler(contexto: ContextoDaLeitura): ResultadoDaLeitura | FalhaDaLeitura;
}

const recusado = (codigo: string): FalhaDaLeitura => ({ tipo: 'recusado', codigo, erros: [] });

/** Do arquivo enviado aos lançamentos. */
export class LeituraDoArquivo {
  constructor(
    private readonly arquivos: Pick<ArquivosService, 'lerConteudo'>,
    private readonly leitores: LeitoresPorFormato,
  ) {}

  /**
   * Fora de transação: é rede. O que não adianta tentar de novo (422: não chegou, tamanho diferente) vira
   * recusa; storage fora do ar (503) sobe, e o job é refeito.
   */
  async baixar(noBanco: AtorNoBanco, importacao: ImportacaoALer): Promise<ArquivoBaixado> {
    const texto = await this.textoDe(noBanco, importacao.arquivoId);
    if (texto.tipo === 'recusado') return { ler: () => recusado(texto.codigo) };
    const leitor = this.leitores[importacao.formato](importacao);
    if (leitor === null) return { ler: () => recusado('mapeamento_invalido') };
    return { ler: (contexto) => leitor.ler(texto.texto, contexto) };
  }

  private async textoDe(
    noBanco: AtorNoBanco,
    id: string,
  ): Promise<TextoDoArquivo | { readonly tipo: 'recusado'; readonly codigo: string }> {
    try {
      return textoDoArquivo(await this.arquivos.lerConteudo({ noBanco, id, categoria: 'extrato' }));
    } catch (erro) {
      if (erro instanceof ErroRegra) return recusado(erro.codigo);
      throw erro;
    }
  }
}
