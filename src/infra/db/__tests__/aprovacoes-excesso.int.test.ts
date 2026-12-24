// S6.4c2 · migration 08d aprovacoes_excesso_na_baixa (docs/04 P13; D71 a D75, RN-08): o pedido de excesso
// de multa e juros nasce com o título aberto, não o move, quem pediu não decide, a edição sensível derruba
// o teto aprovado e a parcela não encerra com pedido pendente.
import { afterAll, describe, expect, it } from 'vitest';
import {
  EM_APROVACAO,
  editadoPor,
  mudarTotal,
  na,
  RECUSA,
  SEM_GRANT,
  semReiniciar,
  sessaoDe,
  situacaoDe,
} from './cena-de-aprovacao.js';
import { decidir, inserirExcesso, inserirSolicitacao, mudarSolicitacao } from './cenario-de-aprovacoes.js';
import {
  dono,
  emCorridaComoApp,
  encerrarPools,
  type Executor,
  type LadoDaCorrida,
} from './cenario-de-cadastros.js';
import {
  aprovarNaConexao,
  type ComExcesso,
  comExcesso,
  type SemPedido,
  semPedido,
} from './cena-de-excesso.js';
import { baixarParcela } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

const anaAprova = async (c: ComExcesso, x: Executor): Promise<void> => aprovarNaConexao(c, c.ana, x);

async function tetoCaiu(solicitacaoId: string): Promise<boolean | undefined> {
  const { rows } = await dono.query<{ caiu: boolean }>(
    `select teto_derrubado_em is not null as caiu from solicitacoes_aprovacao where id = $1`,
    [solicitacaoId],
  );
  return rows[0]?.caiu;
}

const excessoNoTituloAberto = (solicitacao: string): object => ({
  titulo: 'aberto',
  aprovado: false,
  numero: 1,
  solicitacao,
  nivel: 1,
});

describe('pedir e decidir o excesso', () => {
  it('é a primeira solicitação do título aberto; aprovado, o título não muda e o teto vale', async () => {
    const c = await comExcesso();
    expect(await situacaoDe(c.tituloId)).toEqual(excessoNoTituloAberto('pendente'));

    await na(c, c.ana, async (x) => anaAprova(c, x));
    expect(await situacaoDe(c.tituloId)).toEqual(excessoNoTituloAberto('aprovada'));
    expect(await tetoCaiu(c.solicitacaoId)).toBe(false);
  });

  it.each(['aprovar', 'rejeitar'])('D73: quem pediu, mesmo sendo aprovador, não pode %s', async (decisao) => {
    const c = await comExcesso();
    await expect(
      na(c, c.davi, async (x) => decidir({ ...c, usuarioId: c.davi, decisao }, x)),
    ).rejects.toMatchObject(RECUSA.quemPediu);
  });
});

describe('valores do pedido', () => {
  it.each(['teto', 'limite', 'previsto'])('%s NaN → CHECK', async (campo) => {
    const c = await semPedido();
    await expect(
      na(c, c.davi, async (x) => inserirExcesso({ ...c, [campo]: 'NaN', solicitantes: [c.davi] }, x)),
    ).rejects.toMatchObject({ code: '23514', constraint: 'solicitacoes_aprovacao_encargos_nan_ck' });
  });
});

/** Escrita sensível direta, sem travar o título antes (nenhum service faz isto). */
const DIRETAS = [
  ['parcela', 'update parcelas set vencimento = vencimento + 1 where titulo_id = $1'],
  [
    'rateio',
    `with antigas as (delete from titulo_rateios where titulo_id = $1 returning *)
     insert into titulo_rateios (id, organizacao_id, titulo_id, categoria_id, valor)
     select gen_random_uuid(), organizacao_id, titulo_id, categoria_id, valor from antigas`,
  ],
] as const;

describe.each(DIRETAS)('%s mudada sem travar o título × excesso', (_parte, sql) => {
  const editar = (c: SemPedido): LadoDaCorrida => ({
    contexto: sessaoDe(c, c.davi),
    executar: async (x) => x.query(sql, [c.tituloId]),
  });

  it('a edição vem antes → o pedido espera o COMMIT dela, e o teto aprovado depois vale', async () => {
    const c = await semPedido();
    let solicitacaoId = '';
    const pedir = async (x: Executor): Promise<void> => {
      solicitacaoId = await inserirExcesso({ ...c, solicitantes: [c.davi] }, x);
    };
    expect(await emCorridaComoApp(editar(c), { contexto: sessaoDe(c, c.davi), executar: pedir })).toBeNull();

    await na(c, c.ana, async (x) => anaAprova({ ...c, solicitacaoId }, x));
    expect(await tetoCaiu(solicitacaoId)).toBe(false);
  });

  it('a aprovação vem antes → a edição espera, enxerga o teto e o derruba', async () => {
    const c = await comExcesso();
    const aprovar = async (x: Executor): Promise<void> => anaAprova(c, x);
    expect(await emCorridaComoApp({ contexto: sessaoDe(c, c.ana), executar: aprovar }, editar(c))).toBeNull();
    expect(await tetoCaiu(c.solicitacaoId)).toBe(true);
  });
});

describe('teto aprovado', () => {
  it('D72 b: a edição sensível o derruba; fora do gatilho ninguém o grava', async () => {
    const c = await comExcesso();
    await na(c, c.ana, async (x) => anaAprova(c, x));
    const derrubar = async (x: Executor): Promise<unknown> =>
      x.query('update solicitacoes_aprovacao set teto_derrubado_em = now() where id = $1', [c.solicitacaoId]);
    await expect(na(c, c.ana, derrubar)).rejects.toThrow(SEM_GRANT);
    await expect(derrubar(dono)).rejects.toMatchObject(RECUSA.encerrada);

    await na(c, c.davi, async (x) =>
      mudarTotal(c.tituloId, { valor: '90.00', extra: editadoPor(c.davi) }, x),
    );
    expect(await tetoCaiu(c.solicitacaoId)).toBe(true);
  });
});

describe('o excesso não se passa pela última solicitação do título', () => {
  it('excesso cancelado depois da normal: aprovada a normal, o valor não muda antes de o título abrir', async () => {
    const c = await semPedido();
    let normal = '';
    await na(c, c.davi, async (x) => {
      normal = await inserirSolicitacao({ ...c, motivo: 'alteracao' }, x);
      const excesso = await inserirExcesso({ ...c, numero: 2, solicitantes: [c.davi] }, x);
      await mudarSolicitacao(excesso, `status = 'cancelada'`, x);
      await x.query(`update titulos set ${EM_APROVACAO} where id = $1`, [c.tituloId]);
    });
    await expect(
      na(c, c.ana, async (x) => {
        await anaAprova({ ...c, solicitacaoId: normal }, x);
        await mudarTotal(c.tituloId, { valor: '900.00', extra: editadoPor(c.ana) }, x);
      }),
    ).rejects.toMatchObject(semReiniciar('titulos'));
  });
});

describe('fim da parcela', () => {
  it('D74 e: liquidar com excesso pendente → recusado no COMMIT; encerrado o pedido, liquida', async () => {
    const c = await comExcesso();
    await expect(baixarParcela(c.parcelaId, '100.00')).rejects.toMatchObject(RECUSA.parcelaComExcesso);

    await na(c, c.davi, async (x) => mudarSolicitacao(c.solicitacaoId, `status = 'cancelada'`, x));
    await baixarParcela(c.parcelaId, '100.00');
    expect((await situacaoDe(c.tituloId)).titulo).toBe('liquidado');
  });
});
