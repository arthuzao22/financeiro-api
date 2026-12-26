import { RecusaDoArquivo } from '../recusa-do-arquivo.js';
import { CAMPOS_POR_BLOCO } from './bloco-do-ofx.js';
import type { MarcaDoOfx } from './marcas-do-ofx.js';

/** Elementos do padrão que aparecem junto dos que o leitor usa; o leitor os pula. */
const PULADOS = [
  ...['ACCTKEY', 'ADDR1', 'ADDR2', 'ADDR3', 'AVAILBAL', 'BALLIST', 'BANKACCTTO', 'BANKTRANLIST'],
  ...['BANKTRANLISTP', 'CCACCTTO', 'CITY', 'COUNTRY', 'CURRATE', 'DTAVAIL', 'DTEND', 'DTSTART', 'DTUSER'],
  ...['EXTDNAME', 'IMAGEDATA', 'INV401KSOURCE', 'MESSAGE', 'MKTGINFO', 'ORIGCURRENCY', 'PAYEE', 'PAYEEID'],
  ...['PHONE', 'POSTALCODE', 'SIC', 'SRVRTID', 'STATE'],
];
const DO_PADRAO: ReadonlySet<string> = new Set([
  ...PULADOS,
  ...Object.keys(CAMPOS_POR_BLOCO),
  ...Object.values(CAMPOS_POR_BLOCO).flat(),
]);

/** Do padrão ou próprio do banco com prefixo (`INTU.BID`). */
const ehElemento = (nome: string): boolean => DO_PADRAO.has(nome) || nome.includes('.');

/**
 * Recusa o texto que não é de campo nenhum: o de depois de uma marca que fecha ou de uma instrução, e o de
 * uma marca que interrompe um campo na mesma linha sem ser elemento do OFX (`PIX <JOAO> NF 55`,
 * `-1<BR>000.00`). Pulado calado, ele levaria parte do valor ou da descrição.
 */
export class ConferenteDeTextoSolto {
  /** O último campo usado não fechou nem mudou de linha: o que vier pode ser continuação dele. */
  private campoAberto = false;

  /** `ehCampo`: a marca abre um campo que o leitor usa. Só se chama dentro de um bloco aberto. */
  conferir(marca: MarcaDoOfx, ehCampo: boolean): void {
    const sobra = marca.tipo !== 'abre' && marca.texto !== '';
    if (!marca.exata || sobra || this.interrompe(marca)) throw new RecusaDoArquivo('arquivo_malformado');
    if (marca.tipo === 'instrucao') return;
    this.campoAberto = marca.tipo === 'abre' && ehCampo && !marca.terminaALinha;
  }

  private interrompe({ tipo, nome }: MarcaDoOfx): boolean {
    const ehInicio = tipo === 'abre' || tipo === 'vazia';
    return this.campoAberto && ehInicio && !ehElemento(nome);
  }
}
