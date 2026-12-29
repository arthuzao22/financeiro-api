import { describe, expect, it } from 'vitest';
import type { PedidoDeJob } from '../../../infra/jobs/tarefa-da-fila.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { EnfileirarProcessamento } from '../eventos/enfileirar-processamento.destino.js';
import type { PedidoDeProcessamento } from '../eventos/eventos-da-importacao.js';
import { EncerrarLeitura } from '../jobs/encerrar-leitura.tarefa.js';
import { ProcessarExtrato } from '../jobs/processar-extrato.tarefa.js';

const IDS = {
  importacaoId: '0193a1b2-0000-7000-8000-000000000001',
  organizacaoId: '0193a1b2-0000-7000-8000-000000000002',
  usuarioId: '0193a1b2-0000-7000-8000-000000000003',
};
const EVENTO: EventoDoOutbox = {
  id: 42n,
  organizacaoId: IDS.organizacaoId,
  tipo: 'importacao.criada',
  agregadoTipo: 'importacao',
  agregadoId: IDS.importacaoId,
  payload: { usuarioId: IDS.usuarioId },
};

function montar(): { destino: EnfileirarProcessamento; pedidos: PedidoDeJob[] } {
  const pedidos: PedidoDeJob[] = [];
  const enfileirar = async (pedido: PedidoDeJob): Promise<void> => {
    pedidos.push(pedido);
    await Promise.resolve();
  };
  return { destino: new EnfileirarProcessamento({ enfileirar }), pedidos };
}

describe('importacao.criada → extratos.processar', () => {
  it('o evento vira um job só com ids, com a chave do evento, e a tarefa entende os dados', async () => {
    const { destino, pedidos } = montar();
    await destino.entregar(EVENTO);
    expect(pedidos).toEqual([{ fila: 'extratos.processar', dados: IDS, chaveUnica: 'outbox:42' }]);

    const recebidos: PedidoDeProcessamento[] = [];
    const processar = async (pedido: PedidoDeProcessamento): Promise<void> => {
      recebidos.push(pedido);
      await Promise.resolve();
    };
    const retentativa = { tentativas: 5, intervaloSegundos: 30 };
    const encerrar = new EncerrarLeitura({ encerrar: processar }, retentativa);
    const tarefa = new ProcessarExtrato({ processar }, retentativa, encerrar);
    expect(tarefa.fila).toBe(pedidos[0]?.fila);
    await tarefa.executar(pedidos[0]?.dados);
    expect(recebidos).toEqual([IDS]);
    await expect(tarefa.executar({ importacaoId: 'x' })).rejects.toThrow();
  });

  it('evento sem empresa ou com payload estranho é erro permanente', async () => {
    const { destino, pedidos } = montar();
    const semEmpresa = destino.entregar({ ...EVENTO, organizacaoId: null });
    await expect(semEmpresa).rejects.toMatchObject({ name: 'EventoSemEmpresa' });
    const semUsuario = destino.entregar({ ...EVENTO, payload: {} });
    await expect(semUsuario).rejects.toMatchObject({ name: 'PayloadInvalido' });
    expect(pedidos).toEqual([]);
  });
});
