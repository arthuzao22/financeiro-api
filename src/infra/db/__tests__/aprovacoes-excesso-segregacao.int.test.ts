// S6.4c2 (QA) · quem pode decidir o excesso e o que o banco aceita num pedido novo (D73, D74 d, D72 c, D75;
// RN-08): a lista de quem pediu, o criador, o editor, a parcela, o título e o retrato da regra.
import { afterAll, describe, expect, it } from 'vitest';
import { editadoPor, mudarTitulo, mudarTotal, na, RECUSA, situacaoDe } from './cena-de-aprovacao.js';
import {
  aprovarPor,
  comTituloAprovado,
  DUAS_DE_50,
  encerrarPor,
  pedir,
  refazer,
  rejeitarPor,
  semAprovacaoPor,
  type SemPedido,
  semPedido,
  solicitacoesDo,
} from './cena-de-excesso.js';
import { decidir, porPessoas, type RegraDoCenario, ultimaSolicitacao } from './cenario-de-aprovacoes.js';
import { dono, encerrarPools } from './cenario-de-cadastros.js';
import { baixarParcela, cancelarTitulo, completoDa, levarTituloA } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

/** Nem aprova nem rejeita o pedido. */
async function naoDecide(
  c: SemPedido,
  solicitacaoId: string,
  recusa: { readonly quem: string; readonly por: object },
): Promise<void> {
  for (const decisao of ['aprovar', 'rejeitar']) {
    const decidindo = na(c, recusa.quem, async (x) =>
      decidir({ ...c, solicitacaoId, usuarioId: recusa.quem, decisao }, x),
    );
    await expect(decidindo, decisao).rejects.toMatchObject(recusa.por);
  }
}

describe('D74 d: quem pediu desde a última decisão da parcela não decide', () => {
  it('Ana pede, Bruno refaz, Ana pede de novo → nenhum dos dois decide; Davi decide', async () => {
    const c = await semPedido();
    const bruno = c.bia;
    const primeiro = await pedir(c, c.ana);
    const segundo = await refazer(c, primeiro, { quem: bruno, numero: 2, solicitantes: [c.ana, bruno] });
    await naoDecide(c, segundo, { quem: c.ana, por: RECUSA.quemPediu });
    const terceiro = await refazer(c, segundo, { quem: c.ana, numero: 3, solicitantes: [bruno, c.ana] });

    await naoDecide(c, terceiro, { quem: c.ana, por: RECUSA.quemPediu });
    await naoDecide(c, terceiro, { quem: bruno, por: RECUSA.quemPediu });
    await aprovarPor({ ...c, solicitacaoId: terceiro }, c.davi);
    expect(await solicitacoesDo(c.tituloId)).toEqual(['1 substituida', '2 substituida', '3 aprovada']);
  });

  it.each([
    ['sem quem pediu antes', (c: SemPedido) => [c.bia]],
    ['fora de ordem', (c: SemPedido) => [c.bia, c.ana]],
    ['com alguém que não pediu', (c: SemPedido) => [c.ana, c.davi, c.bia]],
    ['sem quem pede agora', (c: SemPedido) => [c.ana]],
  ])('lista %s → recusada', async (_caso, lista) => {
    const c = await semPedido();
    const solicitacaoId = await pedir(c, c.ana);
    const refazendo = refazer(c, solicitacaoId, { quem: c.bia, numero: 2, solicitantes: lista(c) });
    await expect(refazendo).rejects.toMatchObject(RECUSA.solicitantes);
    expect(await solicitacoesDo(c.tituloId)).toEqual(['1 pendente']);
  });

  it.each([
    ['aprovada', aprovarPor],
    ['rejeitada', rejeitarPor],
  ] as const)('depois de %s a lista recomeça: quem pediu antes já decide', async (_fim, decidirPor) => {
    const c = await semPedido();
    await decidirPor({ ...c, solicitacaoId: await pedir(c, c.ana) }, c.davi);

    const acumulada = pedir(c, c.bia, { numero: 2, solicitantes: [c.ana, c.bia] });
    await expect(acumulada).rejects.toMatchObject(RECUSA.solicitantes);
    const novo = await pedir(c, c.bia, { numero: 2 });
    await naoDecide(c, novo, { quem: c.bia, por: RECUSA.quemPediu });
    await aprovarPor({ ...c, solicitacaoId: novo }, c.ana);
  });

  it.each(['cancelada', 'substituida'] as const)('depois de %s a lista não recomeça', async (fim) => {
    const c = await semPedido();
    await encerrarPor({ ...c, solicitacaoId: await pedir(c, c.ana) }, c.ana, fim);

    await expect(pedir(c, c.bia, { numero: 2 })).rejects.toMatchObject(RECUSA.solicitantes);
    const novo = await pedir(c, c.bia, { numero: 2, solicitantes: [c.ana, c.bia] });
    await naoDecide(c, novo, { quem: c.ana, por: RECUSA.quemPediu });
  });

  it('a lista é da parcela: quem pediu numa decide o pedido da outra', async () => {
    const c = await semPedido(DUAS_DE_50);
    await pedir(c, c.ana);
    const daOutra = await pedir(c, c.bia, { numero: 2, parcelaId: c.outraParcelaId });
    await aprovarPor({ ...c, solicitacaoId: daOutra }, c.ana);
    expect(await solicitacoesDo(c.tituloId)).toEqual(['1 pendente', '2 aprovada']);
  });
});

describe('D73: criador e editor sensível não decidem o excesso', () => {
  it('nenhum dos dois aprova nem rejeita; quem está de fora aprova', async () => {
    const c = await semPedido();
    await na(c, c.bia, async (x) => mudarTotal(c.tituloId, { valor: '90.00', extra: editadoPor(c.bia) }, x));
    const solicitacaoId = await pedir(c, c.davi);

    await naoDecide(c, solicitacaoId, { quem: c.usuarioId, por: RECUSA.criador });
    await naoDecide(c, solicitacaoId, { quem: c.bia, por: RECUSA.editor });
    await aprovarPor({ ...c, solicitacaoId }, c.ana);
  });
});

describe('a parcela do pedido', () => {
  it('de outro título da empresa → recusada', async () => {
    const c = await semPedido();
    const outro = await completoDa(c);
    const pedindo = pedir(c, c.davi, { parcelaId: outro.parcelas[0] ?? '' });
    await expect(pedindo).rejects.toMatchObject(RECUSA.foraDoAberto);
  });

  it('de outra empresa → recusada', async () => {
    const [c, outra] = [await semPedido(), await semPedido()];
    const pedindo = pedir(c, c.davi, { parcelaId: outra.parcelaId });
    await expect(pedindo).rejects.toMatchObject({
      code: '23503',
      constraint: 'solicitacoes_aprovacao_parcela_fk',
    });
  });

  it('já liquidada, com o título ainda aberto → recusada; parcialmente paga → aceita', async () => {
    const c = await semPedido(DUAS_DE_50);
    await baixarParcela(c.parcelaId, '50.00');
    await baixarParcela(c.outraParcelaId, '10.00');
    await expect(pedir(c, c.davi)).rejects.toMatchObject(RECUSA.foraDoAberto);
    await pedir(c, c.davi, { parcelaId: c.outraParcelaId });
    expect(await solicitacoesDo(c.tituloId)).toEqual(['1 pendente']);
  });
});

describe('o título do pedido', () => {
  const FORA_DO_ABERTO: readonly (readonly [string, (id: string) => Promise<void>])[] = [
    ['aguardando_aprovacao', async (id) => levarTituloA(id, 'aguardando_aprovacao')],
    ['rejeitado', async (id) => levarTituloA(id, 'rejeitado')],
    ['liquidado', async (id) => levarTituloA(id, 'liquidado')],
    ['cancelado', async (id) => cancelarTitulo(id)],
  ];

  it.each(FORA_DO_ABERTO)('%s → recusado, e o título não muda', async (_status, levar) => {
    const c = await semPedido();
    await levar(c.tituloId);
    const antes = await situacaoDe(c.tituloId);
    const numero = ((await ultimaSolicitacao(c.tituloId))?.numero ?? 0) + 1;
    await expect(pedir(c, c.davi, { numero })).rejects.toMatchObject(RECUSA.foraDoAberto);
    expect(await situacaoDe(c.tituloId)).toEqual(antes);
  });
});

/** O que o administrador fez com a regra depois de o título ser aprovado por ela. */
const REGRA_DEPOIS = [
  ['desativada', 'update regras_aprovacao set ativo = false where id = $1'],
  ['com outros níveis', 'update regra_niveis set aprovacoes_minimas = 2 where regra_id = $1'],
] as const;

describe('D72 c: a cópia do retrato da última aprovada', () => {
  it.each(REGRA_DEPOIS)('regra %s, título aprovado → a cópia exata é aceita e decidida', async (_n, sql) => {
    const c = await comTituloAprovado(await semPedido());
    await dono.query(sql, [c.regra.id]);
    const solicitacaoId = await pedir(c, c.davi, { numero: 2 });
    await aprovarPor({ ...c, solicitacaoId }, c.ana);
    expect(await situacaoDe(c.tituloId)).toMatchObject({ titulo: 'aberto', aprovado: true });
  });

  it.each([
    ['nome', (c: SemPedido): RegraDoCenario => ({ ...c.regra, nome: 'Outra' })],
    ['níveis', (c: SemPedido): RegraDoCenario => ({ ...c.regra, niveis: [porPessoas(1, 1, [c.bia])] })],
  ])('cópia com outro valor em %s → recusada', async (_campo, regra) => {
    const c = await comTituloAprovado(await semPedido());
    await dono.query(REGRA_DEPOIS[0][1], [c.regra.id]);
    const pedindo = pedir(c, c.davi, { numero: 2, regra: regra(c) });
    await expect(pedindo).rejects.toMatchObject(RECUSA.outroRetrato);
  });

  it('título que perdeu aprovado_em numa edição sensível → a cópia é recusada', async () => {
    const c = await comTituloAprovado(await semPedido());
    await dono.query(REGRA_DEPOIS[0][1], [c.regra.id]);
    await na(c, c.bia, async (x) => mudarTitulo(c.tituloId, semAprovacaoPor(c.bia), x));
    expect(await situacaoDe(c.tituloId)).toMatchObject({ titulo: 'aberto', aprovado: false });
    await expect(pedir(c, c.davi, { numero: 2 })).rejects.toMatchObject(RECUSA.outroRetrato);
  });

  it('título nunca aprovado, regra desativada → recusada', async () => {
    const c = await semPedido();
    await dono.query(REGRA_DEPOIS[0][1], [c.regra.id]);
    await expect(pedir(c, c.davi)).rejects.toMatchObject(RECUSA.outroRetrato);
  });
});
