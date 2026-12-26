import { ErroRegra } from '../../../shared/errors/index.js';
import type { TituloParaBaixa } from '../../titulos/services/titulo-sob-baixa.service.js';

const quantos = (valores: readonly string[]): number => new Set(valores).size;

/**
 * Uma movimentação é um dinheiro só, que sai ou entra, com uma pessoa (D82 a): pagar não se compensa com
 * receber. Dê os títulos travados: a pessoa deles fica na movimentação (D87). Com um só, passa sempre.
 */
export function exigirMesmaPessoaETipo(
  travados: readonly Pick<TituloParaBaixa, 'tipo' | 'pessoaId'>[],
): void {
  if (quantos(travados.map(({ tipo }) => tipo)) > 1) throw new ErroRegra('baixa_multipla_tipos_diferentes');
  if (quantos(travados.map(({ pessoaId }) => pessoaId)) > 1) {
    throw new ErroRegra('baixa_multipla_pessoas_diferentes');
  }
}
