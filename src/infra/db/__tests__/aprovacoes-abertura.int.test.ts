// S5.2 · migrations 07 aprovacoes e 07b aprovacoes_protecoes (docs/04 P12; D60, D61; RN-08, RN-12):
// como a solicitação nasce. Pendente no nível 1, uma por título, número seguinte, só em título a
// pagar, com o retrato igual ao da regra viva e ativa (A1) e o motivo coerente com o histórico (B1);
// no COMMIT, título e solicitação contam a mesma história.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import {
  cenaAprovada,
  cenaDeAprovacao,
  cenaRejeitada,
  na,
  NO_NIVEL_1,
  type Pessoas,
  pessoasDaAprovacao,
  RECUSA,
  sessaoDe,
  situacaoDe,
} from './cena-de-aprovacao.js';
import {
  inserirRegra,
  inserirSolicitacao,
  mudarSolicitacao,
  type NovaSolicitacao,
  porPessoas,
} from './cenario-de-aprovacoes.js';
import { comoApp, comoDonoEmTransacao, dono, encerrarPools, type Executor } from './cenario-de-cadastros.js';
import { inserirSemSolicitacao, inserirTituloDa } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

const emAprovacao = (
  p: Pessoas,
): { organizacaoId: string; pessoaId: string; criadoPor: string; status: string } => ({
  organizacaoId: p.organizacaoId,
  pessoaId: p.pessoaId,
  criadoPor: p.usuarioId,
  status: 'aguardando_aprovacao',
});

/** Título novo e a solicitação dele, na mesma transação, como o criador. */
async function criar(
  p: Pessoas,
  solicitacao: Partial<NovaSolicitacao>,
  titulo: { readonly status?: string; readonly tipo?: string } = {},
): Promise<string> {
  const { organizacaoId, regra } = p;
  let id = '';
  await na(p, p.usuarioId, async (c) => {
    ({ id } = await inserirSemSolicitacao({ ...emAprovacao(p), ...titulo }, c));
    await inserirSolicitacao({ organizacaoId, tituloId: id, regra, ...solicitacao }, c);
  });
  return id;
}

/** O mesmo, com o texto do JSON dos níveis escolhido (o que o tipo não deixa escrever). */
async function criarComNiveis(p: Pessoas, niveis: string): Promise<void> {
  await na(p, p.usuarioId, async (c) => {
    const { id: tituloId } = await inserirSemSolicitacao(emAprovacao(p), c);
    await c.query(
      `insert into solicitacoes_aprovacao (id, organizacao_id, titulo_id, numero, regra_id, regra_snapshot,
                                           motivo, nivel_atual, status)
       values ($1, $2, $3, 1, $4::uuid, jsonb_build_object('id', $4::uuid, 'niveis', $5::jsonb),
               'criacao', 1, 'pendente')`,
      [randomUUID(), p.organizacaoId, tituloId, p.regra.id, niveis],
    );
  });
}

describe('abertura da solicitação (D60 a)', () => {
  it('RN-08: título e solicitação na mesma transação → em aprovação, no nível 1', async () => {
    const p = await pessoasDaAprovacao();
    expect(await situacaoDe(await criar(p, {}))).toEqual(NO_NIVEL_1);
  });

  it('RN-08: aguardando_aprovacao sem solicitação → o INSERT passa e o COMMIT recusa (app, sistema e dono)', async () => {
    const p = await pessoasDaAprovacao();
    let inseridos = 0;
    const so = async (c: Executor): Promise<void> => {
      await inserirSemSolicitacao(emAprovacao(p), c);
      inseridos += 1;
    };
    await expect(comoApp(sessaoDe(p, p.usuarioId), so)).rejects.toMatchObject(RECUSA.incoerente);
    await expect(comoApp({ sistema: true }, so)).rejects.toMatchObject(RECUSA.incoerente);
    await expect(comoDonoEmTransacao(so)).rejects.toMatchObject({
      ...RECUSA.incoerente,
      detail: 'título aguardando_aprovacao, última solicitação nenhuma',
    });
    expect(inseridos).toBe(3);
  });

  it('D60: pendente em título aberto → recusada no COMMIT', async () => {
    const p = await pessoasDaAprovacao();
    await expect(criar(p, {}, { status: 'aberto' })).rejects.toMatchObject(RECUSA.incoerente);
  });

  it('D61 a: título a receber não passa por aprovação', async () => {
    const p = await pessoasDaAprovacao();
    await expect(criar(p, {}, { tipo: 'receber' })).rejects.toMatchObject(RECUSA.soPagar);
  });

  it('D60: uma pendente por título (23505)', async () => {
    const c = await cenaDeAprovacao();
    const segunda = na(c, c.usuarioId, async (x) =>
      inserirSolicitacao({ ...c, numero: 2, motivo: 'alteracao' }, x),
    );
    await expect(segunda).rejects.toMatchObject({
      code: '23505',
      constraint: 'solicitacoes_aprovacao_pendente_uk',
    });
    expect(await situacaoDe(c.tituloId)).toEqual(NO_NIVEL_1);
  });

  it.each([3, 9])('D60: número %i depois do 1 → recusado (a última é a de maior número)', async (numero) => {
    const c = await cenaDeAprovacao();
    const pulando = na(c, c.usuarioId, async (x) => {
      await mudarSolicitacao(c.solicitacaoId, `status = 'substituida'`, x);
      await inserirSolicitacao({ ...c, numero, motivo: 'alteracao' }, x);
    });
    await expect(pulando).rejects.toMatchObject(RECUSA.numero);
  });

  it.each([
    { status: 'aprovada', nivelAtual: 1 },
    { status: 'rejeitada', nivelAtual: 1 },
    { status: 'dispensada', nivelAtual: 1 },
    { status: 'pendente', nivelAtual: 2 },
  ])('RN-08: com regra não nasce $status no nível $nivelAtual (app e dono)', async (dados) => {
    const p = await pessoasDaAprovacao();
    await expect(criar(p, dados)).rejects.toMatchObject(RECUSA.nascePendente);
    const tituloId = await inserirTituloDa(p);
    await expect(inserirSolicitacao({ ...p, tituloId, ...dados })).rejects.toMatchObject(
      RECUSA.nascePendente,
    );
  });
});

describe('o retrato é o da regra viva e ativa (A1, D60 b)', () => {
  it.each<[string, (p: Pessoas) => readonly object[]]>([
    ['um nível a menos', (p) => p.regra.niveis.slice(0, 1)],
    ['mínimo menor', (p) => p.regra.niveis.map((n) => ({ ...n, aprovacoesMinimas: 1 }))],
    ['um cúmplice no lugar dos nomeados', (p) => [porPessoas(1, 1, [p.davi])]],
    [
      'pessoas em outra ordem',
      (p) => p.regra.niveis.map((n) => ({ ...n, usuarioIds: [...n.usuarioIds].reverse() })),
    ],
    ['chave a mais no nível', (p) => p.regra.niveis.map((n) => ({ ...n, nome: 'Diretoria' }))],
    [
      'papel ausente em vez de null',
      (p) => p.regra.niveis.map((n) => ({ ...n, papel: n.papel ?? undefined })),
    ],
  ])('RN-08: retrato com %s → recusado', async (_caso, niveis) => {
    const p = await pessoasDaAprovacao();
    await expect(criarComNiveis(p, JSON.stringify(niveis(p)))).rejects.toMatchObject(RECUSA.outroRetrato);
  });

  const nivel = (troca: object): string =>
    JSON.stringify([{ ordem: 1, aprovacoesMinimas: 1, usuarioIds: [], papel: 'aprovador', ...troca }]);

  it.each<[string, string]>([
    ['sem níveis', '[]'],
    ['níveis que não são lista', '{}'],
    ['nível que não é objeto', '[7]'],
    ['mínimo em texto', nivel({ aprovacoesMinimas: '1' })],
    ['mínimo zero', nivel({ aprovacoesMinimas: 0 })],
    ['mínimo quebrado', nivel({ aprovacoesMinimas: 1.5 })],
    ['ordem começando em 2', nivel({ ordem: 2 })],
    ['papel inexistente', nivel({ papel: 'dono' })],
    ['ninguém no nível', nivel({ papel: null })],
    ['pessoas e papel juntos', nivel({ usuarioIds: ['x'] })],
    ['pessoa repetida', nivel({ usuarioIds: ['x', 'x'], papel: null })],
    ['mínimo maior que as pessoas', nivel({ aprovacoesMinimas: 2, usuarioIds: ['x'], papel: null })],
  ])('retrato malformado: %s → 23514', async (_caso, niveis) => {
    const p = await pessoasDaAprovacao();
    await expect(criarComNiveis(p, niveis)).rejects.toMatchObject(RECUSA.retratoInvalido);
  });

  it.each(['1.0', '"1"', 'null'])(
    'A1: ordem escrita como %s → recusada na abertura (não trava a decisão depois; 07c)',
    async (ordem) => {
      const p = await pessoasDaAprovacao();
      const niveis = JSON.stringify(p.regra.niveis).replace('"ordem":1', `"ordem":${ordem}`);
      await expect(criarComNiveis(p, niveis)).rejects.toMatchObject(RECUSA.retratoInvalido);
    },
  );

  it('A1: regra inativa não abre solicitação', async () => {
    const p = await pessoasDaAprovacao();
    const inativa = await inserirRegra({ ...p, niveis: p.regra.niveis, ativo: false });
    await expect(criar(p, { regra: inativa })).rejects.toMatchObject(RECUSA.outroRetrato);
  });

  it('D60 b: desativar a regra e trocar os níveis dela não muda a pendente', async () => {
    const c = await cenaDeAprovacao();
    await na(c, c.usuarioId, async (x) => {
      await x.query(`update regras_aprovacao set ativo = false where id = $1`, [c.regra.id]);
      await x.query(`delete from regra_niveis where regra_id = $1 and ordem = 2`, [c.regra.id]);
    });
    const { rows } = await dono.query(
      `select status, regra_snapshot -> 'niveis' as niveis from solicitacoes_aprovacao where id = $1`,
      [c.solicitacaoId],
    );
    expect(rows).toEqual([{ status: 'pendente', niveis: c.regra.niveis }]);
  });

  it('A1: retrato com o id de outra regra → CHECK', async () => {
    const p = await pessoasDaAprovacao();
    const outra = await inserirRegra({ ...p, niveis: p.regra.niveis });
    await expect(
      dono.query(
        `insert into solicitacoes_aprovacao (id, organizacao_id, titulo_id, numero, regra_id, regra_snapshot,
                                             motivo, nivel_atual, status)
         values ($1, $2, $3, 1, $4, $5, 'criacao', 1, 'pendente')`,
        [randomUUID(), p.organizacaoId, await inserirTituloDa(p), p.regra.id, JSON.stringify(outra)],
      ),
    ).rejects.toMatchObject({ code: '23514', constraint: 'solicitacoes_aprovacao_retrato_ck' });
  });

  it('regra ou título de outra empresa → FK composta', async () => {
    const p = await pessoasDaAprovacao();
    const outra = await pessoasDaAprovacao();
    await expect(criar(p, { regra: outra.regra })).rejects.toMatchObject({
      code: '23503',
      constraint: 'solicitacoes_aprovacao_regra_fk',
    });
    const tituloId = await inserirTituloDa(outra);
    await expect(inserirSolicitacao({ ...p, tituloId })).rejects.toMatchObject({
      code: '23503',
      constraint: 'solicitacoes_aprovacao_titulo_fk',
    });
  });
});

describe('motivo coerente com o histórico (B1)', () => {
  it.each(['criacao', 'reenvio', 'reaplicacao'])(
    'aprovado: solicitação 2 por %s → recusada',
    async (motivo) => {
      const c = await cenaAprovada();
      await expect(
        na(c, c.usuarioId, async (x) => inserirSolicitacao({ ...c, numero: 2, motivo }, x)),
      ).rejects.toMatchObject(RECUSA.motivo);
    },
  );

  it.each(['criacao', 'alteracao', 'reaplicacao'])(
    'RN-12: rejeitado: solicitação 2 por %s → recusada (só reenvio)',
    async (motivo) => {
      const c = await cenaRejeitada();
      await expect(
        na(c, c.usuarioId, async (x) => inserirSolicitacao({ ...c, numero: 2, motivo }, x)),
      ).rejects.toMatchObject(RECUSA.motivo);
    },
  );

  it('excesso_na_baixa sem parcela → CHECK (08d)', async () => {
    const c = await cenaRejeitada();
    await expect(
      na(c, c.usuarioId, async (x) => inserirSolicitacao({ ...c, numero: 2, motivo: 'excesso_na_baixa' }, x)),
    ).rejects.toMatchObject({ code: '23514', constraint: 'solicitacoes_aprovacao_excesso_ck' });
  });

  it.each(['reenvio', 'reaplicacao'])('primeira solicitação por %s → recusada', async (motivo) => {
    await expect(criar(await pessoasDaAprovacao(), { motivo })).rejects.toMatchObject(RECUSA.motivo);
  });

  it('motivo e status fora da lista → CHECK', async () => {
    await expect(criar(await pessoasDaAprovacao(), { motivo: 'outro' })).rejects.toMatchObject({
      code: '23514',
      constraint: 'solicitacoes_aprovacao_motivo_ck',
    });
    const c = await cenaDeAprovacao();
    await expect(mudarSolicitacao(c.solicitacaoId, `status = 'expirada'`)).rejects.toMatchObject({
      code: '23514',
      constraint: 'solicitacoes_aprovacao_status_ck',
    });
  });
});
