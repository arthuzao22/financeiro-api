import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Logger } from '../../../infra/logger.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import type { Aviso, NotificacoesService } from '../services/notificacoes.service.js';
import {
  CAMPO_DE_DEDUPLICACAO,
  EmpresaDaNotificacaoDivergente,
  PayloadDeNotificacao,
} from './eventos-de-notificacoes.js';

export interface DependenciasDaGravacao {
  readonly banco: Banco;
  readonly notificacoes: NotificacoesService;
  readonly logger: Logger;
}

/** O pedido já validado, com a empresa do evento. */
interface Pedido {
  readonly eventoId: string;
  readonly organizacaoId: string;
  readonly usuarioIds: readonly string[];
  readonly aviso: Aviso;
}

/**
 * Destino do outbox para `notificacao.criar` (S2.8): grava, em `comSistema`, uma notificação por
 * usuário com vínculo `ativo` na empresa do evento.
 * - A empresa é sempre a do evento (a política de INSERT do outbox só aceita a empresa do contexto
 *   de quem publicou); `organizacaoId` diferente no payload é erro (o evento volta e desiste).
 * - Evento sem empresa é descartado com log, sem nova tentativa: aviso sem empresa só sai pelo
 *   worker (`avisarSemEmpresa`), nunca por evento.
 * - Usuário sem vínculo ativo é descartado com log (só a contagem e os ids); o lote não falha.
 * - O evento pode sair duas vezes: a chave de deduplicação (a do payload ou, sem ela, o id do
 *   evento) impede a segunda gravação.
 */
export class GravarNotificacao implements DestinoDeEventos {
  constructor(private readonly deps: DependenciasDaGravacao) {}

  async entregar(evento: EventoDoOutbox): Promise<void> {
    const pedido = this.pedidoDo(evento);
    if (pedido === null) return;
    await this.deps.banco.comSistema(async (tx) => this.gravar(tx, pedido));
  }

  /** null: evento sem empresa (descartado com log). */
  private pedidoDo(evento: EventoDoOutbox): Pedido | null {
    const payload = PayloadDeNotificacao.parse(evento.payload);
    const eventoId = evento.id.toString();
    const { organizacaoId } = evento;
    if (organizacaoId === null) {
      this.deps.logger.warn({ eventoId }, 'notificacao.criar sem empresa descartado');
      return null;
    }
    if (payload.organizacaoId !== undefined && payload.organizacaoId !== organizacaoId) {
      throw new EmpresaDaNotificacaoDivergente();
    }
    const chave = payload.chaveDeDeduplicacao ?? `outbox:${eventoId}`;
    const { tipo, titulo, corpo } = payload;
    const dados = { ...payload.dados, [CAMPO_DE_DEDUPLICACAO]: chave };
    const aviso = { tipo, titulo, corpo, dados, chave: CAMPO_DE_DEDUPLICACAO };
    return { eventoId, organizacaoId, usuarioIds: payload.usuarioIds, aviso };
  }

  private async gravar(tx: Tx, pedido: Pedido): Promise<void> {
    const { notificacoes, logger } = this.deps;
    const { eventoId, organizacaoId } = pedido;
    const ativos = await notificacoes.membrosAtivos(tx, organizacaoId, pedido.usuarioIds);
    const descartados = [...new Set(pedido.usuarioIds)].filter((id) => !ativos.includes(id));
    if (descartados.length > 0) {
      const detalhes = { eventoId, organizacaoId, quantos: descartados.length, usuarioIds: descartados };
      logger.warn(detalhes, 'notificacao.criar: usuários sem vínculo ativo descartados');
    }
    if (ativos.length === 0) return;
    await notificacoes.notificar(tx, { organizacaoId, usuarioIds: ativos }, pedido.aviso);
  }
}
