// S6.4c2 (QA) · quando o teto aprovado cai (D72 b, D75 f): em toda edição sensível, com ou sem aprovado_em,
// em todas as parcelas do título e só nele; nunca em descrição, agendamento ou baixa.
import { afterAll, describe, expect, it } from 'vitest';
import { editadoPor, mudarTitulo, na, semReiniciar, situacaoDe } from './cena-de-aprovacao.js';
import {
  aprovarPor,
  comTituloAprovado,
  DUAS_DE_50,
  pedir,
  quedaDoTeto,
  semAprovacaoPor,
  type SemPedido,
  semPedido,
} from './cena-de-excesso.js';
import { encerrarPools, type Executor, inserirAnalitica } from './cenario-de-cadastros.js';
import { baixarParcela } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

interface ComTetos extends SemPedido {
  /** Um teto aprovado em cada parcela. */
  readonly tetos: readonly [string, string];
  readonly outraCategoriaId: string;
}

/** Davi pede e Ana aprova o excesso das duas parcelas; `antes` = quantas solicitações o título já tem. */
async function comTetos(c: SemPedido, antes = 0): Promise<ComTetos> {
  const aprovado = async (parcelaId: string, numero: number): Promise<string> => {
    const solicitacaoId = await pedir(c, c.davi, { numero, parcelaId });
    await aprovarPor({ ...c, solicitacaoId }, c.ana);
    return solicitacaoId;
  };
  const tetos = [
    await aprovado(c.parcelaId, antes + 1),
    await aprovado(c.outraParcelaId, antes + 2),
  ] as const;
  return { ...c, tetos, outraCategoriaId: await inserirAnalitica({ organizacaoId: c.organizacaoId }) };
}

const quedas = async (c: ComTetos): Promise<(string | null | undefined)[]> => [
  await quedaDoTeto(c.tetos[0]),
  await quedaDoTeto(c.tetos[1]),
];

const VALENDO = [null, null];
const DERRUBADOS = [expect.any(String), expect.any(String)];

type Escrita = (c: ComTetos, x: Executor) => Promise<unknown>;

const naParcela =
  (mudanca: string): Escrita =>
  async (c, x) =>
    x.query(`update parcelas set ${mudanca} where id = $1`, [c.parcelaId]);

const SENSIVEIS: readonly (readonly [string, Escrita])[] = [
  [
    'valor das parcelas, com o mesmo total',
    async (c, x) =>
      x.query(
        `update parcelas set valor = case id when $2::uuid then 60.00 else 40.00 end where titulo_id = $1`,
        [c.tituloId, c.parcelaId],
      ),
  ],
  ['multa', naParcela('multa_pct = 2')],
  ['juros', naParcela('juros_mes_pct = 1')],
  [
    'categoria do rateio',
    async (c, x) =>
      x.query('update titulo_rateios set categoria_id = $2 where titulo_id = $1', [
        c.tituloId,
        c.outraCategoriaId,
      ]),
  ],
];

const LIVRES: readonly (readonly [string, Escrita])[] = [
  ['descrição', async (c, x) => mudarTitulo(c.tituloId, `descricao = 'Aluguel de dezembro'`, x)],
  [
    'agendamento',
    async (c, x) =>
      x.query(
        `update parcelas set data_programada = date '2026-12-08', conta_prevista_id = $2 where id = $1`,
        [c.parcelaId, c.contaId],
      ),
  ],
  ['baixa parcial', async (c, x) => baixarParcela(c.parcelaId, '10.00', x)],
  [
    'liquidação de uma parcela e estorno',
    async (c, x) => {
      await baixarParcela(c.parcelaId, '50.00', x);
      await baixarParcela(c.parcelaId, '0.00', x);
    },
  ],
];

describe('D72 b, D75 f: título nunca aprovado', () => {
  it.each(SENSIVEIS)('%s → derruba o teto das duas parcelas', async (_nome, escrever) => {
    const c = await comTetos(await semPedido(DUAS_DE_50));
    expect(await quedas(c)).toEqual(VALENDO);
    await na(c, c.bia, async (x) => {
      await mudarTitulo(c.tituloId, editadoPor(c.bia), x);
      await escrever(c, x);
    });
    expect(await quedas(c)).toEqual(DERRUBADOS);
  });

  it.each(LIVRES)('%s → o teto continua', async (_nome, escrever) => {
    const c = await comTetos(await semPedido(DUAS_DE_50));
    await na(c, c.bia, async (x) => escrever(c, x));
    expect(await quedas(c)).toEqual(VALENDO);
  });

  it('só os tetos do título editado caem, e a segunda edição não regrava a queda', async () => {
    const base = await semPedido(DUAS_DE_50);
    const [editado, vizinho] = [await comTetos(base), await comTetos(await semPedido(DUAS_DE_50))];
    const editar = async (pct: string): Promise<void> =>
      na(editado, editado.bia, async (x) => naParcela(`multa_pct = ${pct}`)(editado, x));
    await editar('1');
    const primeira = await quedas(editado);
    expect(primeira).toEqual(DERRUBADOS);
    await editar('2');
    expect(await quedas(editado)).toEqual(primeira);
    expect(await quedas(vizinho)).toEqual(VALENDO);
  });
});

describe('D72 b, D75 f: título aprovado', () => {
  it.each(SENSIVEIS)('%s → derruba o teto, e o título perde a aprovação', async (_nome, escrever) => {
    const c = await comTetos(await comTituloAprovado(await semPedido(DUAS_DE_50)), 1);
    await na(c, c.bia, async (x) => {
      await mudarTitulo(c.tituloId, semAprovacaoPor(c.bia), x);
      await escrever(c, x);
    });
    expect(await quedas(c)).toEqual(DERRUBADOS);
    expect(await situacaoDe(c.tituloId)).toMatchObject({ titulo: 'aberto', aprovado: false });
  });

  it.each(LIVRES)('%s → o teto e a aprovação continuam', async (_nome, escrever) => {
    const c = await comTetos(await comTituloAprovado(await semPedido(DUAS_DE_50)), 1);
    await na(c, c.bia, async (x) => escrever(c, x));
    expect(await quedas(c)).toEqual(VALENDO);
    expect(await situacaoDe(c.tituloId)).toMatchObject({ titulo: 'aberto', aprovado: true });
  });
});

describe('edição sensível com pedido pendente', () => {
  it('RN-10: recusada até o pedido encerrar', async () => {
    const c = await semPedido();
    await pedir(c, c.davi);
    const editar = na(c, c.bia, async (x) =>
      x.query('update parcelas set multa_pct = 2 where id = $1', [c.parcelaId]),
    );
    await expect(editar).rejects.toMatchObject(semReiniciar('parcelas'));
  });
});
