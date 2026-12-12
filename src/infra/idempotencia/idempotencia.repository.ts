import { z } from 'zod';
import type { Banco, Tx } from '../db/banco.js';
import type {
  ArmazemDeIdempotencia,
  PedidoIdempotente,
  Reserva,
  ResultadoIdempotente,
} from './armazem-de-idempotencia.js';

const STATUS_ERRO_SERVIDOR = 500;
/** As respostas da API são sempre um objeto JSON (`{ dados }` ou `{ erro }`). */
const RespostaJson = z.record(z.string(), z.json());

/**
 * Tabela `idempotencia`, com RLS por usuário (`usuario_id = app_usuario()`): tudo em
 * `banco.comUsuario`, então um usuário nunca lê a chave de outro. Chaves vencidas (48 h) são
 * reaproveitadas aqui; a limpeza em lote fica com o worker (`infra/limpeza`).
 */
export class IdempotenciaRepository implements ArmazemDeIdempotencia {
  constructor(private readonly banco: Banco) {}

  async reservar(pedido: PedidoIdempotente): Promise<Reserva> {
    return this.banco.comUsuario(pedido.usuarioId, async (tx) => {
      const { usuarioId, chave } = pedido;
      await tx.idempotencia.deleteMany({ where: { usuarioId, chave, expiraEm: { lt: new Date() } } });
      // ON CONFLICT DO NOTHING, sem RETURNING: duas requisições simultâneas, só uma reserva.
      const { count } = await tx.idempotencia.createMany({ data: [{ ...pedido }], skipDuplicates: true });
      if (count === 1) return { tipo: 'nova' };
      return this.reservaExistente(tx, pedido);
    });
  }

  async concluir(pedido: PedidoIdempotente, resultado: ResultadoIdempotente): Promise<void> {
    const { usuarioId, chave } = pedido;
    const onde = { usuarioId_chave: { usuarioId, chave } };
    await this.banco.comUsuario(usuarioId, async (tx) => {
      if (resultado.statusHttp >= STATUS_ERRO_SERVIDOR) {
        await tx.idempotencia.deleteMany({ where: { usuarioId, chave } });
        return;
      }
      const resposta = RespostaJson.parse(JSON.parse(JSON.stringify(resultado.resposta)));
      await tx.idempotencia.update({ where: onde, data: { statusHttp: resultado.statusHttp, resposta } });
    });
  }

  private async reservaExistente(tx: Tx, pedido: PedidoIdempotente): Promise<Reserva> {
    const { usuarioId, chave } = pedido;
    const existente = await tx.idempotencia.findUnique({
      where: { usuarioId_chave: { usuarioId, chave } },
    });
    // Corrida: a outra requisição liberou a chave (5xx) entre o INSERT recusado e esta leitura.
    if (existente === null) return { tipo: 'em_andamento' };
    const mesmaRequisicao =
      existente.metodoRota === pedido.metodoRota && existente.hashCorpo === pedido.hashCorpo;
    if (!mesmaRequisicao) return { tipo: 'conflito' };
    if (existente.statusHttp === null) return { tipo: 'em_andamento' };
    return { tipo: 'repetida', statusHttp: existente.statusHttp, resposta: existente.resposta };
  }
}
