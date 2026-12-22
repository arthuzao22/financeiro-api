// S5.2 · migrations 07 e 07b (docs/04 P12; RN-08, RN-11, RN-12; D60 d, D61 d): a decisão. Só em nome
// próprio, só de quem é aprovador do nível atual, nunca do criador nem de quem fez edição sensível (D64 n), uma
// por pessoa, imutável; e o editor sensível é sempre quem está na sessão.
import { afterAll, describe, expect, it } from 'vitest';
import {
  APROVADO,
  carlaAprova,
  type Cena,
  cenaAprovada,
  cenaDeAprovacao,
  cenaRejeitada,
  editadoPor,
  irAoNivelDois,
  mudarTitulo,
  na,
  pessoasDaAprovacao,
  RECUSA,
  RLS,
  SEM_GRANT,
  sessaoDe,
  situacaoDe,
} from './cena-de-aprovacao.js';
import {
  criarMembro,
  decidir,
  mudarSolicitacao,
  type NovaDecisao,
  porPessoas,
  vincular,
} from './cenario-de-aprovacoes.js';
import { comoApp, criarUsuario, dono, encerrarPools, type Executor } from './cenario-de-cadastros.js';

afterAll(async () => {
  await encerrarPools();
});

/** A pessoa decide na própria sessão. */
async function decide(c: Cena, usuarioId: string, dados: Partial<NovaDecisao> = {}): Promise<void> {
  await na(c, usuarioId, async (x) => decidir({ ...c, usuarioId, ...dados }, x));
}

async function decisoesDa(solicitacaoId: string): Promise<unknown[]> {
  const { rows } = await dono.query<Record<string, unknown>>(
    `select usuario_id, nivel, decisao from aprovacao_decisoes where solicitacao_id = $1 order by created_at`,
    [solicitacaoId],
  );
  return rows;
}

describe('segregação (RN-08, D60 d)', () => {
  it('RN-08: o criador não decide, mesmo nomeado no nível (app e dono)', async () => {
    const c = await cenaDeAprovacao();
    await expect(decide(c, c.usuarioId)).rejects.toMatchObject(RECUSA.criador);
    await expect(decidir({ ...c, usuarioId: c.usuarioId })).rejects.toMatchObject(RECUSA.criador);
    expect(await decisoesDa(c.solicitacaoId)).toEqual([]);
  });

  it('D64 n: nenhum dos que editaram decide, nem quem editou antes do último', async () => {
    const c = await cenaDeAprovacao();
    await na(c, c.ana, async (x) => mudarTitulo(c.tituloId, editadoPor(c.ana), x));
    await expect(decide(c, c.ana)).rejects.toMatchObject(RECUSA.editor);
    await na(c, c.bia, async (x) => mudarTitulo(c.tituloId, editadoPor(c.bia), x));
    await expect(decide(c, c.bia)).rejects.toMatchObject(RECUSA.editor);
    await expect(decide(c, c.ana)).rejects.toMatchObject(RECUSA.editor);
    expect(await decisoesDa(c.solicitacaoId)).toEqual([]);
  });

  it('D60 d: quem aprovou e depois editou sem reiniciar o ciclo barra a abertura do título', async () => {
    const c = await cenaDeAprovacao();
    await irAoNivelDois(c);
    await na(c, c.ana, async (x) => mudarTitulo(c.tituloId, editadoPor(c.ana), x));
    const abrindo = na(c, c.carla, async (x) => {
      await carlaAprova(c, x);
      await mudarTitulo(c.tituloId, APROVADO, x);
    });
    await expect(abrindo).rejects.toMatchObject(RECUSA.impedido);
    expect((await situacaoDe(c.tituloId)).titulo).toBe('aguardando_aprovacao');
  });

  it('D60 d: o editor é o usuário da sessão, não se apaga e não nasce com o título', async () => {
    const c = await cenaDeAprovacao();
    const editar = async (sql: string): Promise<void> =>
      na(c, c.davi, async (x) => mudarTitulo(c.tituloId, sql, x));
    await expect(editar(editadoPor(c.ana))).rejects.toMatchObject(RECUSA.editorDaSessao);
    await editar(editadoPor(c.davi));
    await expect(editar(`editores_sensiveis = '{}'`)).rejects.toMatchObject(RECUSA.editorDaSessao);
    await expect(
      dono.query(
        `insert into titulos (id, organizacao_id, tipo, pessoa_id, descricao, competencia, valor_total,
                              status, criado_por, editores_sensiveis)
         values (gen_random_uuid(), $1, 'pagar', $2, 'Aluguel', '2026-12-01', 100, 'aberto', $3, array[$3::uuid])`,
        [c.organizacaoId, c.pessoaId, c.usuarioId],
      ),
    ).rejects.toMatchObject(RECUSA.nasceComEditor);
  });

  it('D64 n: nem o sistema nem o dono gravam outra pessoa; o sistema, na sessão dela, grava', async () => {
    const c = await cenaDeAprovacao();
    const comoAna = async (x: Executor): Promise<void> => mudarTitulo(c.tituloId, editadoPor(c.ana), x);
    await expect(comoAna(dono)).rejects.toMatchObject(RECUSA.editorDaSessao);
    for (const usuarioId of [undefined, c.davi]) {
      const contexto = { sistema: true, ...(usuarioId === undefined ? {} : { usuarioId }) };
      await expect(comoApp(contexto, comoAna)).rejects.toMatchObject(RECUSA.editorDaSessao);
    }
    await comoApp({ sistema: true, usuarioId: c.ana }, comoAna);
    await expect(decide(c, c.ana)).rejects.toMatchObject(RECUSA.editor);
  });
});

describe('quem é aprovador do nível (RN-08, D60 a)', () => {
  it('fora do nível → recusado, inclusive quem só aprova o nível seguinte', async () => {
    const c = await cenaDeAprovacao();
    await expect(decide(c, c.davi)).rejects.toMatchObject(RECUSA.foraDoNivel);
    await expect(decide(c, c.carla)).rejects.toMatchObject(RECUSA.foraDoNivel);
  });

  it('nível diferente do atual, à frente ou já cumprido → recusado', async () => {
    const c = await cenaDeAprovacao();
    await expect(decide(c, c.carla, { nivel: 2 })).rejects.toMatchObject(RECUSA.outroNivel);
    await irAoNivelDois(c);
    await expect(decide(c, c.carla, { nivel: 1 })).rejects.toMatchObject(RECUSA.outroNivel);
    await expect(decide(c, c.carla, { nivel: 2 })).resolves.toBeUndefined();
  });

  it('nomeada com vínculo suspenso → recusada', async () => {
    const c = await cenaDeAprovacao();
    await comoApp({ sistema: true }, async (x) =>
      x.query(
        `update organizacao_usuarios set status = 'suspenso' where organizacao_id = $1 and usuario_id = $2`,
        [c.organizacaoId, c.ana],
      ),
    );
    await expect(decide(c, c.ana)).rejects.toMatchObject(RECUSA.foraDoNivel);
  });

  it('por papel vale o papel de agora: quem entrou no papel depois da abertura decide', async () => {
    const c = await cenaDeAprovacao();
    await irAoNivelDois(c);
    await expect(decide(c, c.davi, { nivel: 2 })).rejects.toMatchObject(RECUSA.foraDoNivel);
    const nova = await criarMembro(c.organizacaoId, 'aprovador');
    await expect(decide(c, nova, { nivel: 2 })).resolves.toBeUndefined();
  });

  it('sem vínculo com a empresa → FK, até para o dono', async () => {
    const c = await cenaDeAprovacao();
    await expect(decidir({ ...c, usuarioId: await criarUsuario() })).rejects.toMatchObject({
      code: '23503',
      constraint: 'aprovacao_decisoes_vinculo_fk',
    });
  });
});

describe('uma decisão por pessoa, em solicitação pendente (RN-08, RN-12)', () => {
  it('RN-08: a mesma pessoa de novo → 23505, inclusive para mudar de ideia', async () => {
    const c = await cenaDeAprovacao();
    await decide(c, c.ana);
    for (const decisao of ['aprovar', 'rejeitar']) {
      await expect(decide(c, c.ana, { decisao })).rejects.toMatchObject({
        code: '23505',
        constraint: 'aprovacao_decisoes_pessoa_uk',
      });
    }
    expect(await decisoesDa(c.solicitacaoId)).toEqual([{ usuario_id: c.ana, nivel: 1, decisao: 'aprovar' }]);
  });

  it('RN-08: nem no nível seguinte a mesma pessoa decide de novo', async () => {
    const c = await cenaDeAprovacao((g) => [porPessoas(1, 1, [g.ana]), porPessoas(2, 1, [g.ana, g.bia])]);
    await na(c, c.ana, async (x) => {
      await decidir({ ...c, usuarioId: c.ana }, x);
      await mudarSolicitacao(c.solicitacaoId, 'nivel_atual = 2', x);
    });
    await expect(decide(c, c.ana, { nivel: 2 })).rejects.toMatchObject({ code: '23505' });
  });

  it('D61 d: depois de uma rejeição, ou com a solicitação encerrada, ninguém mais decide', async () => {
    const c = await cenaDeAprovacao();
    await decide(c, c.ana, { decisao: 'rejeitar' });
    await expect(decide(c, c.bia)).rejects.toMatchObject(RECUSA.naoPendente);
    const rejeitada = await cenaRejeitada();
    await expect(decide(rejeitada, rejeitada.bia)).rejects.toMatchObject(RECUSA.naoPendente);
    const aprovada = await cenaAprovada();
    const outro = await criarMembro(aprovada.organizacaoId, 'aprovador');
    await expect(decide(aprovada, outro, { nivel: 2 })).rejects.toMatchObject(RECUSA.naoPendente);
  });

  it('RN-12: rejeitar exige justificativa; decisão só aprovar ou rejeitar', async () => {
    const c = await cenaDeAprovacao();
    for (const justificativa of [null, '', '  \t']) {
      await expect(decide(c, c.ana, { decisao: 'rejeitar', justificativa })).rejects.toMatchObject({
        code: '23514',
        constraint: 'aprovacao_decisoes_justificativa_ck',
      });
    }
    await expect(decide(c, c.ana, { decisao: 'abster' })).rejects.toMatchObject({
      code: '23514',
      constraint: 'aprovacao_decisoes_decisao_ck',
    });
  });
});

describe('a decisão é da própria pessoa (RN-11, RLS)', () => {
  it('RN-08: em nome de outro → RLS', async () => {
    const c = await cenaDeAprovacao();
    await expect(na(c, c.ana, async (x) => decidir({ ...c, usuarioId: c.bia }, x))).rejects.toThrow(RLS);
  });

  it('RN-11: nem o sistema, nem o suporte, nem somente leitura, nem outra empresa decidem', async () => {
    const c = await cenaDeAprovacao();
    const outra = await pessoasDaAprovacao();
    await vincular(outra.organizacaoId, c.ana);
    const contextos = [
      { sistema: true },
      sessaoDe(c, c.ana, { sistema: true }),
      sessaoDe(c, c.ana, { somenteLeitura: true }),
      { admin: true, usuarioId: c.ana },
      sessaoDe(outra, c.ana),
    ];
    for (const contexto of contextos) {
      await expect(comoApp(contexto, async (x) => decidir({ ...c, usuarioId: c.ana }, x))).rejects.toThrow(
        RLS,
      );
    }
    expect(await decisoesDa(c.solicitacaoId)).toEqual([]);
  });
});

describe('aprovacao_decisoes é imutável (RN-08)', () => {
  it.each([
    [
      'UPDATE',
      `update aprovacao_decisoes set decisao = 'aprovar', justificativa = null where solicitacao_id = $1`,
    ],
    ['DELETE', `delete from aprovacao_decisoes where solicitacao_id = $1`],
  ])('%s recusado: GRANT para a aplicação, gatilho para o dono', async (operacao, sql) => {
    const c = await cenaRejeitada();
    const rodar = async (x: Executor): Promise<unknown> => x.query(sql, [c.solicitacaoId]);
    await expect(na(c, c.ana, rodar)).rejects.toThrow(SEM_GRANT);
    await expect(comoApp({ sistema: true }, rodar)).rejects.toThrow(SEM_GRANT);
    await expect(rodar(dono)).rejects.toMatchObject({
      code: '42501',
      message: `tabela aprovacao_decisoes é imutável: ${operacao} não permitido`,
    });
    expect(await decisoesDa(c.solicitacaoId)).toEqual([{ usuario_id: c.ana, nivel: 1, decisao: 'rejeitar' }]);
  });

  it('TRUNCATE recusado até para o dono', async () => {
    await expect(dono.query('truncate aprovacao_decisoes')).rejects.toMatchObject({
      code: '42501',
      message: 'tabela aprovacao_decisoes é imutável: TRUNCATE não permitido',
    });
  });
});
