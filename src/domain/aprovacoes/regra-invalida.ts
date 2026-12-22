import { ErroRegra } from '../../shared/errors/index.js';

/** Por que a regra de aprovação foi recusada (`detalhes.motivo`). */
export type MotivoDaRegraInvalida =
  | 'niveis_vazios'
  | 'ordem_nao_contigua'
  | 'minimo_invalido'
  | 'pessoas_e_papel_juntos'
  | 'nenhum_aprovador'
  | 'pessoa_repetida'
  | 'minimo_maior_que_pessoas'
  | 'valor_minimo_maior_que_maximo';

/** 422 `regra_de_aprovacao_invalida`. */
export function regraInvalida(motivo: MotivoDaRegraInvalida): ErroRegra {
  return new ErroRegra('regra_de_aprovacao_invalida', { motivo });
}
