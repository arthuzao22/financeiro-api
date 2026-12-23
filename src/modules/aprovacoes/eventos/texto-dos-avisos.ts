import { cortarTexto, numaLinhaSo } from '../../../shared/texto/nome-no-texto.js';

/** O que a pessoa lê no painel: nunca valor, fornecedor, justificativa nem quem agiu. */
export interface TextoDoAviso {
  readonly titulo: string;
  readonly corpo: string;
}

const TAMANHO_MAXIMO_NOME = 80;

/** O nome da regra ou a descrição do título: limpo, com até 80 caracteres (grafemas), entre aspas. */
export function nomeNoAviso(nome: string): string {
  return `"${cortarTexto(numaLinhaSo(nome), TAMANHO_MAXIMO_NOME)}"`;
}
