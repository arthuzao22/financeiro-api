// S6.4e1 · quem pediu o excesso de uma parcela cancelada não decide o da que ficou no lugar (08d-4; D74 d,
// D76 e, D77 g; RN-08). A troca é a da edição: encerra os pedidos, cancela, aumenta ou cria, num COMMIT só.
import { afterAll, describe, expect, it } from 'vitest';
import { editadoPor, mudarTitulo, na, RECUSA, sessaoDe } from './cena-de-aprovacao.js';
import {
  aprovarPor,
  DUAS_DE_50,
  encerrarPor,
  envelhecer,
  naoDecide,
  pedir,
  rejeitarPor,
  type SemPedido,
  semPedido,
  solicitacoesDo,
} from './cena-de-excesso.js';
import { comoApp, encerrarPools, type Executor } from './cenario-de-cadastros.js';
import { completoDa, inserirParcela } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

/** O começo de toda edição sensível: o editor no título e os pedidos de excesso encerrados. */
async function abrirEdicao(c: SemPedido, quem: string, x: Executor): Promise<void> {
  await mudarTitulo(c.tituloId, editadoPor(quem), x);
  await x.query(
    `update solicitacoes_aprovacao set status = 'cancelada', versao = versao + 1, updated_at = now()
      where titulo_id = $1 and status = 'pendente'`,
    [c.tituloId],
  );
}

async function cancelarParcela(parcelaId: string, x: Executor): Promise<void> {
  await x.query(
    `update parcelas set status = 'cancelada', versao = versao + 1, updated_at = now() where id = $1`,
    [parcelaId],
  );
}

/** `quem` troca a parcela por outra igual; padrão, de R$ 100,00. */
async function trocar(c: SemPedido, quem: string, valor = '100.00'): Promise<SemPedido> {
  const parcelaId = await comoApp(sessaoDe(c, quem), async (x) => {
    await abrirEdicao(c, quem, x);
    await cancelarParcela(c.parcelaId, x);
    return inserirParcela({ ...c, valor }, x);
  });
  return { ...c, parcelaId };
}

/** Cancela a primeira das duas parcelas de R$ 50,00 e passa o valor dela para a outra, que já existia. */
async function absorverNa(c: SemPedido, quem: string, x: Executor): Promise<void> {
  await abrirEdicao(c, quem, x);
  await cancelarParcela(c.parcelaId, x);
  await x.query(`update parcelas set valor = 100.00, versao = versao + 1, updated_at = now() where id = $1`, [
    c.outraParcelaId,
  ]);
}

const absorver = async (c: SemPedido): Promise<void> => na(c, c.bia, async (x) => absorverNa(c, c.bia, x));

/** Outro título da mesma empresa, com as mesmas pessoas e a mesma regra. */
async function outroTituloDa(c: SemPedido): Promise<SemPedido> {
  const { id: tituloId, parcelas } = await completoDa(c);
  const [parcelaId = ''] = parcelas;
  return { ...c, tituloId, parcelaId };
}

/** A cena vista pela parcela que ficou. */
const naQueFicou = (c: SemPedido): SemPedido => ({ ...c, parcelaId: c.outraParcelaId });

/** Bia só consegue pedir com Ana na lista, e nenhuma das duas decide; devolve o pedido. */
async function anaSegueImpedida(c: SemPedido, numero: number): Promise<string> {
  await expect(pedir(c, c.bia, { numero })).rejects.toMatchObject(RECUSA.solicitantes);
  const pedido = await pedir(c, c.bia, { numero, solicitantes: [c.ana, c.bia] });
  await naoDecide(c, pedido, { quem: c.ana, por: RECUSA.quemPediu });
  return pedido;
}

describe('D76 e: a parcela que entrou no lugar herda quem pediu', () => {
  it('Ana pede, Bia troca a parcela e pede → Ana não decide; Davi decide', async () => {
    const c = await semPedido();
    await pedir(c, c.ana);
    const nova = await trocar(c, c.bia);
    const pedido = await anaSegueImpedida(nova, 2);
    await aprovarPor({ ...c, solicitacaoId: pedido }, c.davi);
    expect(await solicitacoesDo(c.tituloId)).toEqual(['1 cancelada', '2 aprovada']);
  });

  it('duas trocas seguidas, sem pedido entre elas → Ana não decide', async () => {
    const c = await semPedido();
    await pedir(c, c.ana);
    await anaSegueImpedida(await trocar(await trocar(c, c.bia), c.bia), 2);
  });

  it('duas trocas, com pedido entre elas → quem pediu em cada parcela não decide', async () => {
    const c = await semPedido();
    await pedir(c, c.ana);
    const segunda = await trocar(c, c.bia);
    await pedir(segunda, c.davi, { numero: 2, solicitantes: [c.ana, c.davi] });
    const terceira = await trocar(segunda, c.bia);
    const pedido = await pedir(terceira, c.bia, { numero: 3, solicitantes: [c.davi, c.ana, c.bia] });
    await naoDecide(c, pedido, { quem: c.ana, por: RECUSA.quemPediu });
    await naoDecide(c, pedido, { quem: c.davi, por: RECUSA.quemPediu });
  });

  it('parcela absorvida por outra que já existia → Ana não decide', async () => {
    const c = await semPedido(DUAS_DE_50);
    await pedir(c, c.ana);
    await absorver(c);
    await anaSegueImpedida(naQueFicou(c), 2);
  });

  it.each([
    ['outro título da mesma empresa', outroTituloDa],
    ['um título de outra empresa', async () => semPedido()],
  ])('a parcela cancelada de %s não conta', async (_caso, criarOutro) => {
    const c = await semPedido();
    const outro = await criarOutro(c);
    await pedir(outro, outro.ana);
    await trocar(outro, outro.bia);
    await aprovarPor({ ...c, solicitacaoId: await pedir(c, c.bia) }, c.ana);
    expect(await solicitacoesDo(c.tituloId)).toEqual(['1 aprovada']);
  });

  it.each([
    ['aprovado', aprovarPor],
    ['rejeitado', rejeitarPor],
  ] as const)('o pedido da parcela trocada já tinha sido %s → Ana decide', async (_fim, decidirPor) => {
    const c = await semPedido();
    await decidirPor({ ...c, solicitacaoId: await pedir(c, c.ana) }, c.davi);
    const nova = await trocar(c, c.bia);
    await aprovarPor({ ...c, solicitacaoId: await pedir(nova, c.bia, { numero: 2 }) }, c.ana);
  });
});

describe('D77 g: até alguém decidir um pedido da parcela atual', () => {
  it.each([
    ['aprovado', aprovarPor],
    ['rejeitado', rejeitarPor],
  ] as const)('o pedido novo foi %s → Ana volta a poder', async (_fim, decidirPor) => {
    const c = await semPedido();
    await pedir(c, c.ana);
    const nova = await trocar(c, c.bia);
    const pedido = await anaSegueImpedida(nova, 2);
    await decidirPor({ ...c, solicitacaoId: pedido }, c.davi);

    const comHerdada = pedir(nova, c.davi, { numero: 3, solicitantes: [c.ana, c.davi] });
    await expect(comHerdada).rejects.toMatchObject(RECUSA.solicitantes);
    const seguinte = await pedir(nova, c.davi, { numero: 3 });
    await aprovarPor({ ...c, solicitacaoId: seguinte }, c.ana);
  });

  it('o pedido novo só foi encerrado, sem decisão → Ana segue impedida', async () => {
    const c = await semPedido();
    await pedir(c, c.ana);
    const nova = await trocar(c, c.bia);
    await encerrarPor({ ...c, solicitacaoId: await anaSegueImpedida(nova, 2) }, c.bia, 'cancelada');
    await anaSegueImpedida(nova, 3);
  });

  it('decidido, e a parcela trocada outra vez → Ana volta a ficar impedida (aceito: lado seguro)', async () => {
    const c = await semPedido();
    await pedir(c, c.ana);
    const segunda = await trocar(c, c.bia);
    await aprovarPor({ ...c, solicitacaoId: await anaSegueImpedida(segunda, 2) }, c.davi);
    await anaSegueImpedida(await trocar(segunda, c.bia), 3);
  });

  it('decidido em outra parcela ativa, com Ana na lista → Ana segue impedida na que entrou', async () => {
    const c = await semPedido(DUAS_DE_50);
    await pedir(c, c.ana);
    const nova = await trocar(c, c.bia, '50.00');
    const daOutra = await pedir(naQueFicou(c), c.ana, { numero: 2 });
    await aprovarPor({ ...c, solicitacaoId: daOutra }, c.davi);
    await anaSegueImpedida(nova, 3);
  });
});

describe('decisão que não considerou o pedido da parcela cancelada não libera quem pediu', () => {
  it('decidida antes da troca, com o pedido de Ana ainda pendente', async () => {
    const c = await semPedido(DUAS_DE_50);
    await pedir(c, c.ana);
    const daOutra = await pedir(naQueFicou(c), c.davi, { numero: 2 });
    await aprovarPor({ ...c, solicitacaoId: daOutra }, c.ana);
    await absorver(c);
    await anaSegueImpedida(naQueFicou(c), 3);
  });

  it('decidida entre o fim do pedido de Ana e a troca', async () => {
    const c = await semPedido(DUAS_DE_50);
    await encerrarPor({ ...c, solicitacaoId: await pedir(c, c.ana) }, c.bia, 'cancelada');
    const daOutra = await pedir(naQueFicou(c), c.davi, { numero: 2 });
    await aprovarPor({ ...c, solicitacaoId: daOutra }, c.ana);
    await absorver(c);
    await anaSegueImpedida(naQueFicou(c), 3);
  });

  it('a mesma, com Ana também pedindo na outra parcela por conta própria', async () => {
    const c = await semPedido(DUAS_DE_50);
    await encerrarPor({ ...c, solicitacaoId: await pedir(c, c.ana) }, c.bia, 'cancelada');
    const daOutra = await pedir(naQueFicou(c), c.ana, { numero: 2 });
    await aprovarPor({ ...c, solicitacaoId: daOutra }, c.davi);
    await absorver(c);
    await anaSegueImpedida(naQueFicou(c), 3);
  });

  it('decidida durante uma troca que começou antes e gravou depois', async () => {
    const c = await semPedido(DUAS_DE_50);
    await pedir(c, c.ana);
    await na(c, c.bia, async (x) => {
      const daOutra = await pedir(naQueFicou(c), c.davi, { numero: 2 });
      await aprovarPor({ ...c, solicitacaoId: daOutra }, c.ana);
      await absorverNa(c, c.bia, x);
    });
    await anaSegueImpedida(naQueFicou(c), 3);
  });

  // Com a data da troca envelhecida, só a do fim do pedido recusa.
  it('decidida antes do fim do pedido de Ana, numa troca que começou antes dos dois', async () => {
    const c = await semPedido(DUAS_DE_50);
    const daAna = await pedir(c, c.ana);
    await na(c, c.bia, async (x) => {
      const daOutra = await pedir(naQueFicou(c), c.ana, { numero: 2 });
      await aprovarPor({ ...c, solicitacaoId: daOutra }, c.davi);
      await encerrarPor({ ...c, solicitacaoId: daAna }, c.bia, 'cancelada');
      await absorverNa(c, c.bia, x);
    });
    await envelhecer('parcelas', c.parcelaId);
    await anaSegueImpedida(naQueFicou(c), 3);
  });

  // Com as duas datas envelhecidas, só a lista recusa, e precisa trazer Ana e Davi.
  it('a decisão considerou só uma das duas pessoas herdadas → as duas seguem impedidas', async () => {
    const c = await semPedido(DUAS_DE_50);
    await encerrarPor({ ...c, solicitacaoId: await pedir(c, c.ana) }, c.bia, 'cancelada');
    const deDavi = await pedir(c, c.davi, { numero: 2, solicitantes: [c.ana, c.davi] });
    await na(c, c.bia, async (x) => {
      const daOutra = await pedir(naQueFicou(c), c.ana, { numero: 3 });
      await aprovarPor({ ...c, solicitacaoId: daOutra }, c.davi);
      await absorverNa(c, c.bia, x);
    });
    await envelhecer('parcelas', c.parcelaId);
    await envelhecer('solicitacoes_aprovacao', deDavi);
    const solicitantes = [c.ana, c.davi, c.bia];
    const pedido = await pedir(naQueFicou(c), c.bia, { numero: 4, solicitantes });
    await naoDecide(c, pedido, { quem: c.ana, por: RECUSA.quemPediu });
    await naoDecide(c, pedido, { quem: c.davi, por: RECUSA.quemPediu });
  });
});

describe('a lista é um conjunto, com quem pede no fim', () => {
  it.each([
    ['sem a herdada', (c: SemPedido) => [c.bia]],
    ['com a herdada repetida', (c: SemPedido) => [c.ana, c.ana, c.bia]],
    ['com quem pede repetido', (c: SemPedido) => [c.bia, c.ana, c.bia]],
    ['com quem pede no lugar da herdada', (c: SemPedido) => [c.bia, c.bia]],
    ['com a herdada no fim', (c: SemPedido) => [c.bia, c.ana]],
    ['com alguém a mais', (c: SemPedido) => [c.ana, c.davi, c.bia]],
    ['sem quem pede', (c: SemPedido) => [c.ana]],
  ])('%s → recusada', async (_caso, lista) => {
    const c = await semPedido();
    await pedir(c, c.ana);
    const nova = await trocar(c, c.bia);
    const pedindo = pedir(nova, c.bia, { numero: 2, solicitantes: lista(c) });
    await expect(pedindo).rejects.toMatchObject(RECUSA.solicitantes);
    expect(await solicitacoesDo(c.tituloId)).toEqual(['1 cancelada']);
  });

  it('a própria Ana pede na parcela nova → aparece uma vez só', async () => {
    const c = await semPedido();
    await pedir(c, c.ana);
    const pedido = await pedir(await trocar(c, c.bia), c.ana, { numero: 2 });
    await naoDecide(c, pedido, { quem: c.ana, por: RECUSA.quemPediu });
  });
});
