import { geraAgora, type RecorrenciaAGerar } from '../../../domain/recorrencias/geracao-do-titulo.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { PublicadorDeEventos } from '../../../infra/transicoes/portas.js';
import { AGREGADO_DA_RECORRENCIA, EVENTO_A_GERAR } from '../eventos/eventos-da-recorrencia.js';
import type { VisaoNaEmpresa } from './visao-de-recorrencias.js';

/**
 * Depois de gravar a recorrência, pede a geração na mesma transação se a próxima data já está no prazo (D117 i,
 * D120 a): o título não espera o job do dia seguinte, e a resposta não espera o título. Fora do prazo, com
 * bloqueio ou sem estar ativa, não faz nada.
 */
export class PedidoDeGeracao {
  constructor(private readonly outbox: Pick<PublicadorDeEventos<Tx>, 'publicar'>) {}

  async pedir(
    tx: Tx,
    recorrencia: RecorrenciaAGerar & { readonly id: string },
    { ator, hoje }: VisaoNaEmpresa,
  ): Promise<void> {
    if (!geraAgora(recorrencia, hoje)) return;
    await this.outbox.publicar(tx, {
      organizacaoId: ator.organizacaoId,
      tipo: EVENTO_A_GERAR,
      agregadoTipo: AGREGADO_DA_RECORRENCIA,
      agregadoId: recorrencia.id,
      payload: {},
    });
  }
}
