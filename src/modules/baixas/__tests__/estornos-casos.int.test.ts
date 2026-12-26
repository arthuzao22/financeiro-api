// S6.7 (QA) · o que o estorno mantém (cadastro, excesso, agendamento e teto), a baixa já estornada com comprovante
// e ao receber, a baixa com a versão velha, o que não é baixa e o pedido malformado (D83 c, d, e, h, j, m).
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { aprovarPor } from '../../../infra/db/__tests__/cena-de-excesso.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  classificado,
  lancar,
  lancarUm,
  transferencia,
} from '../../../infra/db/__tests__/cenario-do-livro.js';
import { historiaDo } from '../../aprovacoes/__tests__/apoio-de-encerramento.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { patchAgendamento } from '../../titulos/__tests__/apoio-de-agendamento.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  baixarOk,
  baixarVarias,
  corpoDaMultipla,
  loteRecusado,
  multiplaDe,
  multiplaRecusada,
  tituloLido,
} from './apoio-da-baixa-multipla.js';
import { aReceber, tituloAReceber } from './apoio-de-recebimento.js';
import { aprovado, novaMesa, trocarPix } from './apoio-do-cadastro-alterado.js';
import { comprovanteNa, FANTASMA, noLivro, resultado, semGravar } from './apoio-do-comprovante.js';
import {
  centavosEm,
  DIA_DO_ESTORNO,
  estornadaDe,
  estornarOk,
  estornoRecusado,
  incoerenciasNa,
  JUSTIFICATIVA,
  type NoBanco,
  noBanco,
  pedirEstorno,
} from './apoio-do-estorno.js';
import { pagando, parcelaDe } from './apoio-do-lote.js';
import { aprovadoPelaRota } from './apoio-do-pedido-de-excesso.js';
import { comTeto, corpoDe, EM_DIA, naVersaoAtual, noCentavo, novaSala, pedirTeto } from './apoio-do-teto.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  depoisDe,
  gravadoNa,
  movimentacoesNa,
  novaConta,
  novoTitulo,
  pagar,
  pagarOk,
  recusada,
  registradaDe,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('o que o estorno mantém', () => {
  it('D79: cadastroAlterado é por título, e avisa também na repetição pelo livro', async () => {
    const mesa = await novaMesa(app);
    const mudado = await aprovado(mesa);
    await trocarPix(mesa);
    const depois = await aprovadoPelaRota(mesa, { valores: [510_000n], por: mesa.por });
    const itens = [
      pagando(mudado, 0, [300_000n]),
      pagando(mudado, 1, [300_000n]),
      pagando(depois, 0, [1_000n]),
    ];
    const contaId = await novaConta(mesa.empresa, '10000.00');
    const { baixa } = await baixarOk({ ...mesa, contaId }, itens);
    const chave = novaChave('estorno');
    const pedir = async (): Promise<unknown> => {
      const { titulos } = estornadaDe(await pedirEstorno(mesa, { id: baixa.id }, { chave }));
      return Object.fromEntries(titulos.map(({ id, cadastroAlterado }) => [id, cadastroAlterado]));
    };
    const esperado = { [mudado.tituloId]: true, [depois.tituloId]: false };
    expect(await pedir()).toEqual(esperado);
    await vencerReserva(chave);
    expect(await pedir()).toEqual(esperado);
  });

  it('D83 e: o excesso pendente continua e ainda se aprova; o encerrado não revive', async () => {
    const sala = await novaSala(app);
    const parcial = await novoTitulo(sala);
    const pendente = await pedirTeto(sala, parcial, { teto: 6_000n });
    const uma = await pagarOk(sala, parcial, { valorPago: '400.00' });
    const quitado = await novoTitulo(sala);
    const encerrado = await pedirTeto(sala, quitado, { teto: 6_000n });
    const outra = await pagarOk(sala, quitado, { valorPago: '1000.00' });
    const situacao = async (): Promise<unknown[]> =>
      Promise.all(
        [pendente, encerrado].map(async (id) => {
          const { status, versao } = await historiaDo(id);
          return [status, versao];
        }),
      );
    const antes = [
      ['pendente', 1],
      ['cancelada', 2],
    ];
    expect(await situacao()).toEqual(antes);

    await estornarOk(sala, uma.baixa.id);
    await estornarOk(sala, outra.baixa.id);

    expect(await situacao()).toEqual(antes);
    await aprovarPor({ organizacaoId: sala.empresa, solicitacaoId: pendente }, sala.aprovadora.usuarioId);
    const limiar = { principal: 100_000n, passa: 6_000n, limite: 6_000n };
    await noCentavo(sala, await naVersaoAtual(parcial), limiar);
  });

  it('D83 c: o teto aprovado conta só a baixa que ficou', async () => {
    const sala = await novaSala(app);
    const titulo = await novoTitulo(sala, { parcelas: [{ valor: '1000.00', vencimento: EM_DIA }] });
    await comTeto(sala, titulo, { teto: 6_000n });
    const a = await pagarOk(sala, await naVersaoAtual(titulo), corpoDe(50_000n, 4_000n));
    await pagarOk(sala, depoisDe(titulo, a), corpoDe(30_000n, 2_000n));
    await estornarOk(sala, a.baixa.id);
    const limiar = { principal: 70_000n, passa: 4_000n, limite: 6_000n, jaPago: 2_000n };
    await noCentavo(sala, await naVersaoAtual(titulo), limiar);
  });

  it('D83 c, d: dois títulos quitados na mesma movimentação reabrem os dois, com a aprovação', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulos = [await novoTitulo(cena), await novoTitulo(cena)];
    const lote = titulos.map((titulo) => pagando(titulo, 0, [100_000n]));
    const { baixa } = await baixarOk(cena, lote);
    const agora = async (): Promise<NoBanco[]> => Promise.all(titulos.map(async (t) => noBanco(t.tituloId)));
    const antes = await agora();
    expect(antes.map(({ status }) => status)).toEqual(['liquidado', 'liquidado']);
    await estornarOk(cena, baixa.id);
    expect(await agora()).toEqual(
      antes.map(({ versao, aprovadoEm }) => {
        return { status: 'aberto', versao: versao + 1, aprovadoEm, parcelas: ['aberta 0'] };
      }),
    );
    expect(antes.every(({ aprovadoEm }) => aprovadoEm !== null)).toBe(true);
  });

  it('D83 e: a data programada e a conta prevista da parcela', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const corpo = { versao: 1, dataProgramada: '2099-01-05', contaPrevistaId: cena.contaId };
    statusDe(await patchAgendamento(app, cena.sessao, { id: parcelaDe(titulo, 0), corpo }), 200);
    const agendada = async (): Promise<unknown> => {
      const [parcela] = (await tituloLido(cena, titulo.tituloId)).parcelas;
      return [parcela?.status, parcela?.dataProgramada, parcela?.contaPrevistaId];
    };
    expect(await agendada()).toEqual(['aberta', '2099-01-05', cena.contaId]);
    const { baixa } = await pagarOk(cena, await naVersaoAtual(titulo), { valorPago: '1000.00' });
    await estornarOk(cena, baixa.id);
    expect(await agendada()).toEqual(['aberta', '2099-01-05', cena.contaId]);
  });
});

it('5: com a versão velha, a baixa simples e a múltipla são recusadas; com a nova, quita', async () => {
  const cena = await cenaDePagamento({}, app);
  const titulo = await novoTitulo(cena);
  const primeira = await pagarOk(cena, titulo, { valorPago: '300.00' });
  const velho = depoisDe(titulo, await pagarOk(cena, depoisDe(titulo, primeira), { valorPago: '200.00' }));
  const { rows } = await dono.query<{ id: string }>(
    `select id from movimentacoes where organizacao_id = $1 and valor = 200`,
    [cena.empresa],
  );
  const [segunda] = rows;
  const { titulos } = await estornarOk(cena, segunda?.id ?? '');
  const versao = velho.versao + 1;
  expect(titulos).toMatchObject([{ status: 'aberto', versao, parcelas: [{ valorBaixado: '300.00' }] }]);
  expect(await centavosEm(cena.contaId)).toBe(970_000n);

  const corpo = { valorPago: '700.00' };
  const recusa = { status: 409, codigo: 'estado_alterado', detalhes: { versao } };
  expect(await recusada(cena, { titulo: velho, corpo })).toEqual(recusa);
  const lote = corpoDaMultipla(cena, [pagando(velho, 0, [70_000n])]);
  const item = { tituloId: titulo.tituloId, codigo: 'estado_alterado', versao };
  expect(await multiplaRecusada(cena, lote)).toEqual(loteRecusado(item));

  await pagarOk(cena, { ...velho, versao }, corpo);
  expect(await noBanco(titulo.tituloId)).toMatchObject({
    status: 'liquidado',
    versao: versao + 1,
    parcelas: ['liquidada 100000'],
  });
  expect(await centavosEm(cena.contaId)).toBe(900_000n);
  expect(await incoerenciasNa(cena.empresa)).toEqual([]);
});

describe('D83 j: a baixa já estornada pela rota, repetida pela chave do livro', () => {
  const CONFLITO = { status: 409, codigo: 'idempotencia_conflito' };

  it('com comprovante → 409 baixa_estornada; com outro arquivo → 409 idempotencia_conflito', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const [arquivo, outro] = [await comprovanteNa(cena), await comprovanteNa(cena)];
    const chave = novaChave('baixas');
    const repetir = async (comprovanteArquivoId: string): Promise<Response> =>
      pagar(cena, { titulo, corpo: { valorPago: '1000.00', comprovanteArquivoId } }, { chave });
    const { baixa } = registradaDe(await repetir(arquivo));
    await estornarOk(cena, baixa.id);
    await vencerReserva(chave);
    expect(await semGravar(cena, async () => repetir(outro))).toMatchObject(CONFLITO);
    await vencerReserva(chave);
    const recusa = { status: 409, codigo: 'baixa_estornada', detalhes: { movimentacaoId: baixa.id } };
    expect(await semGravar(cena, async () => repetir(arquivo))).toEqual(recusa);
  });

  it('ao receber, na simples e na múltipla → 409, e nada entra de novo', async () => {
    const cena = await aReceber(app);
    const corpo = { valorPago: '1010.00', juros: '10.00', dataEfetiva: '2026-12-14' };
    const daSimples = novaChave('baixas');
    const simples = async (): Promise<Response> =>
      pagar(cena, { titulo: cena.titulo, corpo }, { chave: daSimples });
    const itens = [
      pagando(await tituloAReceber(cena), 0, [100_000n]),
      pagando(await tituloAReceber(cena), 0, [5_000n]),
    ];
    const daMultipla = novaChave('multipla');
    const multipla = async (): Promise<Response> =>
      baixarVarias(cena, corpoDaMultipla(cena, itens, { dataEfetiva: '2026-12-14' }), { chave: daMultipla });
    const ids = [registradaDe(await simples()).baixa.id, multiplaDe(await multipla()).baixa.id];
    for (const id of ids) await estornarOk(cena, id);
    expect(await centavosEm(cena.contaId)).toBe(0n);

    for (const chave of [daSimples, daMultipla]) await vencerReserva(chave);
    const vistos = [await semGravar(cena, simples), await semGravar(cena, multipla)];
    expect(vistos).toEqual(
      ids.map((movimentacaoId) => ({ status: 409, codigo: 'baixa_estornada', detalhes: { movimentacaoId } })),
    );
    expect(await movimentacoesNa(cena.empresa)).toBe(4);
  });
});

it('D83 h: cada perna da transferência e o ajuste de saldo → 422 movimentacao_nao_e_baixa', async () => {
  const cena = await cenaDePagamento({}, app);
  const livro = await noLivro(cena);
  const pernas = await lancar(livro, ...transferencia(livro));
  const ajuste = await lancarUm(livro, classificado({ tipo: 'ajuste_saldo' }));
  const casos = [...pernas.map((id) => [id, 'transferencia'] as const), [ajuste, 'ajuste_saldo'] as const];
  expect(casos).toHaveLength(3);
  for (const [id, tipo] of casos) {
    const recusa = { status: 422, codigo: 'movimentacao_nao_e_baixa', detalhes: { tipo } };
    expect(await estornoRecusado(cena, { id })).toEqual(recusa);
  }
});

it('D83 m: a descrição no limite é cortada sem partir o emoji, no livro e na repetição', async () => {
  const cena = await cenaDePagamento({}, app);
  const casos = [
    ['a'.repeat(191), 'a'.repeat(191)],
    ['b'.repeat(200), 'b'.repeat(191)],
    // O texto de cadastro conta unidades UTF-16: 100 emojis ocupam as 200.
    ['🏠'.repeat(100), '🏠'.repeat(100)],
    [`${'c'.repeat(190)}🏠fim`, `${'c'.repeat(190)}🏠`],
  ] as const;
  for (const [descricao, resto] of casos) {
    const { baixa } = await pagarOk(cena, await novoTitulo(cena), { valorPago: '10.00', descricao });
    const chave = novaChave('estorno');
    const pedir = async (): Promise<string> =>
      estornadaDe(await pedirEstorno(cena, { id: baixa.id }, { chave })).estorno.descricao;
    expect(await pedir()).toBe(`Estorno: ${resto}`);
    await vencerReserva(chave);
    expect(await pedir()).toBe(`Estorno: ${resto}`);
  }
});

describe('400: o pedido malformado nunca é 500', () => {
  interface Alvo extends CenaDePagamento {
    readonly id: string;
  }
  async function comBaixa(): Promise<Alvo> {
    const cena = await cenaDePagamento({}, app);
    const { baixa } = await pagarOk(cena, await novoTitulo(cena), { valorPago: '1000.00' });
    return { ...cena, id: baixa.id };
  }

  /** O id e o corpo como vieram, sem passar por objeto. */
  const cru = async ({ sessao }: Alvo, id: string, corpo: string): Promise<Response> =>
    request(app)
      .post(`/api/v1/movimentacoes/${id}/estornar`)
      .set('Cookie', `sid=${sessao.sid}`)
      .set('X-CSRF-Token', sessao.csrf)
      .set('Idempotency-Key', novaChave('estorno'))
      .set('Content-Type', 'application/json')
      .send(corpo);
  const BOM = JSON.stringify({ dataEfetiva: DIA_DO_ESTORNO, justificativa: JUSTIFICATIVA });

  it('o corpo com o tipo, o formato ou um campo errado', async () => {
    const cena = await comBaixa();
    const ruins: readonly object[] = [
      { dataEfetiva: null },
      { dataEfetiva: 20261221 },
      { dataEfetiva: '' },
      { dataEfetiva: '21/12/2026' },
      { dataEfetiva: '2026-02-29' },
      { dataEfetiva: '0000-01-01' },
      { dataEfetiva: '2026-12-21T00:00:00Z' },
      { dataEfetiva: [DIA_DO_ESTORNO] },
      { justificativa: null },
      { justificativa: 1234567890 },
      { justificativa: [JUSTIFICATIVA] },
      { justificativa: 'Pago na \u0000conta errada' },
      { justificativa: 'x'.repeat(100_000) },
      { valor: '1000.00' },
      { organizacaoId: cena.empresa },
      { titulos: [] },
    ];
    const antes = await gravadoNa(cena);
    const vistos: string[] = [];
    for (const corpo of ruins) vistos.push(resultado(await pedirEstorno(cena, { id: cena.id, corpo })));
    expect(vistos).toEqual(ruins.map(() => '400 validacao'));
    for (const corpo of ['', '{', '[]', 'null', '"x"', '1']) {
      expect((await cru(cena, cena.id, corpo)).status, corpo).toBe(400);
    }
    expect(await gravadoNa(cena)).toEqual(antes);
  });

  it('o id que não é UUID; em maiúsculas é o mesmo, também na repetição pelo livro', async () => {
    const cena = await comBaixa();
    const antes = await gravadoNa(cena);
    for (const id of ['abc', `${FANTASMA}0`, "'%20or%201=1", '%00', `{${FANTASMA}}`]) {
      const { status } = await cru(cena, id, BOM);
      expect([400, 404], `${id}: ${String(status)}`).toContain(status);
    }
    expect(await gravadoNa(cena)).toEqual(antes);
    const chave = novaChave('estorno');
    const pedir = async (id: string): Promise<string> =>
      estornadaDe(await pedirEstorno(cena, { id }, { chave })).estorno.id;
    const primeiro = await pedir(cena.id.toUpperCase());
    await vencerReserva(chave);
    expect(await pedir(cena.id.toUpperCase())).toBe(primeiro);
    await vencerReserva(chave);
    expect(await pedir(cena.id)).toBe(primeiro);
  });
});
