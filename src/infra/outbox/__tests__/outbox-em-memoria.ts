import type { Tx } from '../../db/banco.js';
import type { EventoDoOutbox } from '../evento-do-outbox.js';
import { MAXIMO_DE_TENTATIVAS, type OutboxRepository } from '../outbox.repository.js';

interface LinhaEmMemoria {
  readonly evento: EventoDoOutbox;
  processado: boolean;
  tentativas: number;
  ultimoErro: string | null;
}

/** Outbox em memória com as mesmas regras do `OutboxRepository` (pendente e abaixo do limite). */
export class OutboxEmMemoria implements Pick<OutboxRepository, keyof OutboxRepository> {
  readonly linhas: LinhaEmMemoria[] = [];
  private proximoId = 1n;

  adicionar(tipo = 'teste.criado'): EventoDoOutbox {
    const evento: EventoDoOutbox = {
      id: this.proximoId,
      organizacaoId: '0193a1b2-0000-7000-8000-000000000001',
      tipo,
      agregadoTipo: 'teste',
      agregadoId: '0193a1b2-0000-7000-8000-0000000000e1',
      payload: {},
    };
    this.proximoId += 1n;
    this.linhas.push({ evento, processado: false, tentativas: 0, ultimoErro: null });
    return evento;
  }

  linha(id: bigint): LinhaEmMemoria | undefined {
    return this.linhas.find((linha) => linha.evento.id === id);
  }

  async reservarLote(_tx: Tx): Promise<EventoDoOutbox[]> {
    const pendentes = this.linhas.filter((l) => !l.processado && l.tentativas < MAXIMO_DE_TENTATIVAS);
    return Promise.resolve(pendentes.map((linha) => linha.evento));
  }

  async marcarProcessados(_tx: Tx, ids: readonly bigint[]): Promise<void> {
    for (const id of ids) {
      const linha = this.linha(id);
      if (linha !== undefined) linha.processado = true;
    }
    await Promise.resolve();
  }

  async desistir(_tx: Tx, id: bigint, erro: string): Promise<void> {
    const linha = this.linha(id);
    if (linha !== undefined) Object.assign(linha, { tentativas: MAXIMO_DE_TENTATIVAS, ultimoErro: erro });
    await Promise.resolve();
  }

  async registrarFalha(_tx: Tx, id: bigint, erro: string): Promise<{ desistido: boolean }> {
    const linha = this.linha(id);
    if (linha === undefined) return { desistido: false };
    linha.tentativas += 1;
    linha.ultimoErro = erro;
    return Promise.resolve({ desistido: linha.tentativas >= MAXIMO_DE_TENTATIVAS });
  }
}
