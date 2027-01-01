// S7.9c · o período do extrato chega a cada consulta da situação.
import { expect, it } from 'vitest';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import type { MovimentacaoNaLista } from '../repositories/listagem-de-movimentacoes.repository.js';
import { SituacaoNaConciliacaoService } from '../services/situacao-na-conciliacao.service.js';

const uuid = (fim: number): string => `019b0000-0000-7000-8000-${String(fim).padStart(12, '0')}`;
const organizacaoId = uuid(1);
const PERIODOS = [{ contaId: uuid(2), inicio: '2026-12-01', fim: '2026-12-20' }];

const LINHA: MovimentacaoNaLista = {
  id: uuid(11),
  conta: { id: uuid(2), nome: 'Banco' },
  dataEfetiva: DataDeNegocio.deTexto('2026-12-10'),
  lancadaEm: new Date('2026-12-10T12:00:00.000Z'),
  tipo: 'tarifa',
  sentido: 'saida',
  valor: Dinheiro.deTexto('9.90'),
  descricao: 'Tarifa',
  origem: 'manual',
  estornoId: null,
  estornoDeId: null,
  parId: null,
  outraConta: null,
  outraPernaId: null,
  pessoa: null,
  titulos: [],
  categoria: null,
};

function montar(): { servico: SituacaoNaConciliacaoService; pedidos: unknown[] } {
  const pedidos: unknown[] = [];
  const anotar = async <T>(pedido: unknown, resposta: T): Promise<T> => {
    pedidos.push(pedido);
    return Promise.resolve(resposta);
  };
  const servico = new SituacaoNaConciliacaoService(
    {
      pendentesPorConta: async (_tx, pedido) => anotar(pedido, []),
      idsDaPagina: async (_tx, pedido) => anotar(pedido, [LINHA.id]),
      das: async (_tx, pedido) => anotar(pedido, [{ id: LINHA.id, situacao: 'pendente' as const }]),
    },
    { porConta: async (_tx, empresa) => anotar(empresa, PERIODOS) },
  );
  return { servico, pedidos };
}

it('contador, filtro e campo leem o período antes', async () => {
  const { servico, pedidos } = montar();
  const consulta = { organizacaoId, filtros: {}, apos: null, quantos: 51 };
  const lidas = { organizacaoId, linhas: [LINHA], conciliadas: [] };
  await servico.pendentesPorConta(txInerte(), organizacaoId);
  expect(await servico.idsDaPagina(txInerte(), consulta, 'pendente')).toEqual([LINHA.id]);
  expect(await servico.das(txInerte(), lidas)).toEqual(new Map([[LINHA.id, 'pendente']]));
  expect(pedidos).toEqual([
    organizacaoId,
    { organizacaoId, periodos: PERIODOS },
    organizacaoId,
    { periodos: PERIODOS, consulta, situacao: 'pendente' },
    organizacaoId,
    { ...lidas, periodos: PERIODOS },
  ]);
});

it('página vazia: não consulta nada', async () => {
  const { servico, pedidos } = montar();
  expect(await servico.das(txInerte(), { organizacaoId, linhas: [], conciliadas: [] })).toEqual(new Map());
  expect(pedidos).toEqual([]);
});
