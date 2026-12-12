import type {
  ArmazemDeIdempotencia,
  PedidoIdempotente,
  Reserva,
  ResultadoIdempotente,
} from '../armazem-de-idempotencia.js';

interface Guardado {
  readonly pedido: PedidoIdempotente;
  resultado: ResultadoIdempotente | null;
}

/** Mesmas regras do `IdempotenciaRepository`, sem banco e sem expiração. */
export class ArmazemDeIdempotenciaEmMemoria implements ArmazemDeIdempotencia {
  readonly guardados = new Map<string, Guardado>();
  readonly conclusoes: ResultadoIdempotente[] = [];

  async reservar(pedido: PedidoIdempotente): Promise<Reserva> {
    await Promise.resolve();
    const existente = this.guardados.get(this.chaveDe(pedido));
    if (existente === undefined) {
      this.guardados.set(this.chaveDe(pedido), { pedido, resultado: null });
      return { tipo: 'nova' };
    }
    const mesma =
      existente.pedido.metodoRota === pedido.metodoRota && existente.pedido.hashCorpo === pedido.hashCorpo;
    if (!mesma) return { tipo: 'conflito' };
    if (existente.resultado === null) return { tipo: 'em_andamento' };
    return { tipo: 'repetida', ...existente.resultado };
  }

  async concluir(pedido: PedidoIdempotente, resultado: ResultadoIdempotente): Promise<void> {
    await Promise.resolve();
    this.conclusoes.push(resultado);
    const chave = this.chaveDe(pedido);
    if (resultado.statusHttp >= 500) {
      this.guardados.delete(chave);
      return;
    }
    const existente = this.guardados.get(chave);
    if (existente !== undefined) existente.resultado = resultado;
  }

  private chaveDe(pedido: PedidoIdempotente): string {
    return `${pedido.usuarioId}|${pedido.chave}`;
  }
}
