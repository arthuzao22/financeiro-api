import { cortarTexto, numaLinhaSo } from './nome-no-texto.js';

const TAMANHO_MAXIMO_NOME = 80;

/** Nome ou descrição que o usuário digitou, no aviso do painel: limpo, até 80 grafemas, entre aspas. */
export function nomeNoAviso(nome: string): string {
  return `"${cortarTexto(numaLinhaSo(nome), TAMANHO_MAXIMO_NOME)}"`;
}
