import type { Banco, Tx } from '../db/banco.js';
import { type RegistrosVencidosRepository, TAMANHO_DO_LOTE } from './registros-vencidos.repository.js';

const LOTES_POR_TABELA = 100;

export interface ResumoDaLimpeza {
  readonly eventosOutbox: number;
  readonly idempotencia: number;
}

/**
 * Limpeza das tabelas técnicas que só crescem (esqueleto da S0.9: o job diário que a chama entra
 * com a primeira sprint que agendar jobs). Em contexto de sistema, uma transação curta por lote,
 * para não segurar lock nem inchar o WAL de uma vez. Nunca toca dado financeiro nem auditoria.
 */
export class LimpezaDeRegistrosService {
  constructor(
    private readonly banco: Banco,
    private readonly registros: RegistrosVencidosRepository,
  ) {}

  async executar(agora: Date = new Date()): Promise<ResumoDaLimpeza> {
    const { registros } = this;
    return {
      eventosOutbox: await this.esvaziar(async (tx) => registros.eventosDoOutbox(tx, agora)),
      idempotencia: await this.esvaziar(async (tx) => registros.idempotencia(tx, agora)),
    };
  }

  private async esvaziar(apagar: (tx: Tx) => Promise<number>): Promise<number> {
    let apagados = 0;
    for (let lote = 0; lote < LOTES_POR_TABELA; lote += 1) {
      const quantidade = await this.banco.comSistema(apagar);
      apagados += quantidade;
      if (quantidade < TAMANHO_DO_LOTE) break;
    }
    return apagados;
  }
}
