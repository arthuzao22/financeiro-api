import type { Tx } from '../../../infra/db/banco.js';
import type { ConjuntoDeRegras } from '../../../shared/validators/conjunto-de-regras.js';
import {
  contextoDaCriacao,
  type ContextoDasReferencias,
  type ReferenciasDaCriacao,
} from '../regras/contexto-das-referencias.js';
import { contextoDaTroca, type TrocaDeReferencias } from './referencias-da-edicao.js';

export type { ReferenciasDaCriacao, TrocaDeReferencias };

/**
 * Pessoa, categorias, centros e conta de quem gera título (D117 c), com as regras e a ordem das travas da
 * criação do título (D52 e, f, j). Roda na transação de quem chama; recusas em 422.
 */
export class ConferenciaDeReferenciasService {
  constructor(private readonly regras: ConjuntoDeRegras<ContextoDasReferencias>) {}

  async conferir(tx: Tx, referencias: ReferenciasDaCriacao): Promise<void> {
    await this.regras.verificar(contextoDaCriacao(tx, referencias));
  }

  /** Na edição, só o que entra de novo (D54 h): a referência desativada já vinculada não trava. */
  async conferirTroca(tx: Tx, troca: TrocaDeReferencias): Promise<void> {
    await this.regras.verificar(contextoDaTroca(tx, troca));
  }
}
