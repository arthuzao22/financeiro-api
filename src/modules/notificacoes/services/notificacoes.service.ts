import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { NotificacoesRepository, NovaNotificacao } from '../repositories/notificacoes.repository.js';

/** O mesmo aviso para vários usuários, sem empresa (S2.5: admins da plataforma). */
export interface AvisoSemEmpresa {
  readonly usuarioIds: readonly string[];
  readonly tipo: string;
  readonly titulo: string;
  readonly corpo: string | null;
  readonly dados: Readonly<Record<string, string>>;
  /** Campo de `dados` que identifica o aviso: se já houver um do tipo com ele, não grava de novo. */
  readonly chave: string;
}

/**
 * Gravação de notificações pelo worker (outros módulos usam este service, nunca o repository).
 * Roda na transação de quem chama, em `comSistema`. A listagem e o "marcar como lida" são da S2.8.
 */
export class NotificacoesService {
  constructor(private readonly notificacoes: NotificacoesRepository) {}

  /**
   * Uma linha por usuário; devolve quantas gravou (0 se o aviso já existia). O `existe` + `criar`
   * roda sob trava de transação da chave (tipo, campo, valor; no cadastro, a empresa): sem corrida
   * entre duas entregas do mesmo evento.
   */
  async avisarSemEmpresa(tx: Tx, aviso: AvisoSemEmpresa): Promise<number> {
    const { tipo, chave } = aviso;
    const valor = aviso.dados[chave];
    if (valor !== undefined) {
      const consulta = { tipo, campo: chave, valor };
      await this.notificacoes.travar(tx, consulta);
      if (await this.notificacoes.existe(tx, consulta)) return 0;
    }
    return this.notificacoes.criar(tx, this.linhas(aviso));
  }

  private linhas(aviso: AvisoSemEmpresa): NovaNotificacao[] {
    const { tipo, titulo, corpo, dados } = aviso;
    return aviso.usuarioIds.map((usuarioId) => ({
      id: novoUuidV7(),
      organizacaoId: null,
      usuarioId,
      tipo,
      titulo,
      corpo,
      dados,
    }));
  }
}
