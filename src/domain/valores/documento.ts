import { ErroValidacao } from '../../shared/errors/index.js';

export type TipoDocumento = 'cpf' | 'cnpj';

/** Regras de um tipo de documento: forma normalizada e cálculo dos dois dígitos verificadores. */
interface FormatoDocumento {
  readonly tipo: TipoDocumento;
  readonly padrao: RegExp;
  readonly tamanhoBase: number;
  /** Os pesos começam em 2 (da direita) e sobem até `2 + ciclo - 1`, depois recomeçam. */
  readonly ciclo: number;
  /** Máscara de exibição: só o miolo aparece (`replace(mascara, substituto)`). */
  readonly mascara: RegExp;
  readonly substituto: string;
}

const CICLO_CPF = 10;
const CICLO_CNPJ = 8;
const TAMANHO_BASE_CPF = 9;
const TAMANHO_BASE_CNPJ = 12;
const PESO_INICIAL = 2;
const MODULO = 11;
const RESTO_LIMITE = 2;
/** Valor de cada caractere no CNPJ alfanumérico: código ASCII − 48 ('0' = 0, 'A' = 17). */
const CODIGO_DO_ZERO = 48;

const FORMATOS: readonly FormatoDocumento[] = [
  {
    tipo: 'cpf',
    padrao: /^\d{11}$/,
    tamanhoBase: TAMANHO_BASE_CPF,
    ciclo: CICLO_CPF,
    mascara: /^.{3}(.{3})(.{3}).{2}$/,
    substituto: '***.$1.$2-**',
  },
  {
    tipo: 'cnpj',
    padrao: /^[A-Z0-9]{12}\d{2}$/,
    tamanhoBase: TAMANHO_BASE_CNPJ,
    ciclo: CICLO_CNPJ,
    mascara: /^.{2}(.{3})(.{3})(.{4}).{2}$/,
    substituto: '**.$1.$2/$3-**',
  },
];

/** Separadores que a normalização remove; qualquer outro caractere estranho recusa. */
const SEPARADORES = /[./\- ]/g;
const TODOS_IGUAIS = /^(.)\1+$/;
/** Depois de tirar os separadores só sobram letras ASCII e dígitos (evita 'ß' → 'SS' no toUpperCase). */
const SO_ASCII_ALFANUMERICO = /^[A-Za-z0-9]+$/;

function digitoVerificador(base: string, ciclo: number): string {
  const ultimo = base.length - 1;
  const valores = Array.from({ length: base.length }, (_, i) => base.charCodeAt(ultimo - i) - CODIGO_DO_ZERO);
  const soma = valores.reduce((total, valor, indice) => total + valor * (PESO_INICIAL + (indice % ciclo)), 0);
  const resto = soma % MODULO;
  return String(resto < RESTO_LIMITE ? 0 : MODULO - resto);
}

function confere(valor: string, formato: FormatoDocumento): boolean {
  if (!formato.padrao.test(valor) || TODOS_IGUAIS.test(valor)) return false;
  const base = valor.slice(0, formato.tamanhoBase);
  const primeiro = digitoVerificador(base, formato.ciclo);
  const segundo = digitoVerificador(`${base}${primeiro}`, formato.ciclo);
  return valor.slice(formato.tamanhoBase) === `${primeiro}${segundo}`;
}

/**
 * CPF ou CNPJ (inclusive o CNPJ alfanumérico) com dígitos verificadores válidos. Imutável.
 * Normalização estrita: só remove `.`, `/`, `-` e espaço e passa letras para maiúscula.
 * O valor guardado é o normalizado ("52998224725", "12ABC34501DE35").
 *
 * LGPD: `toString()` e `toJSON()` devolvem o documento MASCARADO ("***.982.247-**",
 * "**.222.333/0001-**"), para não vazar em log, interpolação ou `JSON.stringify` (o redact do pino
 * é por nome de chave e não pega um Documento dentro de outro campo). O valor em claro só sai por
 * `.valor`, que o mapper usa explicitamente.
 */
export class Documento {
  private constructor(
    readonly tipo: TipoDocumento,
    readonly valor: string,
    private readonly mascarado: string,
  ) {}

  static criar(entrada: string): Documento {
    const valor = Documento.normalizar(entrada);
    const formato = FORMATOS.find((candidato) => confere(valor, candidato));
    if (formato === undefined) throw new ErroValidacao('documento_invalido');
    return new Documento(formato.tipo, valor, valor.replace(formato.mascara, formato.substituto));
  }

  static ehValido(entrada: string): boolean {
    const valor = Documento.normalizar(entrada);
    return FORMATOS.some((formato) => confere(valor, formato));
  }

  /** Devolve '' (que nenhum formato aceita) quando sobra caractere fora de [A-Za-z0-9]. */
  private static normalizar(entrada: string): string {
    const semSeparadores = entrada.replace(SEPARADORES, '');
    return SO_ASCII_ALFANUMERICO.test(semSeparadores) ? semSeparadores.toUpperCase() : '';
  }

  igual(outro: Documento): boolean {
    return this.valor === outro.valor;
  }

  toJSON(): string {
    return this.mascarado;
  }

  toString(): string {
    return this.mascarado;
  }
}
