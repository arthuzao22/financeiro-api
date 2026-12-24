import type { EfeitoDaDecisao } from './efeito-da-decisao.js';

/** Excesso de multa e juros: o título fica idêntico, inclusive a `versao`; o teto aprovado é a solicitação. */
export class SoASolicitacao implements EfeitoDaDecisao {
  async aplicar(): Promise<void> {
    return Promise.resolve();
  }
}
