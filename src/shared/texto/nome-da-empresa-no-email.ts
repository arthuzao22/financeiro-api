import { cortarTexto, numaLinhaSo } from './nome-no-texto.js';

/** Teto do nome da empresa no assunto e no texto do e-mail. */
const TAMANHO_MAXIMO_NOME_NO_EMAIL = 80;
const EMPRESA_SEM_NOME = 'Uma empresa';
/** Ponto (comum, largo ou ideográfico) entre letras ou dígitos: o "." de `exemplo.com`. */
const PONTO_DE_DOMINIO = /(?<=[\p{L}\p{N}])[.．。｡](?=[\p{L}\p{N}])/gu;
/** U+2024 (one dot leader): parece um ponto, mas nenhum cliente de e-mail o lê como domínio. */
const PONTO_NEUTRO = '\u2024';
/** Barras viram U+2215 (division slash): `https://x/y` deixa de ser link. */
const BARRAS = /[/\\]/g;
const BARRA_NEUTRA = '\u2215';

/**
 * Nome da empresa como entra no e-mail (pendência S1.4 (c), D32): sem quebra de linha nem
 * caractere invisível (o assunto é cabeçalho), espaços colapsados, trecho com cara de domínio ou
 * URL neutralizado (ponto entre letras vira U+2024, barra vira U+2215) e no máximo 80
 * grafemas, entre aspas duplas. O e-mail é texto puro: não há HTML a escapar.
 */
export function nomeDaEmpresaNoEmail(nome: string): string {
  const limpo = numaLinhaSo(nome).replace(PONTO_DE_DOMINIO, PONTO_NEUTRO).replace(BARRAS, BARRA_NEUTRA);
  return limpo === '' ? EMPRESA_SEM_NOME : `"${cortarTexto(limpo, TAMANHO_MAXIMO_NOME_NO_EMAIL)}"`;
}
