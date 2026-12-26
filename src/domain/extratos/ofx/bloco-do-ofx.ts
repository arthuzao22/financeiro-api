export interface CampoDoOfx {
  readonly texto: string;
  readonly linha: number;
}

/** Os blocos que o leitor usa e os campos de cada um. O resto do arquivo é pulado. */
export const CAMPOS_POR_BLOCO = {
  OFX: [],
  STATUS: ['CODE', 'SEVERITY'],
  CCSTMTRS: [],
  STMTRS: ['CURDEF'],
  BANKACCTFROM: ['BANKID', 'BRANCHID', 'ACCTID', 'ACCTTYPE'],
  STMTTRN: [
    'TRNTYPE',
    'DTPOSTED',
    'TRNAMT',
    'FITID',
    'CORRECTFITID',
    'CORRECTACTION',
    'CHECKNUM',
    'REFNUM',
    'NAME',
    'MEMO',
  ],
  /** Lançamento pendente: só se conta. */
  STMTTRNP: [],
  CURRENCY: ['CURSYM'],
  LEDGERBAL: ['BALAMT', 'DTASOF'],
} as const;

export type NomeDoBloco = keyof typeof CAMPOS_POR_BLOCO;

export class BlocoDoOfx {
  readonly filhos: BlocoDoOfx[] = [];
  private readonly campos = new Map<string, CampoDoOfx>();
  private readonly repetidos = new Set<string>();
  private readonly divergentes = new Set<string>();

  constructor(
    readonly nome: NomeDoBloco,
    readonly linha: number,
  ) {}

  usa(nome: string): boolean {
    const usados: readonly string[] = CAMPOS_POR_BLOCO[this.nome];
    return usados.includes(nome);
  }

  /** `MEMO` repetido é juntado; nos outros vale o primeiro preenchido, e a repetição fica anotada. */
  guardar(nome: string, campo: CampoDoOfx): void {
    const anterior = this.campos.get(nome);
    if (anterior === undefined) {
      this.campos.set(nome, campo);
    } else if (nome === 'MEMO') {
      this.campos.set(nome, { ...anterior, texto: `${anterior.texto}\n${campo.texto}` });
    } else {
      this.repetidos.add(nome);
      if (anterior.texto !== campo.texto) this.divergentes.add(nome);
      if (anterior.texto === '') this.campos.set(nome, campo);
    }
  }

  /** Campo ausente: texto vazio, na linha do bloco. */
  campo(nome: string): CampoDoOfx {
    return this.campos.get(nome) ?? { texto: '', linha: this.linha };
  }

  repetiu(nome: string): boolean {
    return this.repetidos.has(nome);
  }

  /** Repetido com conteúdo diferente. */
  divergiu(nome: string): boolean {
    return this.divergentes.has(nome);
  }

  filhosDoTipo(nome: NomeDoBloco): readonly BlocoDoOfx[] {
    return this.filhos.filter((filho) => filho.nome === nome);
  }
}
