// S5.5a · migration 07d aprovacoes_editores_sensiveis (docs/04 P12; D64 n, RN-08): quem fez edição
// sensível desde a última aprovação (ou desde a criação) não aprova nem rejeita. A lista só cresce com o
// usuário da sessão, recomeça na primeira edição depois da aprovação e não zera em mais nada.
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ABERTO,
  APROVADO,
  cancelarNa,
  type Cena,
  cenaAprovada,
  cenaDeAprovacao,
  cenaRejeitada,
  editadoPor,
  EM_APROVACAO,
  irAoNivelDois,
  LIQUIDADO,
  mudarTitulo,
  mudarTotal,
  na,
  RECUSA,
  SEM_GRANT,
  situacaoDe,
} from './cena-de-aprovacao.js';
import { decidir, inserirSolicitacao, mudarSolicitacao, type NovaDecisao } from './cenario-de-aprovacoes.js';
import { comoApp, dono, encerrarPools } from './cenario-de-cadastros.js';
import { baixarTodas, estornarTodas } from './cenario-de-baixas.js';
import { cancelarTitulo, inserirTituloDa } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

async function editoresDe(tituloId: string): Promise<string[]> {
  const { rows } = await dono.query<{ editores: string[] }>(
    `select editores_sensiveis::text[] as editores from titulos where id = $1`,
    [tituloId],
  );
  return rows[0]?.editores ?? [];
}

/** O UPDATE do título na sessão da pessoa; `mudanca` é o SET. */
const mudando = async (c: Cena, usuarioId: string, mudanca: string): Promise<void> =>
  na(c, usuarioId, async (x) => mudarTitulo(c.tituloId, mudanca, x));

const editar = async (c: Cena, usuarioId: string): Promise<void> =>
  mudando(c, usuarioId, editadoPor(usuarioId));

/** Edita o aprovado e o leva de novo à aprovação (solicitação 2), como a S5.4b. */
async function editarEReabrir(c: Cena, usuarioId: string): Promise<string> {
  let solicitacaoId = '';
  await na(c, usuarioId, async (x) => {
    const extra = `aprovado_em = null, ${editadoPor(usuarioId)}`;
    await mudarTotal(c.tituloId, { valor: '900.00', extra }, x);
    solicitacaoId = await inserirSolicitacao({ ...c, numero: 2, motivo: 'alteracao' }, x);
    await mudarTitulo(c.tituloId, `status = 'aguardando_aprovacao'`, x);
  });
  return solicitacaoId;
}

const decide = async (c: Cena, usuarioId: string, dados: Partial<NovaDecisao> = {}): Promise<void> =>
  na(c, usuarioId, async (x) => decidir({ ...c, usuarioId, ...dados }, x));

describe('quem entra na lista e quem ela impede (D64 n, RN-08)', () => {
  it.each(['aprovar', 'rejeitar'])('Ana e depois Bia editam: nenhuma das duas pode %s', async (decisao) => {
    const c = await cenaDeAprovacao();
    await editar(c, c.ana);
    await editar(c, c.bia);
    expect(await editoresDe(c.tituloId)).toEqual([c.ana, c.bia]);
    for (const pessoa of [c.ana, c.bia]) {
      await expect(decide(c, pessoa, { decisao })).rejects.toMatchObject(RECUSA.editor);
      await expect(decidir({ ...c, usuarioId: pessoa, decisao })).rejects.toMatchObject(RECUSA.editor);
    }
  });

  it('a mesma pessoa duas vezes não repete; edição não sensível não entra', async () => {
    const c = await cenaDeAprovacao();
    await editar(c, c.ana);
    await editar(c, c.davi);
    await editar(c, c.ana);
    await mudando(c, c.bia, `descricao = 'Aluguel de dezembro', editores_sensiveis = editores_sensiveis`);
    expect(await editoresDe(c.tituloId)).toEqual([c.ana, c.davi]);
    await expect(decide(c, c.bia)).resolves.toBeUndefined();
  });

  it('título aberto que nunca foi aprovado acumula desde a criação', async () => {
    const base = await cenaDeAprovacao();
    const c = { ...base, tituloId: await inserirTituloDa(base) };
    await editar(c, c.ana);
    await editar(c, c.bia);
    expect(await editoresDe(c.tituloId)).toEqual([c.ana, c.bia]);
  });

  it('Ana aprova e depois ela e Davi editam sem reiniciar: a abertura é barrada, mesmo não sendo a última', async () => {
    const c = await cenaDeAprovacao();
    await irAoNivelDois(c);
    await editar(c, c.ana);
    await editar(c, c.davi);
    const abrindo = na(c, c.carla, async (x) => {
      await decidir({ ...c, usuarioId: c.carla, nivel: 2 }, x);
      await mudarSolicitacao(c.solicitacaoId, `status = 'aprovada'`, x);
      await mudarTitulo(c.tituloId, APROVADO, x);
    });
    await expect(abrindo).rejects.toMatchObject(RECUSA.impedido);
  });
});

describe('quando a lista recomeça', () => {
  /** Davi e o criador editam, os dois níveis aprovam e o título abre com a lista intacta. */
  async function aprovadaComEditores(): Promise<Cena> {
    const c = await cenaDeAprovacao();
    await editar(c, c.davi);
    await editar(c, c.usuarioId);
    await irAoNivelDois(c);
    await na(c, c.carla, async (x) => {
      await decidir({ ...c, usuarioId: c.carla, nivel: 2 }, x);
      await mudarSolicitacao(c.solicitacaoId, `status = 'aprovada'`, x);
      await mudarTitulo(c.tituloId, APROVADO, x);
    });
    return c;
  }

  it('a aprovação não zera; a primeira edição sensível depois dela, sim, só com quem editou', async () => {
    const c = await aprovadaComEditores();
    expect(await editoresDe(c.tituloId)).toEqual([c.davi, c.usuarioId]);
    await editarEReabrir(c, c.ana);
    expect(await editoresDe(c.tituloId)).toEqual([c.ana]);
  });

  it('quem editou antes da aprovação volta a decidir; quem editou depois, não', async () => {
    const c = await cenaAprovada();
    const primeira = { ...c, solicitacaoId: await editarEReabrir(c, c.ana) };
    await expect(decide(primeira, c.ana)).rejects.toMatchObject(RECUSA.editor);
    await expect(decide(primeira, c.bia)).resolves.toBeUndefined();
    await editar(c, c.bia);
    expect(await editoresDe(c.tituloId)).toEqual([c.ana, c.bia]);
  });

  it('aprovado que sai de toda regra: a edição seguinte soma, porque ninguém aprovou de novo', async () => {
    const c = await cenaAprovada();
    const extra = `aprovado_em = null, ${editadoPor(c.ana)}`;
    await na(c, c.ana, async (x) => mudarTotal(c.tituloId, { valor: '50.00', extra }, x));
    await editar(c, c.bia);
    expect(await editoresDe(c.tituloId)).toEqual([c.ana, c.bia]);
  });

  it('edição não sensível de aprovado não mexe na lista nem na aprovação', async () => {
    const c = await aprovadaComEditores();
    await mudando(
      c,
      c.ana,
      `descricao = 'Outra', aprovado_em = aprovado_em, editores_sensiveis = editores_sensiveis`,
    );
    expect(await editoresDe(c.tituloId)).toEqual([c.davi, c.usuarioId]);
    expect(await situacaoDe(c.tituloId)).toMatchObject({ titulo: 'aberto', aprovado: true });
  });

  it('rejeitar, reenviar, substituir e dispensar não zeram', async () => {
    const c = await cenaDeAprovacao();
    await editar(c, c.davi);
    await na(c, c.ana, async (x) => {
      await decidir({ ...c, usuarioId: c.ana, decisao: 'rejeitar' }, x);
      await mudarSolicitacao(c.solicitacaoId, `status = 'rejeitada'`, x);
      await mudarTitulo(c.tituloId, `status = 'rejeitado'`, x);
    });
    expect(await editoresDe(c.tituloId)).toEqual([c.davi]);
    await na(c, c.usuarioId, async (x) => {
      const reenvio = await inserirSolicitacao({ ...c, numero: 2, motivo: 'reenvio' }, x);
      await mudarTitulo(c.tituloId, `status = 'aguardando_aprovacao'`, x);
      await mudarSolicitacao(reenvio, `status = 'substituida'`, x);
      const reaplicada = await inserirSolicitacao({ ...c, numero: 3, motivo: 'reaplicacao' }, x);
      await mudarSolicitacao(reaplicada, `status = 'dispensada'`, x);
      await mudarTitulo(c.tituloId, ABERTO, x);
    });
    expect(await editoresDe(c.tituloId)).toEqual([c.davi]);
  });
});

describe('o que o banco recusa', () => {
  it('apagar, tirar alguém, trocar, reordenar, repetir ou pôr outra pessoa', async () => {
    const c = await cenaDeAprovacao();
    await editar(c, c.ana);
    await editar(c, c.bia);
    const listas = [
      [],
      [c.ana],
      [c.bia],
      [c.bia, c.ana],
      [c.davi],
      [c.ana, c.bia, c.bia],
      [c.ana, c.bia, c.carla],
      [c.davi, c.ana, c.bia],
      [c.ana, c.bia, c.davi, c.davi],
    ];
    for (const lista of listas) {
      await expect(mudando(c, c.davi, `editores_sensiveis = '{${lista.join(',')}}'`)).rejects.toMatchObject(
        RECUSA.editorDaSessao,
      );
    }
    await expect(mudando(c, c.davi, `editores_sensiveis = '{NULL}'`)).rejects.toMatchObject(
      RECUSA.editorDaSessao,
    );
    expect(await editoresDe(c.tituloId)).toEqual([c.ana, c.bia]);
  });

  it('com aprovado_em, somar em vez de recomeçar → recusado', async () => {
    const c = await cenaDeAprovacao();
    await editar(c, c.davi);
    await irAoNivelDois(c);
    await na(c, c.carla, async (x) => {
      await decidir({ ...c, usuarioId: c.carla, nivel: 2 }, x);
      await mudarSolicitacao(c.solicitacaoId, `status = 'aprovada'`, x);
      await mudarTitulo(c.tituloId, APROVADO, x);
    });
    const somando = `aprovado_em = null, editores_sensiveis = array_append(editores_sensiveis, '${c.ana}')`;
    await expect(mudando(c, c.ana, somando)).rejects.toMatchObject(RECUSA.editorDaSessao);
  });

  it('tirar aprovado_em sem registrar o editor → recusado (app, sistema e dono)', async () => {
    const c = await cenaAprovada();
    const tirar = async (x: Parameters<typeof mudarTitulo>[2]): Promise<void> =>
      mudarTitulo(c.tituloId, 'aprovado_em = null', x);
    await expect(na(c, c.ana, tirar)).rejects.toMatchObject(RECUSA.tiraSemEditor);
    await expect(comoApp({ sistema: true }, tirar)).rejects.toMatchObject(RECUSA.tiraSemEditor);
    await expect(tirar(dono)).rejects.toMatchObject(RECUSA.tiraSemEditor);
    expect((await situacaoDe(c.tituloId)).aprovado).toBe(true);
  });

  it('voltar a aguardando com a solicitação aberta, mas sem o editor → recusado', async () => {
    const c = await cenaAprovada();
    const voltando = na(c, c.ana, async (x) => {
      await inserirSolicitacao({ ...c, numero: 2, motivo: 'alteracao' }, x);
      await mudarTitulo(c.tituloId, EM_APROVACAO, x);
    });
    await expect(voltando).rejects.toMatchObject(RECUSA.tiraSemEditor);
  });

  it('cancelar, liquidar e estornar não pedem editor', async () => {
    const c = await cenaAprovada();
    await na(c, c.ana, async (x) => {
      await baixarTodas(c.tituloId, x);
      await mudarTitulo(c.tituloId, LIQUIDADO, x);
    });
    await na(c, c.ana, async (x) => {
      await estornarTodas(c.tituloId, x);
      await mudarTitulo(c.tituloId, ABERTO, x);
    });
    await na(c, c.ana, async (x) => cancelarNa(c.tituloId, x, ', aprovado_em = null'));
    expect(await editoresDe(c.tituloId)).toEqual([]);
    const r = await cenaRejeitada();
    await expect(na(r, r.ana, async (x) => cancelarNa(r.tituloId, x))).resolves.toBeUndefined();
  });

  it('GRANT só na coluna nova, e a antiga não existe mais', async () => {
    const c = await cenaDeAprovacao();
    await expect(mudando(c, c.ana, `criado_por = '${c.ana}'`)).rejects.toThrow(SEM_GRANT);
    const { rows } = await dono.query<{ coluna: string }>(
      `select column_name as coluna from information_schema.columns
        where table_name = 'titulos' and column_name in ('edicao_sensivel_por', 'editores_sensiveis')`,
    );
    expect(rows).toEqual([{ coluna: 'editores_sensiveis' }]);
  });
});

describe('backfill da 07d', () => {
  it('o último editor vira a lista; sem editor fica vazia; cancelado não é tocado e não barra', async () => {
    const c = await cenaDeAprovacao();
    const semEditor = await inserirTituloDa(c);
    const cancelado = await inserirTituloDa(c);
    await cancelarTitulo(cancelado);
    const migration = readFileSync(
      new URL(
        '../../../../prisma/migrations/20261222132306_aprovacoes_editores_sensiveis/migration.sql',
        import.meta.url,
      ),
      'utf8',
    ).replace(/^(BEGIN|COMMIT);$/gm, '');
    const conexao = await dono.connect();
    try {
      // A forma de antes (coluna da 07 e um gatilho com o mesmo nome), só dentro desta transação.
      await conexao.query('begin');
      await conexao.query(`
        alter table titulos drop column editores_sensiveis cascade;
        alter table titulos add column edicao_sensivel_por uuid default '${c.davi}'
          constraint titulos_edicao_sensivel_por_fk references usuarios (id);
        create trigger titulos_aprovacao before insert on titulos
          for each row execute function titulos_aprovacao()`);
      await conexao.query(`update titulos set edicao_sensivel_por = null where id = $1`, [semEditor]);
      await conexao.query(migration);
      const { rows } = await conexao.query<{ id: string; editores: string[] }>(
        `select id, editores_sensiveis::text[] as editores from titulos where id = any($1)`,
        [[c.tituloId, semEditor, cancelado]],
      );
      expect(new Map(rows.map((linha) => [linha.id, linha.editores]))).toEqual(
        new Map([
          [c.tituloId, [c.davi]],
          [semEditor, []],
          [cancelado, []],
        ]),
      );
    } finally {
      await conexao.query('rollback');
      conexao.release();
    }
  });
});
