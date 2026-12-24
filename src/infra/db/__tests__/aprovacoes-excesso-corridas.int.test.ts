// S6.4c2 (QA) · o excesso contra a baixa, o cancelamento e a edição ao mesmo tempo (D72 a e b, D74 e, RN-05):
// duas transações reais de zflow_app. A segunda espera a trava do título e decide sobre o que ficou gravado;
// um impasse apareceria como 40P01 no lugar da recusa esperada.
import { afterAll, describe, expect, it } from 'vitest';
import { cancelarNa, editadoPor, mudarTotal, RECUSA, sessaoDe } from './cena-de-aprovacao.js';
import {
  aprovarNaConexao,
  type ComExcesso,
  comExcesso,
  DUAS_DE_50,
  quedaDoTeto,
  type SemPedido,
  semPedido,
  solicitacoesDo,
} from './cena-de-excesso.js';
import { inserirExcesso, mudarSolicitacao } from './cenario-de-aprovacoes.js';
import { dono, emCorridaComoApp, encerrarPools, type LadoDaCorrida } from './cenario-de-cadastros.js';
import { baixarParcela } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

const lado = (c: SemPedido, usuarioId: string, executar: LadoDaCorrida['executar']): LadoDaCorrida => ({
  contexto: sessaoDe(c, usuarioId),
  executar,
});

const pedindo = (c: SemPedido, parcelaId = c.parcelaId): LadoDaCorrida =>
  lado(c, c.davi, async (x) => inserirExcesso({ ...c, parcelaId, solicitantes: [c.davi] }, x));

/** Como o service da baixa: trava o título e só então grava o livro e a parcela. */
const liquidando = (c: SemPedido, valor = '100.00'): LadoDaCorrida =>
  lado(c, c.bia, async (x) => {
    await x.query('select 1 from titulos where id = $1 for no key update', [c.tituloId]);
    await baixarParcela(c.parcelaId, valor, x);
  });

const cancelando = (c: SemPedido): LadoDaCorrida =>
  lado(c, c.usuarioId, async (x) => cancelarNa(c.tituloId, x));

const aprovando = (c: ComExcesso): LadoDaCorrida =>
  lado(c, c.ana, async (x) => aprovarNaConexao(c, c.ana, x));

interface Desfecho {
  readonly titulo: string;
  readonly valor: string;
  readonly parcelas: readonly string[];
  readonly movimentacoes: number;
  readonly decisoes: number;
}

/** Como ficaram o título, as parcelas ("status baixado", por número), o livro e as decisões. */
async function desfechoDe(tituloId: string): Promise<Desfecho | undefined> {
  const { rows } = await dono.query<Desfecho>(
    `select t.status as titulo, t.valor_total::text as valor,
            (select array_agg(p.status || ' ' || p.valor_baixado order by p.numero)
               from parcelas p where p.titulo_id = t.id) as parcelas,
            (select count(*)::int from movimentacao_alocacoes a join parcelas p on p.id = a.parcela_id
              where p.titulo_id = t.id) as movimentacoes,
            (select count(*)::int from aprovacao_decisoes d join solicitacoes_aprovacao s on s.id = d.solicitacao_id
              where s.titulo_id = t.id) as decisoes
       from titulos t where t.id = $1`,
    [tituloId],
  );
  return rows[0];
}

const INTOCADO: Desfecho = {
  titulo: 'aberto',
  valor: '100.00',
  parcelas: ['aberta 0.00'],
  movimentacoes: 0,
  decisoes: 0,
};

describe('D74 e: pedir × liquidar', () => {
  it('o pedido vem antes → a baixa é recusada no COMMIT, sem dinheiro no livro', async () => {
    const c = await semPedido();
    expect(await emCorridaComoApp(pedindo(c), liquidando(c))).toMatchObject(RECUSA.parcelaComExcesso);
    expect(await desfechoDe(c.tituloId)).toEqual(INTOCADO);
    expect(await solicitacoesDo(c.tituloId)).toEqual(['1 pendente']);
  });

  it('a baixa vem antes → o pedido é recusado', async () => {
    const c = await semPedido();
    expect(await emCorridaComoApp(liquidando(c), pedindo(c))).toMatchObject(RECUSA.foraDoAberto);
    expect(await desfechoDe(c.tituloId)).toMatchObject({ titulo: 'liquidado', movimentacoes: 1 });
    expect(await solicitacoesDo(c.tituloId)).toEqual([]);
  });

  it('parcelas diferentes, nas duas ordens → a baixa de uma e o pedido da outra valem', async () => {
    for (const pedidoAntes of [true, false]) {
      const c = await semPedido(DUAS_DE_50);
      const [pedido, baixa] = [pedindo(c, c.outraParcelaId), liquidando(c, '50.00')];
      const erro = await (pedidoAntes ? emCorridaComoApp(pedido, baixa) : emCorridaComoApp(baixa, pedido));
      expect(erro).toBeNull();
      const parcelas = ['liquidada 50.00', 'aberta 0.00'];
      expect(await desfechoDe(c.tituloId)).toMatchObject({ titulo: 'aberto', parcelas, movimentacoes: 1 });
      expect(await solicitacoesDo(c.tituloId)).toEqual(['1 pendente']);
    }
  });
});

describe('RN-05, D72 a: pedir × cancelar', () => {
  it('o pedido vem antes → cancelar sem encerrar o pedido é recusado', async () => {
    const c = await semPedido();
    expect(await emCorridaComoApp(pedindo(c), cancelando(c))).toMatchObject(RECUSA.tituloComExcesso);
    expect(await desfechoDe(c.tituloId)).toEqual(INTOCADO);
    expect(await solicitacoesDo(c.tituloId)).toEqual(['1 pendente']);
  });

  it('o cancelamento vem antes → o pedido é recusado', async () => {
    const c = await semPedido();
    expect(await emCorridaComoApp(cancelando(c), pedindo(c))).toMatchObject(RECUSA.foraDoAberto);
    expect(await desfechoDe(c.tituloId)).toMatchObject({ titulo: 'cancelado', parcelas: ['cancelada 0.00'] });
    expect(await solicitacoesDo(c.tituloId)).toEqual([]);
  });
});

describe('D72 b: aprovar × editar o valor', () => {
  it('a aprovação vem antes → a edição vale e derruba o teto', async () => {
    const c = await comExcesso();
    const editar = lado(c, c.bia, async (x) =>
      mudarTotal(c.tituloId, { valor: '900.00', extra: editadoPor(c.bia) }, x),
    );
    expect(await emCorridaComoApp(aprovando(c), editar)).toBeNull();
    expect(await quedaDoTeto(c.solicitacaoId)).toEqual(expect.any(String));
    expect(await desfechoDe(c.tituloId)).toMatchObject({ titulo: 'aberto', valor: '900.00', decisoes: 1 });
  });

  it('a edição vem antes e encerra o pedido → a aprovação é recusada, sem decisão nem teto', async () => {
    const c = await comExcesso();
    const editar = lado(c, c.bia, async (x) => {
      await x.query('select 1 from titulos where id = $1 for no key update', [c.tituloId]);
      await mudarSolicitacao(c.solicitacaoId, `status = 'cancelada'`, x);
      await mudarTotal(c.tituloId, { valor: '900.00', extra: editadoPor(c.bia) }, x);
    });
    expect(await emCorridaComoApp(editar, aprovando(c))).toMatchObject(RECUSA.naoPendente);
    expect(await desfechoDe(c.tituloId)).toMatchObject({ valor: '900.00', decisoes: 0 });
    expect(await solicitacoesDo(c.tituloId)).toEqual(['1 cancelada']);
  });
});

describe('D74 c: pedir × pedir', () => {
  it('a mesma parcela em duas abas → um pedido só (23505)', async () => {
    const c = await semPedido();
    expect(await emCorridaComoApp(pedindo(c), pedindo(c))).toMatchObject({ code: '23505' });
    expect(await solicitacoesDo(c.tituloId)).toEqual(['1 pendente']);
  });
});
