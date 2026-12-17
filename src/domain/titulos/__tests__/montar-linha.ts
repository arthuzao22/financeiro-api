/**
 * Construtores de linha digitável para teste, com DVs calculados aqui (oráculo independente de
 * `digitos-verificadores.ts`), seguindo o texto da D50 (d). Conferidos contra as linhas A–E do
 * parecer do finance-analyst.
 */

const algarismosDaDireita = (digitos: string): number[] =>
  Array.from({ length: digitos.length }, (_, i) => Number(digitos.charAt(digitos.length - 1 - i)));

export function dvModulo10(digitos: string): number {
  let soma = 0;
  algarismosDaDireita(digitos).forEach((algarismo, i) => {
    const produto = algarismo * (i % 2 === 0 ? 2 : 1);
    soma += produto > 9 ? produto - 9 : produto;
  });
  return (10 - (soma % 10)) % 10;
}

function restoModulo11(digitos: string): number {
  const pesos = [2, 3, 4, 5, 6, 7, 8, 9];
  const soma = algarismosDaDireita(digitos).reduce(
    (total, algarismo, i) => total + algarismo * (pesos[i % 8] ?? 0),
    0,
  );
  return soma % 11;
}

/** Bancário: 11 − resto; 0, 10 e 11 viram 1. */
export function dvModulo11Bancario(digitos: string): number {
  const dv = 11 - restoModulo11(digitos);
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
}

/** Arrecadação: resto 0 ou 1 → 0; senão 11 − resto. */
export function dvModulo11Arrecadacao(digitos: string): number {
  const resto = restoModulo11(digitos);
  return resto <= 1 ? 0 : 11 - resto;
}

export interface Bancario {
  readonly banco?: string;
  readonly moeda?: string;
  readonly fator?: string;
  /** Centavos, 10 dígitos. */
  readonly valor?: string;
  /** Campo livre, 25 dígitos. */
  readonly livre?: string;
}

/** Linha de 47 dígitos com todos os DVs corretos. */
export function linhaBancaria(campos: Bancario = {}): string {
  const { banco = '001', moeda = '9', fator = '1692', valor = '0000150000' } = campos;
  const livre = campos.livre ?? '1234567890123456789012345';
  const dvGeral = dvModulo11Bancario(`${banco}${moeda}${fator}${valor}${livre}`);
  const campo = (dados: string): string => `${dados}${String(dvModulo10(dados))}`;
  return [
    campo(`${banco}${moeda}${livre.slice(0, 5)}`),
    campo(livre.slice(5, 15)),
    campo(livre.slice(15, 25)),
    String(dvGeral),
    `${fator}${valor}`,
  ].join('');
}

export interface Arrecadacao {
  readonly produto?: string;
  readonly segmento?: string;
  readonly identificador?: string;
  /** 11 dígitos. */
  readonly valor?: string;
  /** 29 dígitos depois do valor. */
  readonly resto?: string;
  /** Força um DV geral (para testar a recusa); os DVs dos blocos são recalculados. */
  readonly dvGeral?: string;
}

const PADRAO_ARRECADACAO = {
  produto: '8',
  segmento: '2',
  identificador: '6',
  valor: '00000012345',
  resto: '00580000000000000000000012345',
};

/** Linha de 48 dígitos (4 blocos de 11 + DV) com todos os DVs corretos. */
export function linhaDeArrecadacao(campos: Arrecadacao = {}): string {
  const { produto, segmento, identificador, valor, resto } = { ...PADRAO_ARRECADACAO, ...campos };
  const calculo = identificador === '8' || identificador === '9' ? dvModulo11Arrecadacao : dvModulo10;
  const semDv = `${produto}${segmento}${identificador}${valor}${resto}`;
  const dvGeral = campos.dvGeral ?? String(calculo(semDv));
  const codigo = `${semDv.slice(0, 3)}${dvGeral}${semDv.slice(3)}`;
  return [0, 1, 2, 3]
    .map((i) => codigo.slice(i * 11, (i + 1) * 11))
    .map((bloco) => `${bloco}${String(calculo(bloco))}`)
    .join('');
}
/** Troca o dígito da posição por (d + 1) mód 10. */
export function trocarDigito(linha: string, posicao: number): string {
  const novo = String((Number(linha.charAt(posicao)) + 1) % 10);
  return `${linha.slice(0, posicao)}${novo}${linha.slice(posicao + 1)}`;
}
