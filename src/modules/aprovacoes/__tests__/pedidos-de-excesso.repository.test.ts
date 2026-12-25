// S6.4e3 · o teto acumulado que não cabe em numeric(15,2) é recusa (422), não defeito (500).
import { describe, expect, it } from 'vitest';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import type { Tx } from '../../../infra/db/banco.js';
import { PedidosDeExcessoRepository } from '../repositories/pedidos-de-excesso.repository.js';

const doAdapter = (originalCode: string): Error =>
  Object.assign(new Error('falha do banco'), { meta: { driverAdapterError: { cause: { originalCode } } } });

/** O INSERT falha com o erro dado. */
async function inserirCom(erro: Error): Promise<number> {
  const tx: Tx = Object.assign(txInerte(), { $queryRaw: async () => Promise.reject(erro) });
  return new PedidosDeExcessoRepository().inserir(tx, {
    id: 'pedido',
    organizacaoId: 'empresa',
    tituloId: 'titulo',
    parcelaId: 'p1',
    alcada: { regra: { id: 'r1', nome: 'Gestor' }, niveis: [], retrato: '{}' },
    valores: {
      previsto: Dinheiro.zero(),
      limite: Dinheiro.zero(),
      teto: Dinheiro.deTexto('9999999999999.99').somar(Dinheiro.deTexto('0.01')),
    },
    solicitantes: ['caio'],
  });
}

describe('PedidosDeExcessoRepository.inserir', () => {
  it('22003 → 422 teto_fora_do_limite', async () => {
    await expect(inserirCom(doAdapter('22003'))).rejects.toMatchObject({
      status: 422,
      codigo: 'teto_fora_do_limite',
    });
  });

  it('outro erro do banco passa como veio', async () => {
    const erro = doAdapter('42501');
    await expect(inserirCom(erro)).rejects.toBe(erro);
  });
});
