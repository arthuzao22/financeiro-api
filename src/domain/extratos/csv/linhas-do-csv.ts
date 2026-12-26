import type { CodigoDeErroDeLinha } from '../leitor-de-extrato.js';
import { MAXIMO_DE_COLUNAS, MAXIMO_POR_CAMPO } from '../limites-da-leitura.js';
import { RecusaDoArquivo } from '../recusa-do-arquivo.js';

export interface LinhaDoCsv {
  /** Linha do arquivo em que o registro começa, a partir de 1. */
  readonly linha: number;
  /** Ordem do registro entre os que têm algum conteúdo, a partir de 1. */
  readonly posicao: number;
  /** Sem espaços em volta. */
  readonly celulas: readonly string[];
}

const ASPAS = '"';

/**
 * Registros de um CSV (RFC 4180): entre aspas valem o separador, a quebra de linha e a aspa dobrada. Aspa no
 * meio de um campo que não começa com ela é texto. Uma passada só: aspa que não fecha, linha gigante e
 * excesso de colunas param a leitura ali mesmo.
 */
export class LinhasDoCsv {
  private indice = 0;
  private linha = 1;
  private posicao = 0;

  constructor(
    private readonly texto: string,
    private readonly separador: string,
  ) {}

  /** Só os registros com algum conteúdo; linha em branco é pulada. */
  *ler(): Generator<LinhaDoCsv> {
    while (this.indice < this.texto.length) {
      const inicio = this.linha;
      this.posicao += 1;
      const celulas = this.lerRegistro();
      if (celulas.some((celula) => celula !== '')) yield { linha: inicio, posicao: this.posicao, celulas };
      else this.posicao -= 1;
    }
  }

  private lerRegistro(): readonly string[] {
    const celulas = [this.lerCelula()];
    while (this.texto[this.indice] === this.separador) {
      this.indice += 1;
      if (celulas.length === MAXIMO_DE_COLUNAS) this.recusar('colunas_demais');
      celulas.push(this.lerCelula());
    }
    this.indice += 1;
    this.linha += 1;
    return celulas;
  }

  private lerCelula(): string {
    const inicio = this.indice;
    if (this.texto[inicio] === ASPAS) return this.lerEntreAspas();
    while (!this.terminaCelula()) {
      this.indice += 1;
      if (this.indice - inicio > MAXIMO_POR_CAMPO) this.recusar('campo_longo_demais');
    }
    return this.texto.slice(inicio, this.indice).trim();
  }

  private lerEntreAspas(): string {
    const inicio = this.indice + 1;
    let fim = this.texto.indexOf(ASPAS, inicio);
    while (fim !== -1 && this.texto[fim + 1] === ASPAS) {
      fim = this.texto.indexOf(ASPAS, fim + ASPAS.length + 1);
    }
    if (fim === -1) return this.recusar('aspas_invalidas');
    if (fim - inicio > MAXIMO_POR_CAMPO) return this.recusar('campo_longo_demais');
    const conteudo = this.texto.slice(inicio, fim);
    this.indice = fim + 1;
    if (!this.terminaCelula()) return this.recusar('aspas_invalidas');
    this.linha += conteudo.split('\n').length - 1;
    return conteudo.replaceAll('""', ASPAS).trim();
  }

  private terminaCelula(): boolean {
    const letra = this.texto[this.indice];
    return letra === undefined || letra === '\n' || letra === this.separador;
  }

  private recusar(codigo: CodigoDeErroDeLinha): never {
    throw RecusaDoArquivo.daLinha({ linha: this.linha, posicao: this.posicao }, codigo);
  }
}
