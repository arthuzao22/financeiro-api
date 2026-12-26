import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { PublicadorDeEventos } from '../../../infra/transicoes/portas.js';
import {
  AGREGADO_DA_CONTA,
  EVENTO_CONTA_CRIADA,
  EVENTO_PRIMEIRA_TRANSFERENCIA,
  type PayloadDaConta,
} from '../eventos/eventos-da-conta.js';

/** Quem fez e em que conta. */
export interface AcaoNaConta {
  readonly ator: Ator;
  readonly contaId: string;
}

/**
 * Pede o aviso aos administradores (D88), na transação de quem chama: desfeita ela, o evento nunca existiu.
 * Quem recebe e o texto são do `AvisarSobreConta`, na entrega.
 */
export class AvisosDaContaService {
  constructor(private readonly outbox: Pick<PublicadorDeEventos<Tx>, 'publicar'>) {}

  async contaCriada(tx: Tx, acao: AcaoNaConta): Promise<void> {
    await this.publicar(tx, EVENTO_CONTA_CRIADA, acao);
  }

  /** Quem chama confere, com a conta travada, que é a primeira. */
  async primeiraTransferencia(tx: Tx, acao: AcaoNaConta): Promise<void> {
    await this.publicar(tx, EVENTO_PRIMEIRA_TRANSFERENCIA, acao);
  }

  private async publicar(tx: Tx, tipo: string, { ator, contaId }: AcaoNaConta): Promise<void> {
    const payload: PayloadDaConta = { autorId: ator.usuarioId };
    await this.outbox.publicar(tx, {
      organizacaoId: ator.organizacaoId,
      tipo,
      agregadoTipo: AGREGADO_DA_CONTA,
      agregadoId: contaId,
      payload,
    });
  }
}
