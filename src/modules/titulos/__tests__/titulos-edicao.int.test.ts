// S4.5 · PATCH /titulos/:id no Postgres real (D54): cenários do finance-analyst em centavos que
// passam pela rota ou pelo banco (parcelas P, rateio R, encargos E, linha L, duplicidade D, baixa B,
// conta G, sem mudança K, totais T1x, competência C), acesso, referências, idempotência,
// concorrência e o tamanho máximo (360 parcelas). A conta pura fica em
// `src/domain/titulos/__tests__/edicao-do-titulo.test.ts`; B3 (42501) em
// `src/infra/db/__tests__/titulos.int.test.ts`.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  linhaBancaria,
  linhaDeArrecadacao,
  trocarDigito,
} from '../../../domain/titulos/__tests__/montar-linha.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  baixarParcela,
  cancelarTitulo,
  levarTituloA,
  linhaDeTeste,
} from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { assinar, encerrarTudo, entrar } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { TotaisDosTitulosSchema } from '../openapi/titulos.respostas.js';
import {
  ativas,
  auditoriasDaEdicao,
  cenaT1,
  type CenaComTitulo,
  corpoP1,
  corpoP2,
  corpoUnico,
  criarNa,
  desativar,
  editar,
  editarDurante,
  editarOk,
  eventosDasParcelas,
  gravadoDo,
  idsDoT1,
  iguais,
  ler,
  manual,
  parcela,
  parcelaEm,
  percentual,
  porValor,
  recusada,
  recusaDe,
  resumo,
  semEfeito,
  valoresDoRateio,
} from './apoio-de-edicao.js';
import { existente, referenciasExtras } from './apoio-de-titulos.js';
import { criar, referencias, type Referencias, ROTA, tituloDe } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const FANTASMA = '019b0000-0000-7000-8000-0000000000ff';

describe('Campos do título (D54 a; RN-18)', () => {
  it('C1: competência 2027-01 → 2027-03; parcelas e rateio intactos; auditoria só com ela', async () => {
    const cena = await cenaT1();

    const depois = await editarOk(cena, { competencia: '2027-03' });

    expect(depois).toEqual({ ...cena.t, competencia: '2027-03', versao: 2 });
    const auditorias = await auditoriasDaEdicao(cena.t.id);
    expect(auditorias).toEqual([
      expect.objectContaining({
        acao: 'titulo.editar',
        entidade_id: cena.t.id,
        usuario_id: cena.ref.usuarioId,
        antes: { competencia: '2027-01', versao: 1 },
        depois: { competencia: '2027-03', versao: 2, parcelasCanceladas: [], confirmouDuplicidade: false },
      }),
    ]);
  });

  it('só a descrição: 200, versão +1, parcelas intactas, auditoria titulo.editar só com ela', async () => {
    const cena = await cenaT1();

    const depois = await editarOk(cena, { descricao: 'Aluguel de janeiro' });

    expect(depois).toEqual({ ...cena.t, descricao: 'Aluguel de janeiro', versao: 2 });
    expect((await auditoriasDaEdicao(cena.t.id)).map((a) => [a.acao, a.depois])).toEqual([
      [
        'titulo.editar',
        {
          descricao: 'Aluguel de janeiro',
          versao: 2,
          parcelasCanceladas: [],
          confirmouDuplicidade: false,
        },
      ],
    ]);
  });

  it('pessoa, descrição e documento juntos; depois null tira o documento', async () => {
    const cena = await cenaT1();
    const outra = await referenciasExtras.outraPessoa(cena.ref);

    const cheio = await editarOk(cena, { pessoaId: outra, descricao: 'Nova', documentoNumero: 'NF 9' });
    const vazio = await editarOk(cena, { documentoNumero: null }, cheio);

    expect([cheio.pessoa.id, cheio.descricao, cheio.documentoNumero]).toEqual([outra, 'Nova', 'NF 9']);
    expect(vazio).toEqual({ ...cheio, documentoNumero: null, versao: 3 });
    const [primeira, segunda] = await auditoriasDaEdicao(cena.t.id);
    expect(primeira?.antes).toEqual({
      pessoaId: cena.ref.pessoaId,
      descricao: 'Título T1',
      documentoNumero: null,
      versao: 1,
    });
    expect(segunda?.antes).toEqual({ documentoNumero: 'NF 9', versao: 2 });
  });

  it.each<[string, unknown]>([
    ['tipo', 'receber'],
    ['status', 'liquidado'],
    ['valorTotal', '1.00'],
    ['aprovadoEm', '2027-01-01T00:00:00.000Z'],
    ['criadoPor', FANTASMA],
    ['organizacaoId', FANTASMA],
  ])('D54 a: %s no corpo → 400 e nada gravado', async (campo, valor) => {
    const cena = await cenaT1();

    const erro = await recusada(cena, { descricao: 'Nova', [campo]: valor });

    expect([erro.status, erro.codigo]).toEqual([400, 'validacao']);
  });

  it('D54 a: sem versao, só versao ou só a confirmação → 400', async () => {
    const cena = await cenaT1();

    const semVersao = await recusada(cena, { versao: undefined, descricao: 'Nova' });
    const soVersao = await recusada(cena, {});
    const soConfirmacao = await recusada(cena, { confirmarDuplicidade: true, justificativa: '1234567890' });

    expect([semVersao.status, soVersao.status, soConfirmacao.status]).toEqual([400, 400, 400]);
  });

  it('K1 (D54 k): corpo igual ao gravado → 200 com o título atual, sem gravar nem auditar', async () => {
    const cena = await cenaT1((ref) => ({
      documentoNumero: 'NF 1',
      contaPrevistaId: ref.contaId,
      encargos: { multa: '2', jurosAoMes: '1', desconto: '5.00', descontoAte: '2027-01-05' },
    }));
    const { ref, t } = cena;
    const [cat1, cat2] = ref.categorias;
    const igual = {
      pessoaId: ref.pessoaId,
      descricao: t.descricao,
      documentoNumero: 'NF 1',
      competencia: '2027-01',
      linhaDigitavel: null,
      contaPrevistaId: ref.contaId,
      parcelamento: manual(...t.parcelas.map((p) => parcela(p.valor, p.vencimento, p.id))),
      rateio: percentual([cat1, '66.6667'], [cat2, '33.3333']),
      encargos: { multa: '2.0000', jurosAoMes: '1.0000', desconto: '5.00', descontoAte: '2027-01-05' },
    };

    await semEfeito(cena, igual);
    await semEfeito(cena, { ...igual, parcelamento: iguais('100.00', 3) });
    await semEfeito(cena, { ...igual, confirmarDuplicidade: true, justificativa: 'Nota fiscal 2' });
  });
});

describe('Parcelas: modo manual (D54 c, d; RN-05, RN-06)', () => {
  it('P1 RN-18: 3→2 cancela C pelo executor (1 auditoria, 1 evento) na mesma transação de titulo.editar', async () => {
    const cena = await cenaT1();
    const { a, b, c } = idsDoT1(cena.t);

    const depois = await editarOk(cena, corpoP1(cena.t));

    expect(resumo(depois)).toEqual([
      [1, '50.00', '2027-01-10', 'aberta'],
      [2, '50.00', '2027-02-10', 'aberta'],
      [3, '33.34', '2027-03-10', 'cancelada'],
    ]);
    expect(depois.parcelas.map((p) => [p.id, p.versao])).toEqual([
      [a, 2],
      [b, 2],
      [c, 2],
    ]);
    expect([depois.valorTotal, depois.saldo]).toEqual(['100.00', '100.00']);
    expect(depois.rateio).toEqual(cena.t.rateio);
    const auditorias = await auditoriasDaEdicao(cena.t.id);
    const cancelar = auditorias.filter((linha) => linha.acao === 'parcela.cancelar');
    const edicao = auditorias.filter((linha) => linha.acao === 'titulo.editar');
    expect(auditorias).toHaveLength(2);
    expect(cancelar).toEqual([
      expect.objectContaining({
        entidade_id: c,
        usuario_id: cena.ref.usuarioId,
        antes: { status: 'aberta', versao: 1 },
        depois: { status: 'cancelada', versao: 2, origem: 'sistema' },
      }),
    ]);
    expect(Object.keys(edicao[0]?.antes ?? {}).sort()).toEqual(['parcelas', 'versao']);
    expect(edicao[0]?.antes?.parcelas).toHaveLength(3);
    expect(edicao[0]?.depois).toMatchObject({
      versao: 2,
      parcelasCanceladas: [c],
      parcelas: [
        { id: a, numero: 1, valor: '50.00', vencimento: '2027-01-10' },
        { id: b, numero: 2, valor: '50.00', vencimento: '2027-02-10' },
      ],
    });
    expect(new Set(auditorias.map((linha) => linha.transacao)).size).toBe(1);
    expect(await eventosDasParcelas(cena.t.id)).toEqual([
      {
        tipo: 'parcela.status_alterado',
        agregado_id: c,
        payload: { acao: 'cancelar', de: 'aberta', para: 'cancelada' },
      },
    ]);
  });

  it('P2: 2→3 insere D nº 3; C segue cancelada nº 3; o GET traz as 4 e as ativas somam 100,00', async () => {
    const cena = await cenaT1();
    const { c } = idsDoT1(cena.t);
    const p1 = await editarOk(cena, corpoP1(cena.t));

    const depois = await editarOk(cena, corpoP2(cena.t), p1);

    expect(depois.parcelas).toHaveLength(4);
    expect(ativas(depois).map((p) => [p.numero, p.valor, p.vencimento])).toEqual([
      [1, '33.33', '2027-01-10'],
      [2, '33.33', '2027-02-10'],
      [3, '33.34', '2027-03-10'],
    ]);
    expect(depois.parcelas.find((p) => p.id === c)).toMatchObject({
      numero: 3,
      status: 'cancelada',
      versao: 2,
    });
    expect(await eventosDasParcelas(cena.t.id)).toHaveLength(1);
  });

  it('RN-05/RN-06: 3→2→3 com rateio por valor: o total muda para 125,00 com o rateio novo', async () => {
    const cena = await cenaT1(({ categorias: [x] }) => ({ rateio: porValor([x, '100.00']) }));
    const { a, b } = idsDoT1(cena.t);
    const p1 = await editarOk(cena, corpoP1(cena.t));

    const depois = await editarOk(
      cena,
      {
        parcelamento: manual(
          parcela('50.00', '2027-01-10', a),
          parcela('25.00', '2027-03-10'),
          parcela('50.00', '2027-02-10', b),
        ),
        rateio: porValor([cena.ref.categorias[0], '125.00']),
      },
      p1,
    );

    expect(depois.valorTotal).toBe('125.00');
    expect(depois.parcelas.map((p) => [p.numero, p.valor, p.status])).toEqual([
      [1, '50.00', 'aberta'],
      [2, '50.00', 'aberta'],
      [3, '33.34', 'cancelada'],
      [3, '25.00', 'aberta'],
    ]);
    expect(await eventosDasParcelas(cena.t.id)).toHaveLength(1);
  });

  it('P7: C passa a vencer antes de A → renumera (C 1, A 2, B 3) sem esbarrar no número único', async () => {
    const cena = await cenaT1();
    const { a, b, c } = idsDoT1(cena.t);

    const depois = await editarOk(cena, {
      parcelamento: manual(
        parcela('33.34', '2027-01-05', c),
        parcela('33.33', '2027-01-10', a),
        parcela('33.33', '2027-02-10', b),
      ),
    });

    expect(depois.parcelas.map((p) => [p.numero, p.id])).toEqual([
      [1, c],
      [2, a],
      [3, b],
    ]);
  });

  it('P8: nova X empatada com B no vencimento → A 1, X 2, B 3 (ordem do corpo); C cancelada', async () => {
    const cena = await cenaT1();
    const { a, b, c } = idsDoT1(cena.t);

    const depois = await editarOk(cena, {
      parcelamento: manual(
        parcela('10.00', '2027-02-10'),
        parcela('10.00', '2027-02-10', b),
        parcela('80.00', '2027-01-10', a),
      ),
    });

    const vivas = ativas(depois);
    expect([vivas[0]?.id, vivas[2]?.id]).toEqual([a, b]);
    expect([a, b, c]).not.toContain(vivas[1]?.id);
    expect(depois.parcelas.find((p) => p.id === c)?.status).toBe('cancelada');
  });

  it('P9: id de outro título, de outra empresa, inexistente ou já cancelado → 422 parcela_inexistente', async () => {
    const cena = await cenaT1();
    const { c } = idsDoT1(cena.t);
    const p1 = await editarOk(cena, corpoP1(cena.t));
    const vizinho = await criarNa(cena, corpoUnico(cena.ref, '77.00', '2027-06-10'));
    const alheio = await cenaT1();
    const ids = [parcelaEm(vizinho, 0).id, parcelaEm(alheio.t, 0).id, FANTASMA, c];
    const antesDosOutros = [await gravadoDo(vizinho.id), await gravadoDo(alheio.t.id)];

    for (const id of ids) {
      const corpo = { parcelamento: manual(parcela('100.00', '2027-01-10', id)) };
      const erro = await recusada(cena, corpo, p1);
      expect(erro).toEqual({ status: 422, codigo: 'parcela_inexistente', detalhes: { parcelaIds: [id] } });
    }
    expect([await gravadoDo(vizinho.id), await gravadoDo(alheio.t.id)]).toEqual(antesDosOutros);
  });

  it('P10/P11: id repetido → 400 no caminho da repetida; parcela 0,00 → a mesma recusa da criação', async () => {
    const cena = await cenaT1();
    const { a } = idsDoT1(cena.t);
    const comZero = manual(parcela('100.00', '2027-01-10'), parcela('0.00', '2027-02-10'));

    const repetido = await recusada(cena, {
      parcelamento: manual(parcela('50.00', '2027-01-10', a), parcela('50.00', '2027-02-10', a)),
    });
    const zero = await recusada(cena, { parcelamento: comZero });
    const naCriacao = recusaDe(
      await criar(cena.app, cena.ref.sessao, {
        ...corpoUnico(cena.ref, '1.00', '2027-01-10'),
        parcelamento: comZero,
      }),
    );

    expect([repetido.status, repetido.detalhes]).toMatchObject([
      400,
      { campos: [{ caminho: 'parcelamento.parcelas.1.id' }] },
    ]);
    expect(zero).toEqual(naCriacao);
  });

  it('lista vazia e 361 parcelas → 400; o título nunca fica sem parcela', async () => {
    const cena = await cenaT1();
    const demais = Array.from({ length: 361 }, () => parcela('1.00', '2027-01-10'));

    const vazia = await recusada(cena, { parcelamento: manual() });
    const longa = await recusada(cena, { parcelamento: manual(...demais) });

    expect([vazia.status, longa.status]).toEqual([400, 400]);
  });
});

describe('Parcelas: partes_iguais (D54 c; D21)', () => {
  it('P3/P4: 3→2→3 reaproveita A e B pela posição; C sai e D entra', async () => {
    const cena = await cenaT1();
    const { a, b, c } = idsDoT1(cena.t);

    const duas = await editarOk(cena, { parcelamento: iguais('100.00', 2) });
    const tres = await editarOk(cena, { parcelamento: iguais('100.00', 3) }, duas);

    expect(ativas(duas).map((p) => [p.id, p.valor])).toEqual([
      [a, '50.00'],
      [b, '50.00'],
    ]);
    expect(ativas(tres).map((p) => p.valor)).toEqual(['33.33', '33.33', '33.34']);
    expect(
      ativas(tres)
        .slice(0, 2)
        .map((p) => p.id),
    ).toEqual([a, b]);
    expect(tres.parcelas.filter((p) => p.status === 'cancelada').map((p) => p.id)).toEqual([c]);
  });

  it('P5/R1/T1x: total 100,01 → 33,33 · 33,33 · 33,35, rateio 66,67 · 33,34 e /titulos/totais fecha', async () => {
    const cena = await cenaT1();

    const depois = await editarOk(cena, { parcelamento: iguais('100.01', 3) });
    const totais = await ler(cena, 'totais');

    expect(depois.parcelas.map((p) => p.valor)).toEqual(['33.33', '33.33', '33.35']);
    expect(valoresDoRateio(depois)).toEqual(['66.67', '33.34']);
    const { pagar } = z.object({ dados: TotaisDosTitulosSchema }).parse(totais.body).dados;
    expect(pagar).toMatchObject({
      quantidade: 1,
      valorTotal: '100.01',
      saldo: '100.01',
      valorBaixado: '0.00',
    });
    expect((await auditoriasDaEdicao(cena.t.id))[0]).toMatchObject({
      antes: { valorTotal: '100.00', rateio: { modo: 'percentual' } },
      depois: { valorTotal: '100.01', rateio: { modo: 'percentual' } },
    });
  });

  it('P6: 1º vencimento 31/01 → 31/01, 28/02, 31/03', async () => {
    const cena = await cenaT1();

    const depois = await editarOk(cena, { parcelamento: iguais('100.00', 3, '2027-01-31') });

    expect(depois.parcelas.map((p) => p.vencimento)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
  });

  it('T1x: depois de cancelar parcela (P1) os totais não contam a cancelada', async () => {
    const cena = await cenaT1();
    await editarOk(cena, corpoP1(cena.t));

    const { pagar } = z
      .object({ dados: TotaisDosTitulosSchema })
      .parse((await ler(cena, 'totais')).body).dados;

    expect(pagar).toMatchObject({ valorTotal: '100.00', saldo: '100.00' });
  });
});

describe('Rateio (D54 e; RN-06)', () => {
  it('R3/R4: 33,3333 · 33,3333 · 33,3334 reaplicados em 100,01 → 33,34 · 33,34 · 33,33 (a última cai)', async () => {
    const cena = await cenaT1((ref) => ({
      rateio: {
        modo: 'percentual',
        linhas: [
          { categoriaId: ref.categorias[0], percentual: '33.3333' },
          { categoriaId: ref.categorias[1], percentual: '33.3333' },
          { categoriaId: ref.categorias[0], centroDeCustoId: ref.centroId, percentual: '33.3334' },
        ],
      },
    }));

    const depois = await editarOk(cena, { parcelamento: iguais('100.01', 3) });

    expect(valoresDoRateio(cena.t)).toEqual(['33.33', '33.33', '33.34']);
    expect(valoresDoRateio(depois)).toEqual(['33.34', '33.34', '33.33']);
    expect(depois.rateio.linhas.map((linha) => linha.percentual)).toEqual(['33.3333', '33.3333', '33.3334']);
    expect(depois.rateio.linhas[2]?.centroDeCustoId).toBe(cena.ref.centroId);
  });

  it('R6: 50/50 sobre 0,01 → 422 rateio_linha_sem_valor', async () => {
    const cena = await cenaT1(({ categorias: [x, y] }) => ({ rateio: percentual([x, '50'], [y, '50']) }));

    const erro = await recusada(cena, { parcelamento: manual(parcela('0.01', '2027-01-10')) });

    expect([erro.status, erro.codigo]).toEqual([422, 'rateio_linha_sem_valor']);
  });

  it('R7/R8: por valor 60/40 com total 100,01 → 422 sem rateio; com 60,00/40,01 → 200 e auditoria com natureza', async () => {
    const cena = await cenaT1(({ categorias: [x, y] }) => ({ rateio: porValor([x, '60.00'], [y, '40.00']) }));
    const [cat1, cat2] = cena.ref.categorias;
    const parcelamento = iguais('100.01', 3);

    const sem = await recusada(cena, { parcelamento });
    const depois = await editarOk(cena, { parcelamento, rateio: porValor([cat1, '60.00'], [cat2, '40.01']) });

    expect([sem.status, sem.codigo]).toEqual([422, 'rateio_nao_fecha']);
    expect(valoresDoRateio(depois)).toEqual(['60.00', '40.01']);
    const linha = (categoriaId: string, valor: string): object => ({
      categoriaId,
      natureza: 'despesa',
      centroDeCustoId: null,
      valor,
      percentual: null,
    });
    expect((await auditoriasDaEdicao(cena.t.id))[0]).toMatchObject({
      antes: { rateio: { modo: 'valor', linhas: [linha(cat1, '60.00'), linha(cat2, '40.00')] } },
      depois: { rateio: { modo: 'valor', linhas: [linha(cat1, '60.00'), linha(cat2, '40.01')] } },
    });
    const { rows } = await dono.query('select id from titulo_rateios where titulo_id = $1', [cena.t.id]);
    expect(rows).toHaveLength(2);
  });

  it('R9: rateio novo que não fecha no total atual (60,00 + 39,99) → 422 rateio_nao_fecha', async () => {
    const cena = await cenaT1();
    const [cat1, cat2] = cena.ref.categorias;

    const erro = await recusada(cena, { rateio: porValor([cat1, '60.00'], [cat2, '39.99']) });

    expect([erro.status, erro.codigo]).toEqual([422, 'rateio_nao_fecha']);
  });

  it('R10: idêntico na mesma ordem → sem mudança; reordenado → grava na ordem nova', async () => {
    const cena = await cenaT1();
    const [cat1, cat2] = cena.ref.categorias;

    await semEfeito(cena, { rateio: percentual([cat1, '66.6667'], [cat2, '33.3333']) });
    const depois = await editarOk(cena, { rateio: percentual([cat2, '33.3333'], [cat1, '66.6667']) });

    expect(depois.rateio.linhas.map((linha) => [linha.categoriaId, linha.valor])).toEqual([
      [cat2, '33.33'],
      [cat1, '66.67'],
    ]);
    expect(depois.parcelas).toEqual(cena.t.parcelas);
  });

  it('troca do modo percentual para valor, com 1 linha e centro de custo', async () => {
    const cena = await cenaT1();
    const linha = {
      categoriaId: cena.ref.categorias[1],
      centroDeCustoId: cena.ref.centroId,
      valor: '100.00',
    };

    const depois = await editarOk(cena, { rateio: { modo: 'valor', linhas: [linha] } });

    expect(depois.rateio).toEqual({ modo: 'valor', linhas: [{ ...linha, percentual: null }] });
  });
});

/** Multa 2%, juros 1% e o desconto dado até 05/01/2027. */
const comDesconto = (desconto: string): object => ({
  encargos: { multa: '2', jurosAoMes: '1', desconto, descontoAte: '2027-01-05' },
});

const SEM_ENCARGOS = { multa: '0.0000', jurosAoMes: '0.0000', desconto: '0.00', descontoAte: null };

describe('Encargos (D54 f): iguais em todas e conferidos nas parcelas finais', () => {
  it('E1/E2: desconto 33,32 com B a 33,00 ou 33,32 → 422 parcela 2; B a 33,33 → 200', async () => {
    const cena = await cenaT1(() => comDesconto('33.32'));
    const { a, b, c } = idsDoT1(cena.t);
    const comB = (valorB: string, valorC: string): object => ({
      parcelamento: manual(
        parcela('33.33', '2027-01-10', a),
        parcela(valorB, '2027-02-10', b),
        parcela(valorC, '2027-03-10', c),
      ),
    });
    const naParcela2 = {
      status: 422,
      codigo: 'encargos_invalidos',
      detalhes: { motivo: 'desconto_maior_que_parcela', parcela: 2 },
    };

    expect(await recusada(cena, comB('33.00', '33.67'))).toEqual(naParcela2);
    expect(await recusada(cena, comB('33.32', '33.35'))).toEqual(naParcela2);
    expect(ativas(await editarOk(cena, comB('33.33', '33.35')))).toHaveLength(3);
  });

  it('E3/E4: partes_iguais 100,00 × 4 → 422 parcela 1; P1 → 200 com os mesmos encargos em A e B', async () => {
    const cena = await cenaT1(() => comDesconto('33.32'));

    const quatro = await recusada(cena, { parcelamento: iguais('100.00', 4) });
    const depois = await editarOk(cena, corpoP1(cena.t));

    expect(quatro).toEqual({
      status: 422,
      codigo: 'encargos_invalidos',
      detalhes: { motivo: 'desconto_maior_que_parcela', parcela: 1 },
    });
    const gravados = { multa: '2.0000', jurosAoMes: '1.0000', desconto: '33.32', descontoAte: '2027-01-05' };
    expect(ativas(depois).map((p) => p.encargos)).toEqual([gravados, gravados]);
  });

  it('E5: parcela nova nasce com os encargos gravados', async () => {
    const cena = await cenaT1(() => comDesconto('5.00'));
    const p1 = await editarOk(cena, corpoP1(cena.t));

    const depois = await editarOk(cena, corpoP2(cena.t), p1);

    const gravados = { multa: '2.0000', jurosAoMes: '1.0000', desconto: '5.00', descontoAte: '2027-01-05' };
    expect(ativas(depois).map((p) => p.encargos)).toEqual([gravados, gravados, gravados]);
  });

  it('E6: A vencendo 04/01 com desconto até 05/01 → 422 parcela 1; 05/01 → 200', async () => {
    const cena = await cenaT1(() => comDesconto('5.00'));
    const { a, b, c } = idsDoT1(cena.t);
    const comA = (vencimento: string): object => ({
      parcelamento: manual(
        parcela('33.33', vencimento, a),
        parcela('33.33', '2027-02-10', b),
        parcela('33.34', '2027-03-10', c),
      ),
    });

    const antes = await recusada(cena, comA('2027-01-04'));
    const limite = await editarOk(cena, comA('2027-01-05'));

    expect([antes.codigo, antes.detalhes]).toEqual([
      'encargos_invalidos',
      { motivo: 'desconto_depois_do_vencimento', parcela: 1 },
    ]);
    expect(parcelaEm(limite, 0).vencimento).toBe('2027-01-05');
  });

  it('E7/E8: null zera em todas; novos valem para todas; cada parcela sobe a versão; total igual', async () => {
    const cena = await cenaT1(() => comDesconto('5.00'));

    const zerado = await editarOk(cena, { encargos: null });
    const novo = await editarOk(
      cena,
      { encargos: { multa: '0', jurosAoMes: '0', desconto: '1.00', descontoAte: '2027-01-05' } },
      zerado,
    );

    expect(zerado.parcelas.map((p) => [p.encargos, p.versao])).toEqual(Array(3).fill([SEM_ENCARGOS, 2]));
    expect(novo.parcelas.map((p) => [p.encargos.desconto, p.encargos.descontoAte, p.versao])).toEqual(
      Array(3).fill(['1.00', '2027-01-05', 3]),
    );
    expect((await auditoriasDaEdicao(cena.t.id)).map((a) => Object.keys(a.antes ?? {}).sort())).toEqual(
      Array(2).fill(['parcelas', 'versao']),
    );
  });
});

describe('Conta prevista (D54 g)', () => {
  it('G1/G2: vai para todas; a parcela nova herda a conta comum; null tira de todas', async () => {
    const cena = await cenaT1();
    const { contaId } = cena.ref;

    const comConta = await editarOk(cena, { contaPrevistaId: contaId });
    const duas = await editarOk(cena, corpoP1(cena.t), comConta);
    const tres = await editarOk(cena, corpoP2(cena.t), duas);
    const semConta = await editarOk(cena, { contaPrevistaId: null }, tres);

    expect(comConta.parcelas.map((p) => p.contaPrevistaId)).toEqual([contaId, contaId, contaId]);
    expect(ativas(tres).map((p) => p.contaPrevistaId)).toEqual([contaId, contaId, contaId]);
    expect(ativas(semConta).map((p) => p.contaPrevistaId)).toEqual([null, null, null]);
  });

  it('G1: conta e parcela nova no mesmo corpo → a conta vale também para a nova', async () => {
    const cena = await cenaT1();
    const p1 = await editarOk(cena, corpoP1(cena.t));

    const depois = await editarOk(cena, { ...corpoP2(cena.t), contaPrevistaId: cena.ref.contaId }, p1);

    expect(new Set(ativas(depois).map((p) => p.contaPrevistaId))).toEqual(new Set([cena.ref.contaId]));
  });

  it('G2: contas divergentes → as mantidas conservam a delas e a nova nasce sem conta', async () => {
    const cena = await cenaT1(({ contaId }) => ({ contaPrevistaId: contaId }));
    const { a } = idsDoT1(cena.t);
    const p1 = await editarOk(cena, corpoP1(cena.t));
    await dono.query('update parcelas set conta_prevista_id = null where id = $1', [a]);

    const depois = await editarOk(cena, corpoP2(cena.t), p1);

    expect(ativas(depois).map((p) => p.contaPrevistaId)).toEqual([null, cena.ref.contaId, null]);
  });
});

describe('Referências (D54 h): só o que entra de novo é conferido', () => {
  it('pessoa, categoria, centro e conta desativados e já vinculados não travam a edição', async () => {
    const cena = await cenaT1((ref) => ({
      contaPrevistaId: ref.contaId,
      rateio: {
        modo: 'percentual',
        linhas: [{ categoriaId: ref.categorias[0], centroDeCustoId: ref.centroId, percentual: '100' }],
      },
    }));
    const { pessoaId, categorias, centroId, contaId } = cena.ref;
    await desativar('pessoas', pessoaId);
    await desativar('categorias', categorias[0]);
    await desativar('centros_custo', centroId);
    await desativar('contas_financeiras', contaId);

    const texto = await editarOk(cena, { descricao: 'Corrigida' });
    const rateio = percentual([categorias[0], '50'], [categorias[1], '50']);
    const comTudo = { pessoaId, contaPrevistaId: contaId, rateio, ...corpoP1(cena.t) };
    const duas = await editarOk(cena, comTudo, texto);
    const tres = await editarOk(cena, corpoP2(cena.t), duas);

    expect(valoresDoRateio(tres)).toEqual(['50.00', '50.00']);
    expect(ativas(tres).map((p) => p.contaPrevistaId)).toEqual([contaId, contaId, contaId]);
  });

  it('novas e inativas (ou categoria sintética) → 422 com o id', async () => {
    const cena = await cenaT1();
    const { ref } = cena;
    const pessoaId = await referenciasExtras.pessoaInativa(ref);
    const inativa = await referenciasExtras.categoriaInativa(ref);
    const sintetica = await referenciasExtras.categoriaSintetica(ref);
    const centroDeCustoId = await referenciasExtras.centroInativo(ref);
    const contaPrevistaId = await referenciasExtras.contaInativa(ref);
    const linha = { categoriaId: ref.categorias[0], centroDeCustoId, percentual: '100' };

    const recusas = [
      await recusada(cena, { pessoaId }),
      await recusada(cena, { rateio: percentual([inativa, '100']) }),
      await recusada(cena, { rateio: percentual([sintetica, '100']) }),
      await recusada(cena, { rateio: { modo: 'percentual', linhas: [linha] } }),
      await recusada(cena, { contaPrevistaId }),
    ];

    expect(recusas).toEqual([
      { status: 422, codigo: 'pessoa_inativa', detalhes: { pessoaId } },
      { status: 422, codigo: 'categoria_inativa', detalhes: { categoriaIds: [inativa] } },
      { status: 422, codigo: 'categoria_sintetica', detalhes: { categoriaIds: [sintetica] } },
      { status: 422, codigo: 'centro_custo_inativo', detalhes: { centroDeCustoIds: [centroDeCustoId] } },
      { status: 422, codigo: 'conta_inativa', detalhes: { contaPrevistaId } },
    ]);
  });

  it('RLS: pessoa, categoria, centro e conta de outra empresa → 422 *_inexistente', async () => {
    const cena = await cenaT1();
    const outra: Referencias = await referencias(cena.app);
    const { pessoaId, centroId: centroDeCustoId, contaId: contaPrevistaId } = outra;
    const [categoriaId] = outra.categorias;
    const linha = { categoriaId: cena.ref.categorias[0], centroDeCustoId, percentual: '100' };

    const recusas = [
      await recusada(cena, { pessoaId }),
      await recusada(cena, { rateio: percentual([categoriaId, '100']) }),
      await recusada(cena, { rateio: { modo: 'percentual', linhas: [linha] } }),
      await recusada(cena, { contaPrevistaId }),
    ];

    expect(recusas).toEqual([
      { status: 422, codigo: 'pessoa_inexistente', detalhes: { pessoaId } },
      { status: 422, codigo: 'categoria_inexistente', detalhes: { categoriaIds: [categoriaId] } },
      { status: 422, codigo: 'centro_custo_inexistente', detalhes: { centroDeCustoIds: [centroDeCustoId] } },
      { status: 422, codigo: 'conta_inexistente', detalhes: { contaPrevistaId } },
    ]);
  });
});

/** Boleto de 150,00; fator 1687 = 10/01/2027, 1697 = 20/01/2027. */
const boleto = (fator = '1687', valor = '0000015000', livre?: string): string =>
  linhaBancaria({ fator, valor, ...(livre === undefined ? {} : { livre }) });

/** T2 do parecer: uma parcela de 150,00 em 10/01/2027 com o boleto igual. */
const cenaT2 = async (linhaDigitavel: string | null = boleto()): Promise<CenaComTitulo> =>
  cenaT1((ref) => ({
    ...corpoUnico(ref, '150.00', '2027-01-10'),
    ...(linhaDigitavel === null ? {} : { linhaDigitavel }),
  }));

const unica = (cena: CenaComTitulo, valor: string, vencimento: string): object => ({
  parcelamento: manual(parcela(valor, vencimento, parcelaEm(cena.t, 0).id)),
});

describe('Linha digitável (D54 i; RN-07a)', () => {
  it('L1: linha e parcela inalteradas não são relidas (linha gravada com DV inválido não trava a descrição)', async () => {
    const cena = await cenaT2(null);
    const invalida = linhaDeTeste();
    await dono.query('update titulos set linha_digitavel = $2 where id = $1', [cena.t.id, invalida]);

    const depois = await editarOk(cena, { descricao: 'Nova' });
    const relida = await recusada(cena, unica(cena, '151.00', '2027-01-10'), depois);

    expect(depois.linhaDigitavel).toBe(invalida);
    expect([relida.status, relida.codigo]).toEqual([422, 'linha_digitavel_invalida']);
  });

  it('L2/L3: parcela que diverge da linha gravada → 422 com os campos e o lido, sem devolver a linha', async () => {
    const cena = await cenaT2();

    const valor = await recusada(cena, unica(cena, '149.99', '2027-01-10'));
    const vencimento = await recusada(cena, unica(cena, '150.00', '2027-01-11'));
    const dois = await recusada(cena, unica(cena, '149.99', '2027-01-11'));

    expect([valor, vencimento, dois].map((erro) => [erro.status, erro.codigo])).toEqual(
      Array(3).fill([422, 'linha_digitavel_divergente']),
    );
    expect(valor.detalhes).toEqual({ campos: ['valor'], valorDaLinha: '150.00' });
    expect(vencimento.detalhes).toEqual({ campos: ['vencimento'], vencimentoDaLinha: '2027-01-10' });
    expect(dois.detalhes).toEqual({
      campos: ['valor', 'vencimento'],
      valorDaLinha: '150.00',
      vencimentoDaLinha: '2027-01-10',
    });
  });

  it('L4: null tira a linha e libera o valor; auditoria antes/depois', async () => {
    const cena = await cenaT2();

    const depois = await editarOk(cena, { linhaDigitavel: null, ...unica(cena, '149.99', '2027-01-10') });

    expect([depois.linhaDigitavel, depois.valorTotal]).toEqual([null, '149.99']);
    expect((await auditoriasDaEdicao(cena.t.id))[0]).toMatchObject({
      antes: { linhaDigitavel: boleto(), valorTotal: '150.00' },
      depois: { linhaDigitavel: null, valorTotal: '149.99' },
    });
  });

  it('L5 RN-07a: linha nova com a parcela nova → 200; usada em título aberto → 409; só em cancelado → 200', async () => {
    const cena = await cenaT2();
    const nova = boleto('1697');
    const corpo = { linhaDigitavel: nova, ...unica(cena, '150.00', '2027-01-20') };
    const outro = await existente(cena.ref, { linhaDigitavel: nova });

    const emUso = await recusada(cena, corpo);
    await cancelarTitulo(outro.tituloId);
    const depois = await editarOk(cena, corpo);

    expect(emUso).toEqual({ status: 409, codigo: 'linha_digitavel_duplicada', detalhes: {} });
    expect([depois.linhaDigitavel, parcelaEm(depois, 0).vencimento]).toEqual([nova, '2027-01-20']);
  });

  it('L6: a mesma linha reenviada (com separadores) não é mudança nem colide com o próprio título', async () => {
    const cena = await cenaT2();
    const d = boleto();

    await semEfeito(cena, { linhaDigitavel: `${d.slice(0, 5)}.${d.slice(5, 10)} ${d.slice(10)}` });
    const depois = await editarOk(cena, { linhaDigitavel: d, descricao: 'Nova' });

    expect(depois.linhaDigitavel).toBe(d);
  });

  it('L7: boleto sem valor só confere vencimento; arrecadação 6 só valor; 7 não confere nada', async () => {
    const cena = await cenaT2(null);
    const semValor = { linhaDigitavel: boleto('1687', '0000000000') };
    const comValor = { linhaDigitavel: linhaDeArrecadacao({ identificador: '6', valor: '00000015000' }) };
    const livre = { linhaDigitavel: linhaDeArrecadacao({ identificador: '7', valor: '00000015000' }) };

    const venc = await recusada(cena, { ...semValor, ...unica(cena, '9.00', '2027-01-11') });
    const valor = await recusada(cena, { ...comValor, ...unica(cena, '9.00', '2027-01-11') });
    const t1 = await editarOk(cena, { ...semValor, ...unica(cena, '9.00', '2027-01-10') });
    const t2 = await editarOk(cena, { ...comValor, ...unica(cena, '150.00', '2027-03-11') }, t1);
    const t3 = await editarOk(cena, { ...livre, ...unica(cena, '8.00', '2027-04-11') }, t2);

    expect([venc.detalhes.campos, valor.detalhes.campos]).toEqual([['vencimento'], ['valor']]);
    expect(t3.linhaDigitavel).toBe(livre.linhaDigitavel);
  });

  it('L8: 2 parcelas com a linha gravada → 422; com linha no corpo → 400; T1 (3 parcelas) ganhar linha → 422', async () => {
    const cena = await cenaT2();
    const parcelamento = iguais('150.00', 2);
    const tres = await criarNa(cena, {
      ...corpoUnico(cena.ref, '30.00', '2027-05-10'),
      parcelamento: iguais('30.00', 3),
    });
    const motivo = { motivo: 'linha_digitavel_exige_parcela_unica' };

    const gravada = await recusada(cena, { parcelamento });
    const noCorpo = await recusada(cena, { parcelamento, linhaDigitavel: boleto('1697') });
    const semParcelas = await recusada(cena, { linhaDigitavel: boleto('1697') }, tres);

    expect(gravada).toEqual({ status: 422, codigo: 'parcelamento_invalido', detalhes: motivo });
    expect([noCorpo.status, noCorpo.detalhes]).toMatchObject([
      400,
      { campos: [{ caminho: 'linhaDigitavel' }] },
    ]);
    expect(semParcelas).toEqual({ status: 422, codigo: 'parcelamento_invalido', detalhes: motivo });
  });

  it('DV errado na linha nova → 422 linha_digitavel_invalida, sem a linha na resposta', async () => {
    const cena = await cenaT2();
    const errada = trocarDigito(boleto('1697'), 2);

    const erro = await recusada(cena, { linhaDigitavel: errada });

    expect([erro.status, erro.codigo]).toEqual([422, 'linha_digitavel_invalida']);
    expect(JSON.stringify(erro)).not.toContain(errada);
  });
});

describe('Referências já vinculadas e desativadas (D54 g, h)', () => {
  it('pessoa desativada: só a descrição → 200', async () => {
    const cena = await cenaT1();
    await desativar('pessoas', cena.ref.pessoaId);

    expect((await editarOk(cena, { descricao: 'Corrigida' })).pessoa.id).toBe(cena.ref.pessoaId);
  });

  it('categoria desativada mantida com o percentual reaplicado no total novo → 200; nova → 422', async () => {
    const cena = await cenaT1();
    const [cat1] = cena.ref.categorias;
    await desativar('categorias', cat1);
    const nova = await referenciasExtras.categoriaInativa(cena.ref);

    const depois = await editarOk(cena, { parcelamento: iguais('100.01', 3) });
    const erro = await recusada(cena, { rateio: percentual([cat1, '50'], [nova, '50']) }, depois);

    expect(valoresDoRateio(depois)).toEqual(['66.67', '33.34']);
    expect(erro).toEqual({ status: 422, codigo: 'categoria_inativa', detalhes: { categoriaIds: [nova] } });
  });

  it('conta desativada: herdada pela parcela nova → 200; enviada igual à de todas → 200 sem mudança', async () => {
    const cena = await cenaT1(({ contaId }) => ({ contaPrevistaId: contaId }));
    const { contaId } = cena.ref;
    await desativar('contas_financeiras', contaId);

    await semEfeito(cena, { contaPrevistaId: contaId });
    const depois = await editarOk(cena, { parcelamento: iguais('100.00', 4) });

    expect(depois.parcelas.map((p) => p.contaPrevistaId)).toEqual(Array(4).fill(contaId));
  });

  it('contas divergentes (A com X desativada, B sem conta): enviar X é uso novo → 422 conta_inativa', async () => {
    const cena = await cenaT1(({ contaId }) => ({ contaPrevistaId: contaId }));
    const contaPrevistaId = cena.ref.contaId;
    await dono.query('update parcelas set conta_prevista_id = null where id = $1', [idsDoT1(cena.t).b]);
    await desativar('contas_financeiras', contaPrevistaId);

    const erro = await recusada(cena, { contaPrevistaId });

    expect(erro).toEqual({ status: 422, codigo: 'conta_inativa', detalhes: { contaPrevistaId } });
  });
});

describe('UUID em maiúsculas é o mesmo id (RFC 9562)', () => {
  it('pessoaId igual ao gravado, em maiúsculas → 200 sem gravar nem auditar', async () => {
    const cena = await cenaT1();

    await semEfeito(cena, { pessoaId: cena.ref.pessoaId.toUpperCase() });
  });

  it('contaPrevistaId igual à gravada, em maiúsculas → 200 sem gravar nem auditar', async () => {
    const cena = await cenaT1(({ contaId }) => ({ contaPrevistaId: contaId }));

    await semEfeito(cena, { contaPrevistaId: cena.ref.contaId.toUpperCase() });
  });

  it('rateio igual ao gravado com categoriaId em maiúsculas → 200 sem gravar nem auditar', async () => {
    const cena = await cenaT1();
    const [cat1, cat2] = cena.ref.categorias;

    await semEfeito(cena, {
      rateio: percentual([cat1.toUpperCase(), '66.6667'], [cat2.toUpperCase(), '33.3333']),
    });
  });

  it('parcelas[].id em maiúsculas → altera a mesma parcela', async () => {
    const cena = await cenaT1();
    const { a } = idsDoT1(cena.t);

    const depois = await editarOk(cena, {
      parcelamento: manual(parcela('100.00', '2027-01-10', a.toUpperCase())),
    });

    expect(ativas(depois).map((p) => p.id)).toEqual([a]);
  });

  it('a mesma parcela em maiúsculas e minúsculas no corpo → 400 (id repetido)', async () => {
    const cena = await cenaT1();
    const { a } = idsDoT1(cena.t);

    const erro = await recusada(cena, {
      parcelamento: manual(
        parcela('50.00', '2027-01-10', a),
        parcela('50.00', '2027-02-10', a.toUpperCase()),
      ),
    });

    expect([erro.status, erro.codigo]).toEqual([400, 'validacao']);
  });
});

/** T3: outro título da mesma pessoa com uma parcela de 50,00 em 10/02/2027 (a B do P1). */
const PAR_DO_P1 = { valor: '50.00', vencimento: '2027-02-10' };
const CONFIRMADO = { confirmarDuplicidade: true, justificativa: 'Nota fiscal 2' };

describe('RN-07b na edição (D54 j)', () => {
  it('D1/D2 RN-18: P1 colide com T3 → 422; confirmado → 200 com titulo.confirmar_duplicidade', async () => {
    const cena = await cenaT1();
    const { tituloId, parcelaId } = await existente(cena.ref, PAR_DO_P1);

    const erro = await recusada(cena, corpoP1(cena.t));
    await editarOk(cena, { ...corpoP1(cena.t), ...CONFIRMADO });

    expect([erro.status, erro.codigo]).toEqual([422, 'possivel_duplicidade']);
    expect(erro.detalhes.existentes).toEqual([
      expect.objectContaining({ tituloId, parcelaId, ...PAR_DO_P1 }),
    ]);
    const doTitulo = (await auditoriasDaEdicao(cena.t.id)).filter((a) => a.entidade_id === cena.t.id);
    expect(doTitulo.map((a) => a.acao)).toEqual(['titulo.editar', 'titulo.confirmar_duplicidade']);
    expect(doTitulo[0]?.depois).toMatchObject({ confirmouDuplicidade: true });
    expect(doTitulo[1]?.depois).toEqual({
      justificativa: 'Nota fiscal 2',
      existentes: [{ tituloId, parcelaId, numero: 1, ...PAR_DO_P1 }],
      haMais: false,
    });
  });

  it('RN-17, RN-07b: confirmar com justificativa curta ou ausente → 422; justificativa sozinha não confirma → 422', async () => {
    const cena = await cenaT1();
    await existente(cena.ref, PAR_DO_P1);
    const p1 = corpoP1(cena.t);

    const curta = await recusada(cena, { ...p1, ...CONFIRMADO, justificativa: '123456789' });
    const ausente = await recusada(cena, { ...p1, confirmarDuplicidade: true });
    const sozinha = await recusada(cena, { ...p1, justificativa: 'Nota fiscal 2' });

    expect([curta.codigo, ausente.codigo]).toEqual(Array(2).fill('justificativa_obrigatoria'));
    expect([curta.status, ausente.status]).toEqual([422, 422]);
    expect([sozinha.status, sozinha.codigo]).toEqual([422, 'possivel_duplicidade']);
  });

  it('D3: a parcela passa a ser igual a outra do próprio título → 200 (o próprio não conta)', async () => {
    const cena = await cenaT1();
    const { a, b } = idsDoT1(cena.t);
    const p1 = await editarOk(cena, corpoP1(cena.t));

    const depois = await editarOk(
      cena,
      { parcelamento: manual(parcela('50.00', '2027-02-10', a), parcela('50.00', '2027-02-10', b)) },
      p1,
    );

    expect(ativas(depois).map((p) => p.id)).toEqual([a, b]);
  });

  it('D4: parcela mantida igual à de T3: descrição, encargos, conta e renumeração não disparam', async () => {
    const cena = await cenaT1();
    const { a, b, c } = idsDoT1(cena.t);
    await existente(cena.ref, { valor: '33.33', vencimento: '2027-02-10' });

    const t1 = await editarOk(cena, { descricao: 'Nova', ...comDesconto('1.00') });
    const t2 = await editarOk(cena, { contaPrevistaId: cena.ref.contaId }, t1);
    const t3 = await editarOk(
      cena,
      {
        parcelamento: manual(
          parcela('33.34', '2027-01-05', c),
          parcela('33.33', '2027-01-10', a),
          parcela('33.33', '2027-02-10', b),
        ),
      },
      t2,
    );

    expect(t3.parcelas.map((p) => p.id)).toEqual([c, a, b]);
  });

  it('D5/D6: trocar a pessoa confere todas: receber ou cancelado → 200; rejeitado ou liquidada → 422', async () => {
    const cena = await cenaT1();
    const par = { valor: '33.33', vencimento: '2027-01-10' };
    const [comReceber, comCancelado, comRejeitado, comLiquidada] = [
      await referenciasExtras.outraPessoa(cena.ref),
      await referenciasExtras.outraPessoa(cena.ref),
      await referenciasExtras.outraPessoa(cena.ref),
      await referenciasExtras.outraPessoa(cena.ref),
    ];
    await existente(cena.ref, { ...par, pessoaId: comReceber, tipo: 'receber' });
    const cancelado = await existente(cena.ref, { ...par, pessoaId: comCancelado });
    await cancelarTitulo(cancelado.tituloId);
    const rejeitado = await existente(cena.ref, {
      ...par,
      pessoaId: comRejeitado,
      status: 'aguardando_aprovacao',
    });
    await levarTituloA(rejeitado.tituloId, 'rejeitado');
    const liquidada = await existente(cena.ref, { ...par, pessoaId: comLiquidada });
    await baixarParcela(liquidada.parcelaId, par.valor);

    const e1 = await recusada(cena, { pessoaId: comRejeitado });
    const e2 = await recusada(cena, { pessoaId: comLiquidada });
    const t1 = await editarOk(cena, { pessoaId: comReceber });
    const t2 = await editarOk(cena, { pessoaId: comCancelado }, t1);

    expect([e1, e2].map((e) => [e.codigo, e.detalhes.existentes])).toEqual([
      ['possivel_duplicidade', [expect.objectContaining({ parcelaId: rejeitado.parcelaId })]],
      ['possivel_duplicidade', [expect.objectContaining({ parcelaId: liquidada.parcelaId })]],
    ]);
    expect(t2.pessoa.id).toBe(comCancelado);
  });
});

describe('Quando o título aceita edição (D54 b; RN-05, RN-13)', () => {
  it('B1: com 10,00 baixados em B → 422 titulo_com_baixas, até para a descrição', async () => {
    const cena = await cenaT1();
    await baixarParcela(idsDoT1(cena.t).b, '10.00');

    const texto = await recusada(cena, { descricao: 'Nova' });
    const parcelas = await recusada(cena, corpoP1(cena.t));

    const esperado = { status: 422, codigo: 'titulo_com_baixas', detalhes: {} };
    expect([texto, parcelas]).toEqual([esperado, esperado]);
  });

  it('B1: baixa estornada (baixado 0,00 de novo) → volta a editar', async () => {
    const cena = await cenaT1();
    await baixarParcela(idsDoT1(cena.t).b, '10.00');
    await baixarParcela(idsDoT1(cena.t).b, '0.00');

    await editarOk(cena, corpoP1(cena.t));
  });

  it('B2: cancelado e liquidado → 422 titulo_nao_editavel com o status', async () => {
    const cena = await cenaT1();
    const outro = await criarNa(cena, corpoUnico(cena.ref, '10.00', '2027-06-10'));
    await cancelarTitulo(cena.t.id);
    await baixarParcela(parcelaEm(outro, 0).id, '10.00');
    await levarTituloA(outro.id, 'liquidado');

    const cancelado = await recusada(cena, { descricao: 'Nova' });
    const liquidado = await recusada(cena, { versao: outro.versao + 1, descricao: 'Nova' }, outro);

    expect([cancelado, liquidado]).toEqual([
      { status: 422, codigo: 'titulo_nao_editavel', detalhes: { status: 'cancelado' } },
      { status: 422, codigo: 'titulo_nao_editavel', detalhes: { status: 'liquidado' } },
    ]);
  });

  it('D54 m: rejeitado e aguardando_aprovacao: edição não sensível não muda o status', async () => {
    const cena = await cenaT1();
    for (const status of ['aguardando_aprovacao', 'rejeitado'] as const) {
      const { tituloId } = await existente(cena.ref, { valor: '10.00' });
      await dono.query(
        `insert into titulo_rateios (id, organizacao_id, titulo_id, categoria_id, valor)
         values (gen_random_uuid(), $1, $2, $3, 10.00)`,
        [cena.ref.empresa, tituloId, cena.ref.categorias[0]],
      );
      await levarTituloA(tituloId, status);
      const t = tituloDe(await ler(cena, tituloId));

      const depois = await editarOk(cena, { descricao: `Editado ${status}` }, t);

      expect([depois.status, depois.aprovadoEm]).toEqual([status, null]);
    }
  });
});

describe('Acesso a PATCH /titulos/:id', () => {
  it.each([['leitura'], ['aprovador']] as const)('papel %s (sem titulos.editar) → 403', async (papel) => {
    const cena = await cenaT1();
    const antes = await gravadoDo(cena.t.id);
    const membro = await criarMembro(cena.ref.empresa, { papel });

    const resposta = await editar(cena.app, await entrar(cena.app, membro.email), {
      id: cena.t.id,
      corpo: { versao: 1, descricao: 'Nova' },
    });

    expect(recusaDe(resposta)).toMatchObject({ status: 403, codigo: 'sem_permissao' });
    expect(await gravadoDo(cena.t.id)).toEqual(antes);
  });

  it('titulos.editar sem titulos.ver → 403 (a resposta traz o título completo) e nada muda', async () => {
    const cena = await cenaT1();
    const antes = await gravadoDo(cena.t.id);
    const cego = await criarMembro(cena.ref.empresa, { papel: 'operador', negadas: ['titulos.ver'] });

    const resposta = await editar(cena.app, await entrar(cena.app, cego.email), {
      id: cena.t.id,
      corpo: { versao: 1, descricao: 'Nova' },
    });

    expect(recusaDe(resposta)).toEqual({
      status: 403,
      codigo: 'sem_permissao',
      detalhes: { permissao: 'titulos.ver' },
    });
    expect(await gravadoDo(cena.t.id)).toEqual(antes);
  });

  it('Operador edita (ator na auditoria; acoesPermitidas só editar) e não confirma duplicidade (403)', async () => {
    const cena = await cenaT1();
    const operador = await criarMembro(cena.ref.empresa, { papel: 'operador' });
    const sessao = await entrar(cena.app, operador.email);
    const { id } = cena.t;

    const ok = await editar(cena.app, sessao, { id, corpo: { versao: 1, ...corpoP1(cena.t) } });
    const confirmar = await editar(cena.app, sessao, {
      id,
      corpo: { versao: 2, descricao: 'Nova', confirmarDuplicidade: true },
    });

    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(tituloDe(ok).acoesPermitidas).toEqual(['editar', 'anexar']);
    const autores = (await auditoriasDaEdicao(id)).map((a) => a.usuario_id);
    expect(autores).toEqual([operador.usuarioId, operador.usuarioId]);
    expect(recusaDe(confirmar)).toEqual({
      status: 403,
      codigo: 'sem_permissao',
      detalhes: { permissao: 'titulos.confirmar_duplicidade' },
    });
  });

  it('sem sessão → 401; sem CSRF → 403; sem Idempotency-Key → 400; nada gravado', async () => {
    const cena = await cenaT1();
    const { sessao } = cena.ref;
    const antes = await gravadoDo(cena.t.id);
    const corpo = { versao: 1, descricao: 'Nova' };
    const patch = (): request.Test => request(cena.app).patch(`${ROTA}/${cena.t.id}`);

    const semSessao = await patch().set('Idempotency-Key', novaChave('titulos')).send(corpo);
    const semCsrf = await patch()
      .set('Cookie', `sid=${sessao.sid}`)
      .set('Idempotency-Key', novaChave('titulos'))
      .send(corpo);
    const semChave = await patch()
      .set('Cookie', `sid=${sessao.sid}`)
      .set('X-CSRF-Token', sessao.csrf)
      .send(corpo);

    expect(semSessao.status).toBe(401);
    expect(recusaDe(semCsrf)).toMatchObject({ status: 403, codigo: 'csrf_invalido' });
    expect(recusaDe(semChave)).toMatchObject({ status: 400, codigo: 'idempotency_key_obrigatoria' });
    expect(await gravadoDo(cena.t.id)).toEqual(antes);
  });

  it('RLS: título de outra empresa → 404 igual ao inexistente, e ele não muda; id malformado → 400', async () => {
    const cena = await cenaT1();
    const alheio = await cenaT1();
    const corpo = { versao: 1, descricao: 'Invadido' };

    const deOutra = await recusada({ ...cena, t: alheio.t }, { descricao: 'Invadido' });
    const inexistente = await editar(cena.app, cena.ref.sessao, { id: FANTASMA, corpo });
    const malformado = await editar(cena.app, cena.ref.sessao, { id: 'abc', corpo });

    expect(deOutra).toMatchObject({ status: 404, codigo: 'nao_encontrado' });
    expect(recusaDe(inexistente)).toEqual(deOutra);
    expect(malformado.status).toBe(400);
  });

  it('D52 l: modulo_inativo não se aplica (contas a pagar e a receber sempre ativos): plano sem módulos → 200', async () => {
    const cena = await cenaT1();
    await assinar({ organizacaoId: cena.ref.empresa }, { modulos: [] });

    await editarOk(cena, { descricao: 'Nova' });
  });

  it('D54 o: o teto de 30 escritas por minuto é o mesmo do POST (1 criação + 29 edições; a 31ª → 429)', async () => {
    const cena = await cenaT1();
    const pedido = { id: cena.t.id, corpo: { versao: 1, descricao: cena.t.descricao } };
    for (let i = 0; i < 29; i += 1) {
      expect((await editar(cena.app, cena.ref.sessao, pedido)).status).toBe(200);
    }

    const excedente = await editar(cena.app, cena.ref.sessao, pedido);

    expect(recusaDe(excedente)).toMatchObject({ status: 429, codigo: 'limite_excedido' });
  }, 30_000);
});

describe('Versão e Idempotency-Key', () => {
  it('versão velha ou à frente → 409 estado_alterado com a atual; nada gravado', async () => {
    const cena = await cenaT1();
    const atual = await editarOk(cena, { descricao: 'Nova' });

    const velha = await recusada(cena, { descricao: 'Outra' });
    const frente = await recusada(cena, { versao: 3, descricao: 'Outra' }, atual);

    const esperado = { status: 409, codigo: 'estado_alterado', detalhes: { versao: 2 } };
    expect([velha, frente]).toEqual([esperado, esperado]);
  });

  it('replay: mesma chave e corpo → a mesma resposta e uma gravação; outro corpo → 409 idempotencia_conflito', async () => {
    const cena = await cenaT1();
    const { sessao } = cena.ref;
    const pedido = {
      id: cena.t.id,
      corpo: { versao: 1, ...corpoP1(cena.t) },
      chave: novaChave('titulos'),
    };

    const primeira = await editar(cena.app, sessao, pedido);
    const gravado = await gravadoDo(cena.t.id);
    const replay = await editar(cena.app, sessao, pedido);
    const outroCorpo = await editar(cena.app, sessao, { ...pedido, corpo: { versao: 2, descricao: 'Nova' } });

    expect([primeira.status, replay.status]).toEqual([200, 200]);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(primeira.body);
    expect(recusaDe(outroCorpo)).toMatchObject({ status: 409, codigo: 'idempotencia_conflito' });
    expect(await gravadoDo(cena.t.id)).toEqual(gravado);
  });
});

describe('Concorrência (D54: título → parcelas → pessoa)', () => {
  it('duas edições na mesma versão → uma 200 e a outra 409; uma auditoria e um cancelamento', async () => {
    const cena = await cenaT1();
    const pedido = { id: cena.t.id, corpo: { versao: 1, ...corpoP1(cena.t) } };

    const respostas = await Promise.all([
      editar(cena.app, cena.ref.sessao, pedido),
      editar(cena.app, cena.ref.sessao, pedido),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(respostas.filter((r) => r.status === 409).map(recusaDe)).toEqual([
      { status: 409, codigo: 'estado_alterado', detalhes: { versao: 2 } },
    ]);
    expect((await auditoriasDaEdicao(cena.t.id)).map((a) => a.acao).sort()).toEqual([
      'parcela.cancelar',
      'titulo.editar',
    ]);
  });

  it.each([
    ['travando o título', true],
    ['só na parcela', false],
  ])(
    'RN-13: edição durante uma baixa (%s) espera o COMMIT → 422 titulo_com_baixas',
    async (_, travaTitulo) => {
      const cena = await cenaT1();
      const { b } = idsDoT1(cena.t);

      const resposta = await editarDurante(
        async (conexao) => {
          if (travaTitulo) {
            await conexao.query('select id from titulos where id = $1 for no key update', [cena.t.id]);
          }
          await baixarParcela(b, '10.00', conexao);
        },
        async () =>
          editar(cena.app, cena.ref.sessao, { id: cena.t.id, corpo: { versao: 1, ...corpoP1(cena.t) } }),
      );

      expect(recusaDe(resposta)).toEqual({ status: 422, codigo: 'titulo_com_baixas', detalhes: {} });
      const lido = tituloDe(await ler(cena, cena.t.id));
      expect([lido.versao, lido.valorTotal, lido.valorBaixado]).toEqual([1, '100.00', '10.00']);
      expect(await auditoriasDaEdicao(cena.t.id)).toEqual([]);
    },
  );

  it('RN-07b: dois títulos da mesma pessoa editados para o mesmo par → um 200 e um 422', async () => {
    const cena = await cenaT1();
    const t1 = await criarNa(cena, corpoUnico(cena.ref, '10.00', '2027-06-10'));
    const t2 = await criarNa(cena, corpoUnico(cena.ref, '20.00', '2027-06-10'));
    const corpo = { versao: 1, parcelamento: manual(parcela('30.00', '2027-06-10')) };

    const respostas = await Promise.all(
      [t1, t2].map(async ({ id }) => editar(cena.app, cena.ref.sessao, { id, corpo })),
    );

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 422]);
    expect(respostas.filter((r) => r.status === 422).map((r) => recusaDe(r).codigo)).toEqual([
      'possivel_duplicidade',
    ]);
  });

  it('RN-07a: a mesma linha nova em dois títulos de pessoas diferentes → um 200 e um 409', async () => {
    const cena = await cenaT1();
    const pessoaId = await referenciasExtras.outraPessoa(cena.ref);
    const corpo = corpoUnico(cena.ref, '150.00', '2027-01-10');
    const t1 = await criarNa(cena, corpo);
    const t2 = await criarNa(cena, { ...corpo, pessoaId });

    const respostas = await Promise.all(
      [t1, t2].map(async ({ id }) =>
        editar(cena.app, cena.ref.sessao, { id, corpo: { versao: 1, linhaDigitavel: boleto() } }),
      ),
    );

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(respostas.filter((r) => r.status === 409).map((r) => recusaDe(r).codigo)).toEqual([
      'linha_digitavel_duplicada',
    ]);
  });
});

describe('Tamanho máximo (a transação tem limite de 5 s)', () => {
  it('360 → 1 cancela 359 pelo executor, e 1 → 360 insere 359, dentro da transação', async ({ annotate }) => {
    const cena = await cenaT1((ref) => ({
      ...corpoUnico(ref, '3600.00', '2027-01-10'),
      parcelamento: iguais('3600.00', 360),
    }));

    const inicio = performance.now();
    const resposta = await editar(cena.app, cena.ref.sessao, {
      id: cena.t.id,
      corpo: { versao: 1, ...unica(cena, '3600.00', '2027-01-10') },
    });
    const ida = performance.now() - inicio;
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    const uma = tituloDe(resposta);
    const cancelamentos = (await auditoriasDaEdicao(cena.t.id)).filter((a) => a.acao === 'parcela.cancelar');

    const volta = performance.now();
    const todas = await editarOk(cena, { parcelamento: iguais('3600.00', 360) }, uma);
    await annotate(`360→1: ${ida.toFixed(0)} ms; 1→360: ${(performance.now() - volta).toFixed(0)} ms`);

    expect(ativas(uma).map((p) => [p.numero, p.valor])).toEqual([[1, '3600.00']]);
    expect(cancelamentos).toHaveLength(359);
    expect(await eventosDasParcelas(cena.t.id)).toHaveLength(359);
    expect([ativas(todas).length, todas.parcelas.length]).toEqual([360, 719]);
  }, 30_000);
});
