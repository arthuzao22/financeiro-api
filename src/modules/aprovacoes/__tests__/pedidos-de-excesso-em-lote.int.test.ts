// S6.6a · os tetos de vários títulos numa leitura e os pedidos pendentes de várias parcelas travados por id.
import { afterAll, describe, expect, it } from 'vitest';
import { montarPedidosDeExcesso } from '../../../composicao/aprovacoes.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import {
  aprovarPor,
  comExcesso,
  DUAS_DE_50,
  pedir,
  type ComExcesso,
} from '../../../infra/db/__tests__/cena-de-excesso.js';
import { dono, encerrarPools, esperarQuemEspera } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { completoDa } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import type { Tx } from '../../../infra/db/banco.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const pedidos = montarPedidosDeExcesso();

interface Lote {
  readonly c: ComExcesso;
  readonly outroTituloId: string;
  /** Uma do primeiro título e a do outro, cada uma com um pedido pendente. */
  readonly parcelaIds: readonly [string, string];
  readonly solicitacaoIds: readonly [string, string];
}

async function doisPedidos(): Promise<Lote> {
  const c = await comExcesso(DUAS_DE_50);
  const outro = await completoDa(c);
  const [parcelaId = ''] = outro.parcelas;
  const segundo = await pedir({ ...c, tituloId: outro.id, parcelaId }, c.davi, { teto: '70.00' });
  return {
    c,
    outroTituloId: outro.id,
    parcelaIds: [c.parcelaId, parcelaId],
    solicitacaoIds: [c.solicitacaoId, segundo],
  };
}

const naEmpresa = async <T>(c: ComExcesso, acao: (tx: Tx) => Promise<T>): Promise<T> =>
  banco.comTenant({ organizacaoId: c.organizacaoId, usuarioId: c.usuarioId }, acao);

describe('PedidosDeExcessoService: vários títulos e parcelas', () => {
  it('trava os pendentes por id, só os da empresa, e encerra todos', async () => {
    const { c, parcelaIds, solicitacaoIds } = await doisPedidos();
    const alheio = await comExcesso();
    const { organizacaoId, usuarioId } = c;
    const ids = [alheio.parcelaId, c.outraParcelaId, ...parcelaIds];
    const ator = Ator.doVinculo(
      { usuarioId, organizacaoId, papel: 'financeiro' },
      ModulosAtivos.semAssinatura(),
    );
    for (const pedidas of [ids, [...ids].reverse()]) {
      const travados = await naEmpresa(c, async (tx) =>
        pedidos.travarPendentes(tx, { organizacaoId, parcelaIds: pedidas }),
      );
      expect(travados).toEqual([...solicitacaoIds].sort().map((id) => ({ id, versao: 1 })));
    }
    await naEmpresa(c, async (tx) => {
      const pendentes = await pedidos.travarPendentes(tx, { organizacaoId, parcelaIds });
      const requisicao = { ip: null, userAgent: null, requestId: 'req' };
      await pedidos.encerrar(tx, { pendentes, ator, requisicao });
      expect(await pedidos.travarPendentes(tx, { organizacaoId, parcelaIds })).toEqual([]);
    });
    const { rows } = await dono.query<{ status: string }>(
      'select status from solicitacoes_aprovacao where id = any($1)',
      [[...solicitacaoIds, alheio.solicitacaoId]],
    );
    expect(rows.map(({ status }) => status).sort()).toEqual(['cancelada', 'cancelada', 'pendente']);
  });

  it('parado no menor id, o maior ainda está livre, em qualquer ordem das parcelas', async () => {
    const { c, parcelaIds, solicitacaoIds } = await doisPedidos();
    const { organizacaoId } = c;
    const [menor, maior] = [...solicitacaoIds].sort();
    const [doMenor, doMaior] =
      solicitacaoIds[0] === menor ? parcelaIds : ([parcelaIds[1], parcelaIds[0]] as const);
    const pausa = await dono.connect();
    try {
      await pausa.query('begin');
      const { rows } = await pausa.query<{ pid: number }>(
        'select pg_backend_pid() as pid from solicitacoes_aprovacao where id = $1 for update',
        [menor],
      );
      const travando = naEmpresa(c, async (tx) =>
        pedidos.travarPendentes(tx, { organizacaoId, parcelaIds: [doMaior, doMenor] }),
      );
      await esperarQuemEspera(rows[0]?.pid ?? 0);
      const livre = await dono.query('select 1 from solicitacoes_aprovacao where id = $1 for update nowait', [
        maior,
      ]);
      expect(livre.rowCount).toBe(1);
      await pausa.query('commit');
      expect(await travando).toHaveLength(2);
    } finally {
      pausa.release(true);
    }
  });

  it('os tetos aprovados de cada parcela dos títulos pedidos, sem os de outra empresa', async () => {
    const { c, outroTituloId, parcelaIds, solicitacaoIds } = await doisPedidos();
    const alheio = await comExcesso();
    const { organizacaoId } = c;
    for (const solicitacaoId of solicitacaoIds) await aprovarPor({ organizacaoId, solicitacaoId }, c.ana);
    await aprovarPor(alheio, alheio.ana);
    const tituloIds = [outroTituloId, alheio.tituloId, c.tituloId];
    const tetos = await naEmpresa(c, async (tx) => pedidos.tetosVigentes(tx, { organizacaoId, tituloIds }));
    const emTexto = [...tetos].map(([id, teto]) => [id, teto.paraDecimal()]);
    expect(Object.fromEntries(emTexto)).toEqual({ [parcelaIds[0]]: '60.00', [parcelaIds[1]]: '70.00' });
  });
});
