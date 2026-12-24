import type { AssuntoDaSolicitacao } from '../../../domain/aprovacoes/assunto-da-solicitacao.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { Autoria, DecisaoAceita } from './decisao-aceita.js';

/** O que a decisão que encerra a solicitação muda fora dela, na mesma transação. */
export interface EfeitoDaDecisao {
  aplicar(tx: Tx, autoria: Autoria, aceita: DecisaoAceita): Promise<void>;
}

export type EfeitosDaDecisao = Readonly<Record<AssuntoDaSolicitacao, EfeitoDaDecisao>>;
