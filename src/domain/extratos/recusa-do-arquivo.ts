import type {
  CodigoDeRecusa,
  ErroDeLinha,
  ExtratoLido,
  LugarNoArquivo,
  ResultadoDaLeitura,
} from './leitor-de-extrato.js';

/** Interrompe a leitura. Não sai do domínio: `comRecusa` a troca pelo resultado `recusado`. */
export class RecusaDoArquivo extends Error {
  constructor(
    readonly codigo: CodigoDeRecusa,
    readonly erros: readonly ErroDeLinha[] = [],
  ) {
    super(`Extrato recusado: ${codigo}.`);
  }

  static daLinha(lugar: LugarNoArquivo, codigo: ErroDeLinha['codigo']): RecusaDoArquivo {
    return new RecusaDoArquivo('linhas_com_erro', [{ ...lugar, codigo }]);
  }
}

export function comRecusa(ler: () => ExtratoLido): ResultadoDaLeitura {
  try {
    return ler();
  } catch (erro) {
    if (!(erro instanceof RecusaDoArquivo)) throw erro;
    return { tipo: 'recusado', codigo: erro.codigo, erros: erro.erros };
  }
}
