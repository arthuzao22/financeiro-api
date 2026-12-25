// S6.4e3 · as datas que liberam quem pediu o excesso são do relógio do banco (08d-5 e 08d-6; D74 d, D76 e, D77 g; RN-08): data
// falsa, no INSERT ou no UPDATE, não vale nem libera ninguém. E a lista de quem pediu começa no índice 1.
import { afterAll, describe, expect, it } from 'vitest';
import { editadoPor, mudarTitulo, na, RECUSA, SEM_GRANT, sessaoDe } from './cena-de-aprovacao.js';
import {
  aprovarPor,
  DUAS_DE_50,
  encerrarPor,
  envelhecer,
  naoDecide,
  pedir,
  type SemPedido,
  semPedido,
} from './cena-de-excesso.js';
import { comoApp, dono, encerrarPools, type Executor } from './cenario-de-cadastros.js';

afterAll(async () => {
  await encerrarPools();
});

const PASSADO = '2000-01-01T00:00:00Z';
const FUTURO = '2999-01-01T00:00:00Z';
const FALSAS = [PASSADO, FUTURO, 'infinity', '-infinity'];

type Tabela = 'solicitacoes_aprovacao' | 'parcelas';

/** Encerra ou cancela, com a data escolhida por quem escreve; devolve se ficou a hora da escrita, depois do now(). */
async function mudarDatando(
  alvo: { readonly tabela: Tabela; readonly id: string; readonly data: string; readonly status?: string },
  x: Executor,
): Promise<unknown> {
  const { rows } = await x.query(
    `update ${alvo.tabela} set status = $3, versao = versao + 1, updated_at = $2 where id = $1
     returning updated_at > now() and updated_at <= clock_timestamp() as "doBanco"`,
    [alvo.id, alvo.data, alvo.status ?? 'cancelada'],
  );
  return rows;
}

const DO_BANCO = [{ doBanco: true }];

/** Bia cancela a primeira parcela, com a data escolhida, e passa o valor para a outra; a data é a do banco? */
async function absorverDatando(c: SemPedido, data: string, x: Executor): Promise<unknown> {
  await mudarTitulo(c.tituloId, editadoPor(c.bia), x);
  const datada = await mudarDatando({ tabela: 'parcelas', id: c.parcelaId, data }, x);
  await x.query(`update parcelas set valor = 100.00, versao = versao + 1 where id = $1`, [c.outraParcelaId]);
  return datada;
}

/** Bia encerra o pedido, em outra transação, com data no passado. */
const encerrarNoPassado = async (c: SemPedido, id: string): Promise<void> =>
  na(c, c.bia, async (x) => mudarDatando({ tabela: 'solicitacoes_aprovacao', id, data: PASSADO }, x));

const naQueFicou = (c: SemPedido): SemPedido => ({ ...c, parcelaId: c.outraParcelaId });

/** Na parcela que ficou, Bia só consegue pedir com Ana na lista, e Ana não decide. */
async function anaSegueImpedida(c: SemPedido, numero = 3): Promise<void> {
  const nela = naQueFicou(c);
  await expect(pedir(nela, c.bia, { numero })).rejects.toMatchObject(RECUSA.solicitantes);
  const pedido = await pedir(nela, c.bia, { numero, solicitantes: [c.ana, c.bia] });
  await naoDecide(c, pedido, { quem: c.ana, por: RECUSA.quemPediu });
}

describe('INSERT da solicitação', () => {
  it('zflow_app envia todas as colunas, menos as datas e a queda do teto', async () => {
    const { rows } = await dono.query(
      `select column_name as coluna from information_schema.columns
        where table_schema = 'public' and table_name = 'solicitacoes_aprovacao'
          and not has_column_privilege('zflow_app', 'public.solicitacoes_aprovacao', column_name, 'INSERT')
        order by 1`,
    );
    expect(rows).toEqual([
      { coluna: 'created_at' },
      { coluna: 'teto_derrubado_em' },
      { coluna: 'updated_at' },
    ]);
  });

  it.each(['created_at', 'updated_at'])('%s escolhida → recusada, inclusive como sistema', async (coluna) => {
    const c = await semPedido();
    // Cópia de um pedido aceito: sem a 08d-5, só a data de diferente entraria.
    await encerrarPor({ ...c, solicitacaoId: await pedir(c, c.ana) }, c.ana, 'cancelada');
    const copiar = async (x: Executor, data: string): Promise<unknown> =>
      x.query(
        `insert into solicitacoes_aprovacao (id, organizacao_id, titulo_id, numero, regra_id, regra_snapshot,
                                             motivo, nivel_atual, status, parcela_id, teto_encargos,
                                             limite_encargos, previsto_encargos, solicitantes, ${coluna})
         select gen_random_uuid(), organizacao_id, titulo_id, 2, regra_id, regra_snapshot, motivo, nivel_atual,
                'pendente', parcela_id, teto_encargos, limite_encargos, previsto_encargos, solicitantes, $2
           from solicitacoes_aprovacao where titulo_id = $1`,
        [c.tituloId, data],
      );
    for (const data of FALSAS) {
      for (const sessao of [sessaoDe(c, c.ana), sessaoDe(c, c.ana, { sistema: true })]) {
        await expect(
          comoApp(sessao, async (x) => copiar(x, data)),
          data,
        ).rejects.toThrow(SEM_GRANT);
      }
    }
  });

  it('sem as datas → as duas são o now() do banco', async () => {
    const c = await semPedido();
    await na(c, c.ana, async (x) => {
      await x.query(
        `insert into solicitacoes_aprovacao (id, organizacao_id, titulo_id, numero, regra_id, regra_snapshot,
                                             motivo, nivel_atual, status, parcela_id, teto_encargos,
                                             limite_encargos, previsto_encargos, solicitantes)
         values (gen_random_uuid(), $1, $2, 1, $3, $4, 'excesso_na_baixa', 1, 'pendente', $5, 60, 43.33, 23.33, $6)`,
        [
          c.organizacaoId,
          c.tituloId,
          c.regra.id,
          JSON.stringify({ id: c.regra.id, nome: c.regra.nome, niveis: c.regra.niveis }),
          c.parcelaId,
          [c.ana],
        ],
      );
      const { rows } = await x.query(
        `select created_at = now() and updated_at = now() as "doBanco" from solicitacoes_aprovacao
          where titulo_id = $1`,
        [c.tituloId],
      );
      expect(rows).toEqual(DO_BANCO);
    });
  });
});

describe('UPDATE com data escolhida', () => {
  it.each(FALSAS)(
    'encerrar o pedido ou cancelar a parcela em %s → vale a hora da escrita, do banco',
    async (data) => {
      const c = await semPedido(DUAS_DE_50);
      const id = await pedir(c, c.ana);
      await na(c, c.bia, async (x) => {
        const doPedido = { tabela: 'solicitacoes_aprovacao', id, data } as const;
        expect(await mudarDatando({ ...doPedido, status: 'pendente' }, x)).toEqual(DO_BANCO);
        expect(await mudarDatando({ ...doPedido, status: 'substituida' }, x)).toEqual(DO_BANCO);
        expect(await absorverDatando(c, data, x)).toEqual(DO_BANCO);
      });
    },
  );

  it('encerrado ou cancelada: a data não muda mais, nem para o dono', async () => {
    const c = await semPedido(DUAS_DE_50);
    const id = await pedir(c, c.ana);
    await encerrarPor({ ...c, solicitacaoId: id }, c.bia, 'cancelada');
    await na(c, c.bia, async (x) => absorverDatando(c, PASSADO, x));
    const datar = async (x: Executor, tabela: Tabela, alvo: string): Promise<unknown> =>
      x.query(`update ${tabela} set updated_at = $2 where id = $1`, [alvo, PASSADO]);
    const daParcela = { code: '42501', message: 'parcelas: parcela cancelada não muda' };
    await expect(datar(dono, 'solicitacoes_aprovacao', id)).rejects.toMatchObject(RECUSA.encerrada);
    await expect(datar(dono, 'parcelas', c.parcelaId)).rejects.toMatchObject(daParcela);
    await expect(na(c, c.bia, async (x) => datar(x, 'solicitacoes_aprovacao', id))).rejects.toMatchObject(
      RECUSA.encerrada,
    );
    await expect(na(c, c.bia, async (x) => datar(x, 'parcelas', c.parcelaId))).rejects.toMatchObject(
      daParcela,
    );
  });
});

describe('a data falsa não libera quem pediu na parcela cancelada', () => {
  // Ana está na lista do pedido decidido por conta própria: só a data da troca a impede.
  it('parcela cancelada com data anterior à decisão', async () => {
    const c = await semPedido(DUAS_DE_50);
    await encerrarPor({ ...c, solicitacaoId: await pedir(c, c.ana) }, c.bia, 'cancelada');
    const daOutra = await pedir(naQueFicou(c), c.ana, { numero: 2 });
    await aprovarPor({ ...c, solicitacaoId: daOutra }, c.davi);
    await na(c, c.bia, async (x) => absorverDatando(c, PASSADO, x));
    await anaSegueImpedida(c);
  });

  // Com a data da troca envelhecida, só a do fim do pedido impede Ana.
  it('pedido encerrado com data anterior à decisão', async () => {
    const c = await semPedido(DUAS_DE_50);
    const daAna = await pedir(c, c.ana);
    await na(c, c.bia, async (x) => {
      const daOutra = await pedir(naQueFicou(c), c.ana, { numero: 2 });
      await aprovarPor({ ...c, solicitacaoId: daOutra }, c.davi);
      await encerrarNoPassado(c, daAna);
      await absorverDatando(c, 'now', x);
    });
    await envelhecer('parcelas', c.parcelaId);
    await anaSegueImpedida(c);
  });

  // O now() da troca é anterior ao pedido decidido no meio dela: a data tem de ser a da escrita.
  it('encerrado e cancelada na mesma transação, começada antes de Ana pedir e Davi aprovar na outra', async () => {
    const c = await semPedido(DUAS_DE_50);
    const daAna = await pedir(c, c.ana);
    await na(c, c.bia, async (x) => {
      const daOutra = await pedir(naQueFicou(c), c.ana, { numero: 2 });
      await aprovarPor({ ...c, solicitacaoId: daOutra }, c.davi);
      await mudarDatando({ tabela: 'solicitacoes_aprovacao', id: daAna, data: 'now' }, x);
      await absorverDatando(c, 'now', x);
    });
    await anaSegueImpedida(c);
  });

  it('resíduo da S6.4e1: Ana tinha pedido nas duas, e Davi pede e Bia aprova na outra no meio da troca', async () => {
    const c = await semPedido(DUAS_DE_50);
    const nela = naQueFicou(c);
    const daAna = await pedir(c, c.ana);
    await encerrarPor({ ...c, solicitacaoId: await pedir(nela, c.ana, { numero: 2 }) }, c.ana, 'cancelada');
    await na(c, c.bia, async (x) => {
      const deDavi = await pedir(nela, c.davi, { numero: 3, solicitantes: [c.ana, c.davi] });
      await aprovarPor({ ...c, solicitacaoId: deDavi }, c.bia);
      await mudarDatando({ tabela: 'solicitacoes_aprovacao', id: daAna, data: 'now' }, x);
      await absorverDatando(c, 'now', x);
    });
    await anaSegueImpedida(c, 4);
  });
});

describe('a lista de quem pediu começa no índice 1', () => {
  const FORA_DO_INDICE = { code: '23514', constraint: 'solicitacoes_aprovacao_solicitantes_indice_ck' };

  it.each(['[2:3]', '[0:1]', '[-1:0]'])('%s → recusada', async (limites) => {
    const c = await semPedido();
    await encerrarPor({ ...c, solicitacaoId: await pedir(c, c.ana) }, c.ana, 'cancelada');
    const solicitantes = `${limites}={${c.bia},${c.ana}}`;
    await expect(pedir(c, c.bia, { numero: 2, solicitantes })).rejects.toMatchObject(FORA_DO_INDICE);
  });

  it('[1:2], com quem pede no fim → aceita', async () => {
    const c = await semPedido();
    await encerrarPor({ ...c, solicitacaoId: await pedir(c, c.ana) }, c.ana, 'cancelada');
    const pedido = await pedir(c, c.bia, { numero: 2, solicitantes: `[1:2]={${c.ana},${c.bia}}` });
    await naoDecide(c, pedido, { quem: c.ana, por: RECUSA.quemPediu });
  });
});
