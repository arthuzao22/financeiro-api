import type { Banco, Tx } from '../db/banco.js';
import type { Logger } from '../logger.js';
import { assinaturaDoErro, resumoDoErro } from '../observabilidade/assinatura-do-erro.js';
import type { RastreadorDeErros } from '../observabilidade/rastreador-de-erros.js';
import { ErroPermanenteDoEvento } from './erro-permanente-do-evento.js';
import type { DestinoDeEventos, EventoDoOutbox } from './evento-do-outbox.js';
import type { OutboxRepository } from './outbox.repository.js';

/** Máximo da transação do lote: entregas são rápidas (só enfileiram). */
const TIMEOUT_DO_LOTE_MS = 15_000;
/** Tamanho da coluna `ultimo_erro` que interessa: nome e código do erro. */
const LIMITE_DO_ULTIMO_ERRO = 300;
/** Em `ultimo_erro`, distingue o que saiu na 1ª falha do que esgotou as tentativas. */
const PERMANENTE = 'permanente:';

export interface DependenciasDoDespachante {
  readonly banco: Banco;
  readonly outbox: OutboxRepository;
  readonly destino: DestinoDeEventos;
  readonly logger: Logger;
  readonly rastreador: RastreadorDeErros;
}

export interface ResultadoDoLote {
  readonly entregues: number;
  readonly falhas: number;
}

/**
 * Consome o outbox no worker. O lote fica travado com `FOR UPDATE SKIP LOCKED` até o COMMIT, então
 * dois workers não pegam o mesmo evento. Um evento pode sair duas vezes se o COMMIT falhar depois
 * da entrega: o destino precisa tolerar repetição (o painel só fica sabendo que algo mudou e relê).
 */
export class DespachanteDoOutbox {
  constructor(private readonly deps: DependenciasDoDespachante) {}

  /** Quantos eventos foram entregues e quantos falharam (0 e 0 quando o outbox está em dia). */
  async publicarLote(): Promise<ResultadoDoLote> {
    const { banco, outbox } = this.deps;
    const publicar = async (tx: Tx): Promise<ResultadoDoLote> => {
      const lote = await outbox.reservarLote(tx);
      const entregues: bigint[] = [];
      for (const evento of lote) {
        const erro = await this.entregar(evento);
        if (erro === null) entregues.push(evento.id);
        else await this.falhou(tx, evento, erro);
      }
      await outbox.marcarProcessados(tx, entregues);
      return { entregues: entregues.length, falhas: lote.length - entregues.length };
    };
    return banco.comSistema(publicar, { timeoutMs: TIMEOUT_DO_LOTE_MS });
  }

  /**
   * No limite de tentativas, ou na 1ª falha se o erro é permanente, o evento sai da fila: alguém precisa
   * olhar o `ultimo_erro`.
   */
  private async falhou(tx: Tx, evento: EventoDoOutbox, erro: unknown): Promise<void> {
    if (erro instanceof ErroPermanenteDoEvento) {
      const motivo = `${PERMANENTE}${erro.name}`.slice(0, LIMITE_DO_ULTIMO_ERRO);
      await this.deps.outbox.desistir(tx, evento.id, motivo);
      this.alertar(evento, motivo);
      return;
    }
    const resumo = resumoDoErro(erro, LIMITE_DO_ULTIMO_ERRO);
    const { desistido } = await this.deps.outbox.registrarFalha(tx, evento.id, resumo);
    if (desistido) this.alertar(evento, assinaturaDoErro(erro).codigo);
  }

  private alertar(evento: EventoDoOutbox, codigo: string | null): void {
    this.deps.rastreador.alertar('evento do outbox desistido', {
      eventoId: evento.id.toString(),
      tipo: evento.tipo,
      codigo,
    });
  }

  /** Devolve o erro da entrega (null se entregou). */
  private async entregar(evento: EventoDoOutbox): Promise<unknown> {
    try {
      await this.deps.destino.entregar(evento);
      return null;
    } catch (erro) {
      this.deps.logger.error({ err: erro, eventoId: evento.id.toString() }, 'falha ao publicar evento');
      return erro ?? new Error('erro nulo');
    }
  }
}
