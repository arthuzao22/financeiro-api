import type { FormatoDeData } from '../data-do-extrato.js';
import { RecusaDoArquivo } from '../recusa-do-arquivo.js';
import { valorDoCsv, type SeparadorDecimal } from '../valor-do-extrato.js';
import { formaDoValor, type LeitorDeValor, type ModoDoValor } from './valor-do-csv.js';

export const SEPARADORES_DO_CSV = [';', ',', '\t', '|'] as const;
export type SeparadorDoCsv = (typeof SEPARADORES_DO_CSV)[number];

/** Como ler o CSV de um banco. Tudo é dito aqui: o leitor não adivinha nada. */
export interface MapeamentoCsv {
  readonly separador: SeparadorDoCsv;
  readonly decimal: SeparadorDecimal;
  readonly formatoDaData: FormatoDeData;
  /** Linha do arquivo com os nomes das colunas, a partir de 1. */
  readonly linhaDoCabecalho: number;
  /** Nomes iguais aos do cabeçalho, fora os espaços em volta. */
  readonly colunaDaData: string;
  /** Uma ou mais, juntadas na ordem. */
  readonly colunasDaDescricao: readonly string[];
  readonly colunaDoDocumento: string | null;
  readonly valor: ModoDoValor;
}

const MARCA_DOS_CENTAVOS: Readonly<Record<SeparadorDecimal, string>> = { virgula: ',', ponto: '.' };

/**
 * Em CSV de vírgula, valor sem centavos é recusado: sem aspas, `-20,50` e `-1,234.56` viram duas células, e a
 * do valor ficaria só com `-20` ou `-1`.
 */
export function leitorDeValor({ separador, decimal }: MapeamentoCsv): LeitorDeValor {
  return (texto) => {
    const valor = valorDoCsv(texto, decimal);
    if (typeof valor === 'string') return valor;
    const semCentavos = !texto.includes(MARCA_DOS_CENTAVOS[decimal]);
    return separador === ',' && semCentavos ? 'valor_sem_centavos' : valor;
  };
}

/** Onde está cada coluna do mapeamento no arquivo. */
export class ColunasDoCsv {
  private constructor(
    private readonly indices: ReadonlyMap<string, number>,
    /** Até a última com nome: o cabeçalho pode terminar em separador. */
    private readonly comNome: number,
    /** As células do cabeçalho, com as vazias do fim. */
    private readonly quantidade: number,
  ) {}

  /** Coluna mapeada que falta ou aparece duas vezes no cabeçalho recusa o arquivo. */
  static doCabecalho(cabecalho: readonly string[], mapeamento: MapeamentoCsv): ColunasDoCsv {
    const { colunaDaData, colunasDaDescricao, colunaDoDocumento, valor } = mapeamento;
    const documento = colunaDoDocumento === null ? [] : [colunaDoDocumento];
    const mapeadas = [colunaDaData, ...colunasDaDescricao, ...documento, ...formaDoValor(valor).colunas];
    const indices = new Map<string, number>();
    for (const nome of mapeadas) {
      const indice = cabecalho.indexOf(nome.trim());
      if (indice === -1) throw new RecusaDoArquivo('coluna_ausente');
      if (cabecalho.lastIndexOf(nome.trim()) !== indice) throw new RecusaDoArquivo('coluna_repetida');
      indices.set(nome, indice);
    }
    const comNome = cabecalho.findLastIndex((nome) => nome !== '') + 1;
    return new ColunasDoCsv(indices, comNome, cabecalho.length);
  }

  /** Célula que a linha não tem é vazia. */
  celula(celulas: readonly string[], coluna: string): string {
    return celulas[this.indices.get(coluna) ?? -1] ?? '';
  }

  /**
   * A linha que tem data precisa ter exatamente as células do cabeçalho, com a vazia do separador final se
   * ele a tiver. Fora disso, um separador a mais ou a menos pode ter empurrado o valor da coluna vizinha.
   */
  deslocamento(celulas: readonly string[]): 'colunas_a_mais' | 'colunas_a_menos' | null {
    if (celulas.length < this.quantidade) return 'colunas_a_menos';
    const emColunaSemNome = celulas.slice(this.comNome).some((celula) => celula !== '');
    return celulas.length > this.quantidade || emColunaSemNome ? 'colunas_a_mais' : null;
  }
}
