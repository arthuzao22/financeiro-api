import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

/** Pedidos de um tipo de aviso para um destinatário desde o início da janela do teto. */
export interface ConsultaDeAvisos {
  /** Tipo do evento no outbox (ex.: `cadastro.conta_existente`). */
  readonly tipo: string;
  readonly desde: Date;
}

const LinhaDeContagem = z.object({ quantos: z.number().int() });

function quantosDa(linhas: readonly unknown[]): number {
  return linhas.length === 0 ? 0 : LinhaDeContagem.parse(linhas[0]).quantos;
}

/**
 * Contagem dos avisos do autocadastro (S2.5) para o teto por destinatário. Não há tabela de envios:
 * conta os eventos do outbox (que ficam 30 dias depois de processados), só em `banco.comSistema`
 * (o RLS esconde o outbox do resto). Conta pedidos, não e-mails entregues.
 */
export class AvisosDeCadastroRepository {
  /** `cadastro.conta_existente`: o agregado é o usuário. */
  async contarParaUsuario(
    tx: Tx,
    consulta: ConsultaDeAvisos & { readonly usuarioId: string },
  ): Promise<number> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT count(*)::int AS quantos FROM eventos_outbox
       WHERE tipo = ${consulta.tipo} AND agregado_id = ${consulta.usuarioId}::uuid
         AND criado_em >= ${consulta.desde}::timestamptz`;
    return quantosDa(linhas);
  }

  /** `cadastro.documento_existente`: o destinatário só está no payload (e-mail sem conta). */
  async contarParaEndereco(tx: Tx, consulta: ConsultaDeAvisos & { readonly email: string }): Promise<number> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT count(*)::int AS quantos FROM eventos_outbox
       WHERE tipo = ${consulta.tipo} AND lower(payload->>'email') = lower(${consulta.email})
         AND criado_em >= ${consulta.desde}::timestamptz`;
    return quantosDa(linhas);
  }
}
