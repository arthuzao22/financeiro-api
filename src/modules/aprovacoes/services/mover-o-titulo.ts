import { maquinaDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { Autoria, DecisaoAceita } from './decisao-aceita.js';
import type { EfeitoDaDecisao } from './efeito-da-decisao.js';

/** Aprovação do título: aprovado, abre; rejeitado, fica rejeitado. */
export class MoverOTitulo implements EfeitoDaDecisao {
  constructor(
    private readonly executor: ExecutorDeTransicao,
    private readonly agora: () => Date,
  ) {}

  /** `aprovado_em` é do relógio do servidor. Título em aprovação nunca tem baixa. */
  async aplicar(tx: Tx, { ator, origem }: Autoria, { situacao, passo }: DecisaoAceita): Promise<void> {
    const { id, versao } = situacao.titulo;
    await this.executor.executar(tx, {
      maquina: maquinaDoTitulo,
      alvo: { tabela: 'titulos', id },
      versao,
      acao: passo.decisao,
      contexto: { temBaixas: false },
      ator,
      origem: 'sistema',
      requisicao: origem,
      ...(passo.justificativa === null ? {} : { justificativa: passo.justificativa }),
      ...(passo.decisao === 'aprovar' ? { campos: { aprovado_em: this.agora() } } : {}),
    });
  }
}
