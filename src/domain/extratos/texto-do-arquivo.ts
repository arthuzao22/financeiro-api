import { PoliticaDeArquivos } from '../arquivos/politica-de-arquivos.js';
import type { CodigoDeRecusa } from './leitor-de-extrato.js';

export type TextoDoArquivo =
  | { readonly tipo: 'texto'; readonly texto: string }
  | { readonly tipo: 'recusado'; readonly codigo: CodigoDeRecusa };

const recusado = (codigo: CodigoDeRecusa): TextoDoArquivo => ({ tipo: 'recusado', codigo });

/** Um caractere por byte. */
const BOMS = [
  { codificacao: 'utf-8', inicio: '\u00ef\u00bb\u00bf' },
  { codificacao: 'utf-16le', inicio: '\u00ff\u00fe' },
  { codificacao: 'utf-16be', inicio: '\u00fe\u00ff' },
] as const;
const MAIOR_BOM = 3;

/** PDF e ZIP (o xlsx é um ZIP). */
const OUTROS_FORMATOS = ['%PDF', 'PK\u0003\u0004'] as const;

const PRIMEIRO_DO_1252 = 0x80;
/**
 * Os bytes 0x80 a 0x9F no windows-1252; os demais são iguais ao Unicode. Tabela própria porque o
 * `TextDecoder` de algumas versões do Node lê `windows-1252` como latin1 e trocaria o travessão e o euro por
 * controles.
 */
const DO_1252 =
  '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f' +
  '\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';
const CODIGO_DO_BYTE: readonly number[] = Array.from(DO_1252, (letra) => letra.charCodeAt(0));

function decodificarEstrito(bytes: Uint8Array, codificacao: string): string | null {
  try {
    return new TextDecoder(codificacao, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function decodificar1252(bytes: Uint8Array): string {
  const codigos = Uint16Array.from(bytes, (byte) => CODIGO_DO_BYTE[byte - PRIMEIRO_DO_1252] ?? byte);
  return new TextDecoder('utf-16le').decode(codigos);
}

function decodificar(bytes: Uint8Array): string | null {
  const comeco = String.fromCharCode(...bytes.subarray(0, MAIOR_BOM));
  const bom = BOMS.find(({ inicio }) => comeco.startsWith(inicio));
  if (bom !== undefined) return decodificarEstrito(bytes, bom.codificacao);
  return decodificarEstrito(bytes, 'utf-8') ?? decodificar1252(bytes);
}

/**
 * Bytes para texto. A codificação sai dos bytes, nunca do cabeçalho do arquivo, que pode mentir: BOM, depois
 * UTF-8 estrito e, se falhar, windows-1252. Byte nulo fora do UTF-16 com BOM é arquivo binário: recusado.
 */
export function textoDoArquivo(bytes: Uint8Array): TextoDoArquivo {
  const { tamanhoMaximoBytes } = new PoliticaDeArquivos().regra('extrato');
  if (bytes.length > tamanhoMaximoBytes) return recusado('arquivo_grande_demais');
  const texto = decodificar(bytes);
  if (texto === null) return recusado('codificacao_nao_suportada');
  if (OUTROS_FORMATOS.some((inicio) => texto.startsWith(inicio))) return recusado('formato_nao_reconhecido');
  if (texto.includes('\0')) return recusado('codificacao_nao_suportada');
  return { tipo: 'texto', texto: texto.replaceAll('\r\n', '\n').replaceAll('\r', '\n') };
}
