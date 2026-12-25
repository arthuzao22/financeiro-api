import type { StatusDoTitulo, TipoDoTitulo } from './titulo.maquina.js';

/** `dadosMudaram`: nome, documento ou dados bancários da pessoa, desde a primeira aprovação (D79 a, g). */
export interface TituloComCadastro {
  readonly tipo: TipoDoTitulo;
  readonly status: StatusDoTitulo;
  readonly dadosMudaram: boolean;
}

/**
 * D60 (g), D79: avisa quem vai pagar, sem bloquear. Só com o título aberto: não há o que pagar nos outros
 * estados, e o cancelado antes da 08f tem aprovação sem versão, que pareceria mudança.
 */
export function cadastroAlterado({ tipo, status, dadosMudaram }: TituloComCadastro): boolean {
  return tipo === 'pagar' && status === 'aberto' && dadosMudaram;
}

/** O aviso na resposta da baixa: vale também para o título que ela liquidou, visto na repetição da chave. */
export function cadastroAlteradoNaBaixa({ tipo, status, dadosMudaram }: TituloComCadastro): boolean {
  return tipo === 'pagar' && (status === 'aberto' || status === 'liquidado') && dadosMudaram;
}
