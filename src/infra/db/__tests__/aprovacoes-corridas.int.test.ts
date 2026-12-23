// S5.2 · migration 07b (docs/04 P12; D60 d, D61 d; RN-08): duas transações reais de zflow_app ao mesmo
// tempo. A segunda espera a trava do título (ou da regra) e decide sobre o que ficou confirmado.
import { afterAll, describe, expect, it } from 'vitest';
import {
  cancelarNa,
  type Cena,
  cenaDeAprovacao,
  editadoPor,
  EM_APROVACAO,
  mudarTitulo,
  NO_NIVEL_1,
  type Pessoas,
  pessoasDaAprovacao,
  RECUSA,
  sessaoDe,
  situacaoDe,
} from './cena-de-aprovacao.js';
import {
  decidir,
  inserirSolicitacao,
  mudarSolicitacao,
  porPapel,
  porPessoas,
} from './cenario-de-aprovacoes.js';
import {
  dono,
  emCorridaComoApp,
  encerrarPools,
  type Executor,
  type LadoDaCorrida,
} from './cenario-de-cadastros.js';
import { inserirSemSolicitacao, inserirTituloDa } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

const lado = (
  empresa: { readonly organizacaoId: string },
  usuarioId: string,
  executar: LadoDaCorrida['executar'],
): LadoDaCorrida => ({ contexto: sessaoDe(empresa, usuarioId), executar });

const decidindo = (c: Cena, usuarioId: string): LadoDaCorrida =>
  lado(c, usuarioId, async (x) => decidir({ ...c, usuarioId }, x));

async function totalDeDecisoes(solicitacaoId: string): Promise<number | null> {
  const { rowCount } = await dono.query(`select 1 from aprovacao_decisoes where solicitacao_id = $1`, [
    solicitacaoId,
  ]);
  return rowCount;
}

describe('decisão contra edição, cancelamento e outra decisão', () => {
  it('D60 d: Ana edita (sensível) e decide ao mesmo tempo → a decisão espera e é recusada', async () => {
    const c = await cenaDeAprovacao();
    const editar = lado(c, c.ana, async (x) => mudarTitulo(c.tituloId, editadoPor(c.ana), x));
    expect(await emCorridaComoApp(editar, decidindo(c, c.ana))).toMatchObject(RECUSA.editor);
    expect(await totalDeDecisoes(c.solicitacaoId)).toBe(0);
  });

  it('RN-05: título cancelado enquanto Ana decide → a decisão é recusada', async () => {
    const c = await cenaDeAprovacao();
    const cancelar = lado(c, c.usuarioId, async (x) => {
      await cancelarNa(c.tituloId, x);
      await mudarSolicitacao(c.solicitacaoId, `status = 'cancelada'`, x);
    });
    expect(await emCorridaComoApp(cancelar, decidindo(c, c.ana))).toMatchObject(RECUSA.naoPendente);
    expect(await situacaoDe(c.tituloId)).toMatchObject({ titulo: 'cancelado', solicitacao: 'cancelada' });
    expect(await totalDeDecisoes(c.solicitacaoId)).toBe(0);
  });

  it('RN-08: Ana e Bia no mesmo nível de mínimo 2 → as duas contam e a segunda avança', async () => {
    const c = await cenaDeAprovacao();
    const bia = lado(c, c.bia, async (x) => {
      await decidir({ ...c, usuarioId: c.bia }, x);
      await mudarSolicitacao(c.solicitacaoId, 'nivel_atual = 2', x);
    });
    expect(await emCorridaComoApp(decidindo(c, c.ana), bia)).toBeNull();
    expect(await situacaoDe(c.tituloId)).toEqual({ ...NO_NIVEL_1, nivel: 2 });
    expect(await totalDeDecisoes(c.solicitacaoId)).toBe(2);
  });

  it('RN-08: as duas disputam a única vaga do nível → a segunda é recusada (nível já avançou)', async () => {
    const c = await cenaDeAprovacao((g) => [porPessoas(1, 1, [g.ana, g.bia]), porPapel(2, 1, 'aprovador')]);
    const ana = lado(c, c.ana, async (x) => {
      await decidir({ ...c, usuarioId: c.ana }, x);
      await mudarSolicitacao(c.solicitacaoId, 'nivel_atual = 2', x);
    });
    expect(await emCorridaComoApp(ana, decidindo(c, c.bia))).toMatchObject(RECUSA.outroNivel);
    expect(await totalDeDecisoes(c.solicitacaoId)).toBe(1);
  });

  it('D61 d: Ana rejeita e Bia aprova ao mesmo tempo → a rejeição vale e a aprovação é recusada', async () => {
    const c = await cenaDeAprovacao();
    const ana = lado(c, c.ana, async (x) => decidir({ ...c, usuarioId: c.ana, decisao: 'rejeitar' }, x));
    expect(await emCorridaComoApp(ana, decidindo(c, c.bia))).toMatchObject(RECUSA.naoPendente);
    expect(await totalDeDecisoes(c.solicitacaoId)).toBe(1);
  });

  it('RN-08: a mesma pessoa em duas abas → uma decisão só (23505)', async () => {
    const c = await cenaDeAprovacao();
    expect(await emCorridaComoApp(decidindo(c, c.ana), decidindo(c, c.ana))).toMatchObject({
      code: '23505',
      constraint: 'aprovacao_decisoes_pessoa_uk',
    });
    expect(await totalDeDecisoes(c.solicitacaoId)).toBe(1);
  });
});

describe('duas aberturas do mesmo título (D60 c, d)', () => {
  it('D60 c: dois reinícios ao mesmo tempo → um ciclo novo só', async () => {
    const c = await cenaDeAprovacao();
    const reiniciar = lado(c, c.davi, async (x) => {
      await mudarSolicitacao(c.solicitacaoId, `status = 'substituida'`, x);
      await inserirSolicitacao({ ...c, numero: 2, motivo: 'alteracao' }, x);
    });
    expect(await emCorridaComoApp(reiniciar, reiniciar)).toMatchObject(RECUSA.encerrada);
    expect(await situacaoDe(c.tituloId)).toEqual({ ...NO_NIVEL_1, numero: 2 });
  });

  it('D60 d: título aberto entrando em regra por duas edições → uma solicitação só (23505)', async () => {
    const p = await pessoasDaAprovacao();
    const tituloId = await inserirTituloDa(p);
    const entrar = lado(p, p.davi, async (x) => {
      await inserirSolicitacao({ ...p, tituloId, motivo: 'alteracao' }, x);
      await mudarTitulo(tituloId, EM_APROVACAO, x);
    });
    expect(await emCorridaComoApp(entrar, entrar)).toMatchObject({ code: '23505' });
    expect(await situacaoDe(tituloId)).toEqual(NO_NIVEL_1);
  });
});

describe('regra editada ao mesmo tempo (D60 a, b)', () => {
  const novoNivel = async (p: Pessoas, ordem: number, executor: Executor): Promise<unknown> =>
    executor.query(
      `insert into regra_niveis (id, organizacao_id, regra_id, ordem, aprovacoes_minimas, aprovadores_papel)
       values (gen_random_uuid(), $1, $2, $3, 1, 'financeiro')`,
      [p.organizacaoId, p.regra.id, ordem],
    );
  const apagarSegundo = `delete from regra_niveis where regra_id = $1 and ordem = 2`;

  it('A1: título abre com a regra lida antes da edição → o retrato velho é recusado', async () => {
    const p = await pessoasDaAprovacao();
    const editarRegra = lado(p, p.davi, async (x) => {
      await x.query(`select 1 from regras_aprovacao where id = $1 for no key update`, [p.regra.id]);
      await x.query(apagarSegundo, [p.regra.id]);
      await novoNivel(p, 2, x);
    });
    const abrir = lado(p, p.usuarioId, async (x) => {
      await x.query(`select 1 from regras_aprovacao where id = $1 for share`, [p.regra.id]);
      const { organizacaoId, pessoaId, usuarioId: criadoPor } = p;
      const dados = { organizacaoId, pessoaId, criadoPor, status: 'aguardando_aprovacao' };
      await inserirSolicitacao({ ...p, tituloId: (await inserirSemSolicitacao(dados, x)).id }, x);
    });
    expect(await emCorridaComoApp(editarRegra, abrir)).toMatchObject(RECUSA.outroRetrato);
  });

  it('D60 a: tirar o nível 2 e acrescentar o 3 ao mesmo tempo → a regra não fica com buraco', async () => {
    const p = await pessoasDaAprovacao();
    // Antecipa a conferência do COMMIT: é ela que trava a regra.
    const conferirJa = 'set constraints all immediate';
    const tirar = lado(p, p.davi, async (x) => {
      await x.query(apagarSegundo, [p.regra.id]);
      await x.query(conferirJa);
    });
    const acrescentar = lado(p, p.usuarioId, async (x) => {
      await novoNivel(p, 3, x);
      await x.query(conferirJa);
    });
    expect(await emCorridaComoApp(tirar, acrescentar)).toMatchObject(RECUSA.semNiveis);
    const { rows } = await dono.query(`select ordem from regra_niveis where regra_id = $1`, [p.regra.id]);
    expect(rows).toEqual([{ ordem: 1 }]);
  });
});
