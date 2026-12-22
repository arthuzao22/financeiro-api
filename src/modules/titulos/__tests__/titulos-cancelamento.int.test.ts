// S4.7 · POST /titulos/:id/cancelar no Postgres real (D57; RN-05, RN-07a, RN-07b, RN-17, RN-18).
// Cenários do finance-analyst em centavos (C1–C29, menos os que dependem da S6 e da S10), acesso,
// idempotência, as duas corridas (× edição e × agendamento), os totais com relógio fixo (C4–C6), a
// categoria liberada pela D56 (C14) e a falha forçada no meio da transação (C26). Estados que não
// nascem pela API (baixa, liquidado, rejeitado, aguardando aprovação) vêm por UPDATE como dono.
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { linhaBancaria } from '../../../domain/titulos/__tests__/montar-linha.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { ultimaSolicitacao } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { baixarParcela, levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { encerrarTudo, entrar } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { alterar, categoriaDe } from '../../plano-de-contas/__tests__/cenario-de-plano-de-contas.js';
import { ResumoDoTituloSchema } from '../openapi/titulos.respostas.js';
import { patchAgendamento } from './apoio-de-agendamento.js';
import {
  adminDa,
  atual,
  cancelamentoQueFalha,
  cancelamentoRecusado,
  cancelar,
  canceladoComParcelaViva,
  cancelarOk,
  cenaDoCancelamento,
  eventosDoTitulo,
  FALHA_FORCADA,
  MOTIVO,
} from './apoio-de-cancelamento.js';
import {
  type Consulta,
  type Relogio,
  todosOsTitulos,
  totais,
  totaisEm,
  ZERADO,
} from './apoio-de-consultas.js';
import {
  auditoriasDaEdicao,
  type Cena,
  cenaT1,
  corpoUnico,
  criarNa,
  editar,
  editarOk,
  eventosDasParcelas,
  gravadoDo,
  idsDoT1,
  ler,
  manual,
  parcela,
  recusaDe,
} from './apoio-de-edicao.js';
import { criar, ROTA, type Titulo, tituloDe } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const FANTASMA = '019b0000-0000-7000-8000-0000000000ff';
const ListaResposta = z.object({ dados: z.array(ResumoDoTituloSchema) }).loose();

const resumoDasParcelas = (t: Titulo): unknown[] => t.parcelas.map((p) => [p.valor, p.status, p.versao]);

describe('Cancelar (D57; RN-05, RN-18)', () => {
  it('C1/C27: T1 aberto → 200; parcelas canceladas; valor_total e rateio congelados; auditoria e eventos', async () => {
    const cena = await cenaDoCancelamento();

    const depois = await cancelarOk(cena);

    expect(depois.valorTotal).toBe('1000.00');
    expect(resumoDasParcelas(depois)).toEqual([
      ['333.33', 'cancelada', 2],
      ['333.33', 'cancelada', 2],
      ['333.34', 'cancelada', 2],
    ]);
    expect(depois.rateio).toEqual(cena.t.rateio);
    expect([depois.valorBaixado, depois.saldo]).toEqual(['0.00', '0.00']);
    const auditorias = await auditoriasDaEdicao(cena.t.id);
    expect(auditorias.map((a) => a.acao)).toEqual([
      'titulo.cancelar',
      'parcela.cancelar',
      'parcela.cancelar',
      'parcela.cancelar',
    ]);
    expect(auditorias[0]).toMatchObject({
      entidade_id: cena.t.id,
      usuario_id: cena.ref.usuarioId,
      antes: { status: 'aberto', versao: 1 },
      depois: { status: 'cancelado', versao: 2, justificativa: MOTIVO, cancelado_motivo: MOTIVO },
    });
    expect(new Set(auditorias.map((a) => a.transacao)).size).toBe(1);
    expect(await eventosDoTitulo(cena.t.id)).toEqual([
      { tipo: 'titulo.status_alterado', payload: { acao: 'cancelar', de: 'aberto', para: 'cancelado' } },
    ]);
    expect(await eventosDasParcelas(cena.t.id)).toHaveLength(3);
  });

  it('C2/C3: parcela cancelada antes pela edição fica intocada; lista do cancelado', async () => {
    const cena = await cenaDoCancelamento();
    const { a, b, c } = idsDoT1(cena.t);
    const editado = await editarOk(cena, {
      parcelamento: manual(parcela('333.33', '2027-01-10', a), parcela('333.34', '2027-03-10', c)),
    });
    const intocada = editado.parcelas.find((p) => p.id === b);
    const antesDaB = (await auditoriasDaEdicao(cena.t.id)).filter((x) => x.entidade_id === b);

    const depois = await cancelarOk(cena, editado);

    expect(depois.valorTotal).toBe('666.67');
    expect(depois.parcelas.find((p) => p.id === b)).toEqual(intocada);
    expect((await auditoriasDaEdicao(cena.t.id)).filter((x) => x.entidade_id === b)).toEqual(antesDaB);
    const cancelamentos = (await auditoriasDaEdicao(cena.t.id)).filter(
      (x) => x.acao === 'parcela.cancelar' && x.entidade_id !== b,
    );
    expect(cancelamentos.map((x) => x.entidade_id).sort()).toEqual([a, c].sort());
    const lista = ListaResposta.parse((await ler(cena, '?situacao=cancelado')).body).dados;
    expect(lista).toEqual([
      expect.objectContaining({
        id: cena.t.id,
        quantidadeDeParcelas: 3,
        valorTotal: '666.67',
        valorBaixado: '0.00',
        saldo: '0.00',
        vencido: false,
        proximoVencimento: null,
        acoesPermitidas: [],
      }),
    ]);
  });

  it.each([
    ['rejeitado', 'rejeitada'],
    ['aguardando_aprovacao', 'cancelada'],
  ])('C22: %s → 200 (aprovado_em nulo); a solicitação termina %s (S5.2)', async (status, solicitacao) => {
    const cena = await cenaDoCancelamento();
    await levarTituloA(cena.t.id, status);

    const depois = await cancelarOk(cena, await atual(cena, cena.t.id));

    expect(depois.aprovadoEm).toBeNull();
    expect(depois.parcelas.every((p) => p.status === 'cancelada')).toBe(true);
    expect((await auditoriasDaEdicao(cena.t.id))[0]?.antes).toMatchObject({ status });
    expect((await ultimaSolicitacao(cena.t.id))?.status).toBe(solicitacao);
  });

  it('C23: aberto com aprovado_em → 200; aprovado_em preservado', async () => {
    const cena = await cenaDoCancelamento();
    const aprovadoEm = '2027-01-02T10:00:00.000Z';
    await levarTituloA(cena.t.id, 'aberto', aprovadoEm);

    const depois = await cancelarOk(cena, await atual(cena, cena.t.id));

    expect(depois.aprovadoEm).toBe(aprovadoEm);
  });
});

describe('Recusas (RN-05, RN-17)', () => {
  it('C15 RN-05: parcela com 1 centavo baixado → 422 titulo_com_baixas e nada gravado', async () => {
    const cena = await cenaDoCancelamento();
    await baixarParcela(idsDoT1(cena.t).a, '0.01');
    const t = await atual(cena, cena.t.id);

    const erro = await cancelamentoRecusado(cena, { justificativa: MOTIVO }, t);

    expect([erro.status, erro.codigo]).toEqual([422, 'titulo_com_baixas']);
    expect(t.acoesPermitidas).not.toContain('cancelar');
  });

  it('C16 RN-05: parcela liquidada em título aberto → 422 titulo_com_baixas', async () => {
    const cena = await cenaDoCancelamento();
    await baixarParcela(idsDoT1(cena.t).a, '333.33');

    const erro = await cancelamentoRecusado(cena, { justificativa: MOTIVO }, await atual(cena, cena.t.id));

    expect([erro.status, erro.codigo]).toEqual([422, 'titulo_com_baixas']);
  });

  it('C17: título liquidado → 409 transicao_invalida (o estado vem antes das baixas)', async () => {
    const cena = await cenaDoCancelamento();
    const { a, b, c } = idsDoT1(cena.t);
    await baixarParcela(a, '333.33');
    await baixarParcela(b, '333.33');
    await baixarParcela(c, '333.34');
    await levarTituloA(cena.t.id, 'liquidado');

    const erro = await cancelamentoRecusado(cena, { justificativa: MOTIVO }, await atual(cena, cena.t.id));

    expect(erro).toMatchObject({ status: 409, codigo: 'transicao_invalida', detalhes: { de: 'liquidado' } });
  });

  it('C10: cancelar de novo com outra chave → 409 transicao_invalida', async () => {
    const cena = await cenaDoCancelamento();
    const depois = await cancelarOk(cena);

    const erro = await cancelamentoRecusado(cena, { justificativa: MOTIVO }, depois);

    expect(erro).toMatchObject({ status: 409, codigo: 'transicao_invalida', detalhes: { de: 'cancelado' } });
  });

  it.each<[string, object, readonly [number, string]]>([
    ['ausente', {}, [422, 'justificativa_obrigatoria']],
    ['vazia', { justificativa: '' }, [422, 'justificativa_obrigatoria']],
    ['curta (5)', { justificativa: 'Erro.' }, [422, 'justificativa_obrigatoria']],
    ['9 depois de aparar', { justificativa: '   123456789   ' }, [422, 'justificativa_obrigatoria']],
    ['501', { justificativa: 'x'.repeat(501) }, [400, 'validacao']],
    ['com campo desconhecido', { justificativa: MOTIVO, valorTotal: '1.00' }, [400, 'validacao']],
    [
      'com \\u0000 (o Postgres recusaria: nunca 500)',
      { justificativa: 'Lançado\u0000 errado no sistema' },
      [400, 'validacao'],
    ],
    [
      'de 5 emojis (10 unidades UTF-16, 5 caracteres)',
      { justificativa: '😀'.repeat(5) },
      [422, 'justificativa_obrigatoria'],
    ],
  ])('C19 RN-17: justificativa %s → %j, nada gravado', async (_, corpo, esperado) => {
    const cena = await cenaDoCancelamento();

    const erro = await cancelamentoRecusado(cena, corpo);

    expect([erro.status, erro.codigo]).toEqual(esperado);
  });

  it('C19/C20 RN-17: 10 caracteres depois de aparar e 500 → 200; motivo gravado aparado', async () => {
    const cena = await cenaDoCancelamento();
    const outra = await criarNa(cena, corpoUnico(cena.ref, '10.00', '2027-02-10'));
    const aparada = 'Erro de digitação no fornecedor';

    const dez = await cancelar(cena, {
      id: cena.t.id,
      corpo: { versao: 1, justificativa: `  ${aparada}  ` },
    });
    const quinhentos = await cancelar(cena, {
      id: outra.id,
      corpo: { versao: 1, justificativa: 'y'.repeat(500) },
    });

    expect([dez.status, quinhentos.status]).toEqual([200, 200]);
    expect((await atual(cena, cena.t.id)).canceladoMotivo).toBe(aparada);
    expect((await auditoriasDaEdicao(cena.t.id))[0]?.depois).toMatchObject({ justificativa: aparada });
    expect((await atual(cena, outra.id)).canceladoMotivo).toBe('y'.repeat(500));
  });

  it('RN-17: 10 emojis contam 10 caracteres → 200; motivo gravado como enviado', async () => {
    const cena = await cenaDoCancelamento();
    const emojis = '😀'.repeat(10);

    const resposta = await cancelar(cena, { id: cena.t.id, corpo: { versao: 1, justificativa: emojis } });

    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    expect((await atual(cena, cena.t.id)).canceladoMotivo).toBe(emojis);
  });

  it('C21: versão velha → 409 estado_alterado com a versão atual', async () => {
    const cena = await cenaDoCancelamento();
    const editado = await editarOk(cena, { descricao: 'Outra descrição' });

    const erro = await cancelamentoRecusado(cena, { justificativa: MOTIVO }, cena.t);

    expect(erro).toEqual({ status: 409, codigo: 'estado_alterado', detalhes: { versao: editado.versao } });
  });
});

describe('Acesso e idempotência', () => {
  it('C24: operador (sem titulos.cancelar) → 403 e não vê cancelar nas ações', async () => {
    const cena = await cenaDoCancelamento();
    const operador = await criarMembro(cena.ref.empresa, { papel: 'operador' });
    const sessao = await entrar(cena.app, operador.email);
    const antes = await gravadoDo(cena.t.id);

    const resposta = await cancelar(cena, {
      id: cena.t.id,
      corpo: { versao: 1, justificativa: MOTIVO },
      sessao,
    });

    expect(recusaDe(resposta)).toMatchObject({ status: 403, codigo: 'sem_permissao' });
    expect(await gravadoDo(cena.t.id)).toEqual(antes);
    const visto = await request(cena.app).get(`${ROTA}/${cena.t.id}`).set('Cookie', `sid=${sessao.sid}`);
    expect(tituloDe(visto).acoesPermitidas).toEqual(['editar', 'anexar']);
  });

  it('titulos.cancelar sem titulos.ver → 403', async () => {
    const cena = await cenaDoCancelamento();
    const cego = await criarMembro(cena.ref.empresa, { papel: 'financeiro', negadas: ['titulos.ver'] });

    const resposta = await cancelar(cena, {
      id: cena.t.id,
      corpo: { versao: 1, justificativa: MOTIVO },
      sessao: await entrar(cena.app, cego.email),
    });

    expect(recusaDe(resposta)).toMatchObject({ status: 403, detalhes: { permissao: 'titulos.ver' } });
  });

  it('C25: título de outra empresa e id inexistente → 404, nada muda', async () => {
    const cena = await cenaDoCancelamento();
    const outra = await cenaDoCancelamento();
    const antes = await gravadoDo(outra.t.id);

    const respostas = await Promise.all(
      [outra.t.id, FANTASMA].map(async (id) =>
        cancelar(cena, { id, corpo: { versao: 1, justificativa: MOTIVO } }),
      ),
    );

    expect(respostas.map((r) => recusaDe(r).status)).toEqual([404, 404]);
    expect(await gravadoDo(outra.t.id)).toEqual(antes);
  });

  it('C11: mesma Idempotency-Key → mesmo 200 e uma auditoria; mesma chave com outro corpo → 409', async () => {
    const cena = await cenaDoCancelamento();
    const chave = novaChave('titulos');
    const pedido = { id: cena.t.id, corpo: { versao: 1, justificativa: MOTIVO }, chave };

    const primeira = await cancelar(cena, pedido);
    const segunda = await cancelar(cena, pedido);
    const outroCorpo = await cancelar(cena, { ...pedido, corpo: { versao: 1, justificativa: `${MOTIVO}!` } });

    expect([primeira.status, segunda.status]).toEqual([200, 200]);
    expect(segunda.body).toEqual(primeira.body);
    expect(recusaDe(outroCorpo)).toMatchObject({ status: 409, codigo: 'idempotencia_conflito' });
    expect((await auditoriasDaEdicao(cena.t.id)).filter((a) => a.acao === 'titulo.cancelar')).toHaveLength(1);
  });
});

describe('Depois de cancelado (RN-07a, RN-07b, D55)', () => {
  it('C12 RN-07a: a linha digitável fica livre para outro título; o cancelado a mantém', async () => {
    const cena = await cenaT1();
    const linha = linhaBancaria({ fator: '1687', valor: '0000015000' });
    const corpo = { ...corpoUnico(cena.ref, '150.00', '2027-01-10'), linhaDigitavel: linha };
    const t3 = await criarNa(cena, corpo);
    const outra = await criar(cena.app, cena.ref.sessao, { ...corpo, descricao: 'T4' });

    await cancelarOk(cena, t3);
    const depois = await criar(cena.app, cena.ref.sessao, { ...corpo, descricao: 'T4' });

    expect(recusaDe(outra)).toMatchObject({ status: 409, codigo: 'linha_digitavel_duplicada' });
    expect(depois.status, JSON.stringify(depois.body)).toBe(201);
    expect((await atual(cena, t3.id)).linhaDigitavel).toBe(linha);
  });

  it('C13 RN-07b: depois de cancelar, o mesmo par pessoa + valor + vencimento entra sem confirmação', async () => {
    const cena = await cenaT1();
    const corpo = corpoUnico(cena.ref, '500.00', '2027-01-15');
    const t5 = await criarNa(cena, corpo);
    const antes = await criar(cena.app, cena.ref.sessao, corpo);

    await cancelarOk(cena, t5);
    const depois = await criar(cena.app, cena.ref.sessao, corpo);

    expect(recusaDe(antes)).toMatchObject({ status: 422, codigo: 'possivel_duplicidade' });
    expect(depois.status, JSON.stringify(depois.body)).toBe(201);
  });

  it('C7/C8/C9: agendamento preservado; PATCH → 422 titulo_nao_editavel; agendar → 422 parcela_nao_agendavel', async () => {
    const cena = await cenaDoCancelamento();
    const { a } = idsDoT1(cena.t);
    const agendada = await patchAgendamento(cena.app, cena.ref.sessao, {
      id: a,
      corpo: { versao: 1, dataProgramada: '2027-01-05', contaPrevistaId: cena.ref.contaId },
    });
    expect(agendada.status, JSON.stringify(agendada.body)).toBe(200);

    const depois = await cancelarOk(cena, await atual(cena, cena.t.id));
    const patch = await editar(cena.app, cena.ref.sessao, {
      id: cena.t.id,
      corpo: { versao: depois.versao, descricao: 'Nova' },
    });
    const p1 = depois.parcelas.find((p) => p.id === a);
    const agendar = await patchAgendamento(cena.app, cena.ref.sessao, {
      id: a,
      corpo: { versao: p1?.versao ?? 0, dataProgramada: '2027-01-06' },
    });

    expect(p1).toMatchObject({ dataProgramada: '2027-01-05', contaPrevistaId: cena.ref.contaId });
    expect(recusaDe(patch)).toMatchObject({ status: 422, codigo: 'titulo_nao_editavel' });
    expect(recusaDe(agendar)).toMatchObject({
      status: 422,
      codigo: 'parcela_nao_agendavel',
      detalhes: { statusDaParcela: 'cancelada', statusDoTitulo: 'cancelado' },
    });
  });
});

describe('Corridas (D57 b)', () => {
  it('C28: cancelar × editar na mesma versão → um 200 e um 409; nunca cancelado com parcela viva', async () => {
    const cena = await cenaDoCancelamento();
    const { a, b } = idsDoT1(cena.t);
    const corpoDaEdicao = {
      versao: 1,
      parcelamento: manual(parcela('500.00', '2027-01-10', a), parcela('500.00', '2027-02-10', b)),
    };

    const respostas = await Promise.all([
      cancelar(cena, { id: cena.t.id, corpo: { versao: 1, justificativa: MOTIVO } }),
      editar(cena.app, cena.ref.sessao, { id: cena.t.id, corpo: corpoDaEdicao }),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await canceladoComParcelaViva(cena.t.id)).toBe(false);
  });

  it('C29: cancelar × agendar parcela → um vence, o outro recusa sem 5xx', async () => {
    const cena = await cenaDoCancelamento();
    const { a } = idsDoT1(cena.t);

    const respostas = await Promise.all([
      cancelar(cena, { id: cena.t.id, corpo: { versao: 1, justificativa: MOTIVO } }),
      patchAgendamento(cena.app, cena.ref.sessao, {
        id: a,
        corpo: { versao: 1, dataProgramada: '2027-01-05' },
      }),
    ]);

    const statuses = respostas.map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.every((s) => s < 500)).toBe(true);
    expect(statuses.some((s) => s === 409 || s === 422)).toBe(true);
    expect(await canceladoComParcelaViva(cena.t.id)).toBe(false);
  });

  it('cancelar × cancelar (chaves diferentes) → um 200 e um 409', async () => {
    const cena = await cenaDoCancelamento();
    const pedido = { id: cena.t.id, corpo: { versao: 1, justificativa: MOTIVO } };

    const respostas = await Promise.all([cancelar(cena, pedido), cancelar(cena, pedido)]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await auditoriasDaEdicao(cena.t.id)).filter((x) => x.acao === 'titulo.cancelar')).toHaveLength(1);
  });
});

/** Sábado 19/12/2026 12:00 em São Paulo: T2 (10/12/2026) vencida; parcelas do T1 (2027) não. */
const HOJE_DOS_TOTAIS = '2026-12-19T15:00:00Z';

/** A empresa da cena no formato das consultas (o service de consulta com o relógio fixo). */
function relogioDa(cena: Cena): Relogio {
  const { ref } = cena;
  return {
    e: {
      organizacaoId: ref.empresa,
      usuarioId: ref.usuarioId,
      pessoaId: ref.pessoaId,
      categoriaId: ref.categorias[0],
      contaId: ref.contaId,
      ator: adminDa(cena),
    },
    agora: HOJE_DOS_TOTAIS,
  };
}

const idsDaLista = async (r: Relogio, consulta: Consulta): Promise<string[]> =>
  (await todosOsTitulos(r, consulta)).map((t) => t.id);

describe('Totais e filtros (D57 e, h; D53 h): o cancelado sai do padrão e soma só o valorTotal', () => {
  it('C4/C5/C6 RN-01: centavos exatos antes e depois de cancelar T1 e T2; identidade com situacao=todos', async () => {
    const cena = await cenaDoCancelamento();
    const { a, c } = idsDoT1(cena.t);
    const t1 = await editarOk(cena, {
      parcelamento: manual(parcela('333.33', '2027-01-10', a), parcela('333.34', '2027-03-10', c)),
    });
    const t2 = await criarNa(cena, corpoUnico(cena.ref, '250.00', '2026-12-10'));
    const r = relogioDa(cena);

    expect(await totaisEm(r)).toEqual({
      pagar: totais(2, ['916.67', '0.00', '916.67', '250.00']),
      receber: ZERADO,
    });
    expect(await idsDaLista(r, { vencidos: 'true' })).toEqual([t2.id]);

    await cancelarOk(cena, t1);

    const padrao = (await totaisEm(r)).pagar;
    const cancelados = (await totaisEm(r, { situacao: 'cancelado' })).pagar;
    const todos = (await totaisEm(r, { situacao: 'todos' })).pagar;
    expect(padrao).toEqual(totais(1, ['250.00', '0.00', '250.00', '250.00']));
    expect(cancelados).toEqual(totais(1, ['666.67', '0.00', '0.00', '0.00']));
    expect(todos).toEqual(totais(2, ['916.67', '0.00', '250.00', '250.00']));
    const identidade = Dinheiro.deTexto(todos.valorBaixado)
      .somar(Dinheiro.deTexto(todos.saldo))
      .somar(Dinheiro.deTexto(cancelados.valorTotal));
    expect(identidade.paraDecimal()).toBe(todos.valorTotal);

    await cancelarOk(cena, t2);

    expect(await totaisEm(r)).toEqual({ pagar: ZERADO, receber: ZERADO });
    expect(await totaisEm(r, { vencidos: 'true' })).toEqual({ pagar: ZERADO, receber: ZERADO });
    expect(await idsDaLista(r, { vencidos: 'true' })).toEqual([]);
    expect(await idsDaLista(r, {})).toEqual([]);
    expect((await totaisEm(r, { situacao: 'todos' })).pagar).toEqual(
      totais(2, ['916.67', '0.00', '0.00', '0.00']),
    );
    expect((await totaisEm(r, { situacao: 'cancelado' })).pagar).toEqual(
      totais(2, ['916.67', '0.00', '0.00', '0.00']),
    );
  });
});

describe('Plano de contas depois de cancelar (D56, P-36)', () => {
  it('C14 D56: categoria só no rateio do título cancelado pela rota pode virar sintética; o rateio continua nela', async () => {
    const cena = await cenaDoCancelamento();
    const [categoria] = cena.ref.categorias;
    const virarSintetica = async (): Promise<Response> =>
      alterar(cena.app, cena.ref.sessao, {
        caminho: `/categorias/${categoria}`,
        corpo: { versao: 1, analitica: false, linhaDreId: null },
      });

    const antes = await virarSintetica();
    expect(recusaDe(antes)).toMatchObject({ status: 422, codigo: 'categoria_em_uso' });

    await cancelarOk(cena);
    const depois = await virarSintetica();

    expect(depois.status, JSON.stringify(depois.body)).toBe(200);
    expect(categoriaDe(depois)).toMatchObject({ analitica: false, linhaDreId: null, versao: 2 });
    const t1 = await atual(cena, cena.t.id);
    expect(t1.rateio).toEqual(cena.t.rateio);
    expect(t1.rateio.linhas.map((l) => [l.categoriaId, l.valor])).toEqual([
      [categoria, '600.00'],
      [cena.ref.categorias[1], '400.00'],
    ]);
  });
});

describe('Atomicidade (D57; RN-18)', () => {
  it('C26 RN-18: falha forçada depois do título e das parcelas gravados → tudo desfeito (linhas, auditoria, outbox)', async () => {
    const cena = await cenaDoCancelamento();
    const antes = await gravadoDo(cena.t.id);

    const erro = await cancelamentoQueFalha()
      .cancelar({
        ator: adminDa(cena),
        id: cena.t.id,
        entrada: { versao: 1, justificativa: MOTIVO },
        origem: { ip: null, userAgent: null, requestId: null },
      })
      .then(
        () => null,
        (motivo: unknown) => motivo,
      );

    expect(erro instanceof Error ? erro.message : erro).toBe(FALHA_FORCADA);
    expect(await gravadoDo(cena.t.id)).toEqual(antes);
    expect(await canceladoComParcelaViva(cena.t.id)).toBe(false);
    const depois = await cancelarOk(cena);
    expect(depois.parcelas.map((p) => p.status)).toEqual(['cancelada', 'cancelada', 'cancelada']);
  });
});
