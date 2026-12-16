import { CAMPO_DE_DEDUPLICACAO } from '../eventos/eventos-de-notificacoes.js';
import type { NotificacaoGravada } from '../repositories/notificacoes.repository.js';

/** A notificação como o próprio destinatário a vê. */
export interface NotificacaoDto {
  readonly id: string;
  readonly tipo: string;
  readonly titulo: string;
  readonly corpo: string | null;
  readonly dados: Readonly<Record<string, string>>;
  /** null: sem empresa (ex.: aviso à plataforma). */
  readonly organizacaoId: string | null;
  readonly criadaEm: string;
  readonly lidaEm: string | null;
}

export class NotificacaoMapper {
  paraDto(notificacao: NotificacaoGravada): NotificacaoDto {
    return {
      id: notificacao.id,
      tipo: notificacao.tipo,
      titulo: notificacao.titulo,
      corpo: notificacao.corpo,
      dados: this.dadosVisiveis(notificacao.dados),
      organizacaoId: notificacao.organizacaoId,
      criadaEm: notificacao.criadaEm.toISOString(),
      lidaEm: notificacao.lidaEm?.toISOString() ?? null,
    };
  }

  /** Sem a chave de deduplicação (é do sistema, não do aviso). */
  private dadosVisiveis(dados: Readonly<Record<string, string>>): Record<string, string> {
    return Object.fromEntries(Object.entries(dados).filter(([campo]) => campo !== CAMPO_DE_DEDUPLICACAO));
  }
}
